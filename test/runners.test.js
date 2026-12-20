'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const runners = require('../core/runners');
const { create, pickRunner } = require('../core/scaffold');

function withRunner(name, models, fn) {
  const prev = [process.env.CF_RUNNER, process.env.CF_RUNNER_MODELS];
  process.env.CF_RUNNER = name;
  if (models) process.env.CF_RUNNER_MODELS = JSON.stringify(models);
  else delete process.env.CF_RUNNER_MODELS;
  try {
    return fn();
  } finally {
    if (prev[0] === undefined) delete process.env.CF_RUNNER;
    else process.env.CF_RUNNER = prev[0];
    if (prev[1] === undefined) delete process.env.CF_RUNNER_MODELS;
    else process.env.CF_RUNNER_MODELS = prev[1];
  }
}

const base = { prompt: 'P', allowedTools: ['Read', 'Write'], disallowedTools: ['Read(//secret/**)'], workDir: '/w', role: 'critic' };

test('claude runner keeps tool lists and model aliases', () => {
  const c = withRunner('claude', null, () => runners.command({ ...base, model: 'sonnet' }));
  assert.deepEqual(c.args.slice(0, 10), ['-p', 'P', '--allowedTools', 'Read,Write', '--output-format', 'text', '--disallowedTools', 'Read(//secret/**)', '--model', 'sonnet']);
  assert.deepEqual(c.args.slice(10), ['--tools', 'Read,Write', '--strict-mcp-config', '--setting-sources', 'project', '--disable-slash-commands']);
  assert.equal(c.lastFile, null);
});

test('codex runner: workspace sandbox, network only for web roles, last message file, model mapped', () => {
  const c = withRunner('codex', { sonnet: 'gpt-5' }, () => runners.command({ ...base, model: 'sonnet' }));
  assert.equal(c.bin, 'codex');
  assert.ok(c.args.includes('workspace-write'));
  assert.ok(!c.args.join(' ').includes('network_access'));
  assert.deepEqual(c.args.slice(c.args.indexOf('-m'), c.args.indexOf('-m') + 2), ['-m', 'gpt-5']);
  assert.equal(c.lastFile, '/w/critic.last.txt');
  const web = withRunner('codex', null, () => runners.command({ ...base, allowedTools: ['Read', 'WebFetch'], model: 'haiku' }));
  assert.ok(web.args.join(' ').includes('network_access=true'));
  assert.ok(!web.args.includes('-m'), 'алиас без перевода — модель codex по умолчанию');
});

test('gemini runner: auto_edit by default, yolo only when a role needs web or shell', () => {
  const g = withRunner('gemini', null, () => runners.command(base));
  assert.ok(g.args.includes('auto_edit'));
  const y = withRunner('gemini', null, () => runners.command({ ...base, allowedTools: ['Read', 'WebSearch'] }));
  assert.ok(y.args.includes('yolo'));
});

test('unknown CF_RUNNER is an error', () => {
  assert.throws(() => withRunner('nope', null, () => runners.command(base)), /CF_RUNNER/);
});

test('detect lists installed CLIs; init picks the first one or the requested one', () => {
  assert.deepEqual(runners.detect({ which: (b) => b !== 'claude' }), ['codex', 'gemini']);
  assert.equal(pickRunner(undefined, ['codex', 'gemini']), 'codex');
  assert.equal(pickRunner('gemini', ['codex']), 'gemini');
  assert.equal(pickRunner(undefined, []), 'claude');
  assert.throws(() => pickRunner('nope', []), /Неизвестный/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-init-'));
  const msg = create('demo', 'https://example.com', root, { detect: () => ['codex', 'gemini'] });
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'demo', 'project.json'), 'utf8'));
  assert.equal(cfg.runner.cli, 'codex');
  assert.deepEqual(cfg.runner.available, ['codex', 'gemini']);
  assert.equal(cfg.distribution.enabled, false);
  assert.match(msg, /через codex.*gemini/);
});

test('applyApp moves app.runner into the environment unless CF_RUNNER is set', () => {
  const prev = process.env.CF_RUNNER;
  delete process.env.CF_RUNNER;
  delete process.env.CF_RUNNER_MODELS;
  runners.applyApp({ runner: { cli: 'gemini', models: { sonnet: 'gemini-2.5-pro' } } });
  assert.equal(process.env.CF_RUNNER, 'gemini');
  assert.equal(JSON.parse(process.env.CF_RUNNER_MODELS).sonnet, 'gemini-2.5-pro');
  runners.applyApp({ runner: { cli: 'codex' } });
  assert.equal(process.env.CF_RUNNER, 'gemini');
  if (prev === undefined) delete process.env.CF_RUNNER;
  else process.env.CF_RUNNER = prev;
  delete process.env.CF_RUNNER_MODELS;
});

test('lean claude args: only the role\'s builtins, only MCP servers it uses, CF_LEAN=0 turns it off', () => {
  const a = runners.leanArgs(['Read', 'Write', 'Bash(curl -s:*)', 'WebFetch', 'mcp__higgsfield__generate_image_batch', 'mcp__unknown__x']);
  assert.deepEqual(a.slice(0, 2), ['--tools', 'Read,Write,Bash,WebFetch']);
  const cfg = JSON.parse(a[a.indexOf('--mcp-config') + 1]);
  assert.deepEqual(Object.keys(cfg.mcpServers), ['higgsfield']);
  assert.ok(!runners.leanArgs(['Read']).includes('--mcp-config'));
  const prev = process.env.CF_LEAN;
  process.env.CF_LEAN = '0';
  try {
    const c = withRunner('claude', null, () => runners.command({ ...base }));
    assert.ok(!c.args.includes('--strict-mcp-config'));
  } finally {
    if (prev === undefined) delete process.env.CF_LEAN; else process.env.CF_LEAN = prev;
  }
});
