'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runRole } = require('../core/roles');

const work = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cf-role-'));
const prompt = (dir, text = 'Тема: {{TOPIC}}') => {
  const p = path.join(dir, 'p.md');
  fs.writeFileSync(p, text);
  return p;
};
process.env.CLAUDE_BIN = path.join(__dirname, 'fixtures', 'fake-claude.sh');

const go = (env, over = {}) => {
  Object.assign(process.env, { FAKE_OUT: '', FAKE_SLEEP: '' }, env);
  const dir = work();
  return runRole({ role: 'writer', promptPath: prompt(dir), vars: { TOPIC: 'x' }, workDir: dir, allowedTools: ['Read'], ...over });
};

test('RESULT: OK → ok', async () => {
  const r = await go({ FAKE_OUT: 'работаю\nRESULT: OK' });
  assert.equal(r.ok, true);
  assert.equal(r.reason, null);
  assert.ok(fs.readFileSync(r.transcriptPath, 'utf8').includes('работаю'));
});

test('RESULT: FAIL <reason> → reason', async () => {
  const r = await go({ FAKE_OUT: 'RESULT: FAIL нет фактов' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'нет фактов');
});

test('no RESULT line → not ok', async () => {
  const r = await go({ FAKE_OUT: 'просто текст' });
  assert.deepEqual([r.ok, r.reason], [false, 'no RESULT line']);
});

test('timeout kills the session', async () => {
  const r = await go({ FAKE_SLEEP: '5', FAKE_OUT: 'RESULT: OK' }, { timeoutMin: 0.01 });
  assert.deepEqual([r.ok, r.reason], [false, 'timeout']);
});

test('unfilled placeholder throws before launch', async () => {
  const dir = work();
  await assert.rejects(runRole({ role: 'w', promptPath: prompt(dir, '{{TOPIC}} {{MISSING}}'), vars: { TOPIC: 'x' }, workDir: dir, allowedTools: [] }), /MISSING/);
});

test('review I-8: disallowedTools are passed to claude', async () => {
  const dir = work();
  process.env.FAKE_OUT = 'RESULT: OK';
  const r = await runRole({ role: 'w', promptPath: prompt(dir), vars: { TOPIC: 'x' }, workDir: dir, allowedTools: ['Read'], disallowedTools: ['Read(//secret/**)'], echoArgs: true });
  assert.ok(r.args.includes('--disallowedTools'));
  assert.ok(r.args.includes('Read(//secret/**)'));
});

test('a hook error on stderr after RESULT: OK does not spoil the verdict', async () => {
  const r = await go({ FAKE_OUT: 'итог\nRESULT: OK', FAKE_ERR: 'SessionEnd hook [...] failed: /bin/sh: gk: No such file or directory' });
  delete process.env.FAKE_ERR;
  assert.equal(r.ok, true);
  assert.match(fs.readFileSync(r.transcriptPath, 'utf8'), /SessionEnd hook/);
});

test('a Claude usage limit is recognised as its own reason', async () => {
  const r = await go({ FAKE_OUT: "You've hit your session limit · resets 10:20pm (Europe/Moscow)" });
  assert.deepEqual([r.ok, r.reason], [false, 'claude-limit']);
});
