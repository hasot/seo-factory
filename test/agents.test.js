'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const agents = require('../core/agents');

test('loadAgents reads frontmatter and body', () => {
  const list = agents.loadAgents(path.join(__dirname, 'fixtures', 'agents'));
  const a = list.find((x) => x.id === 'serp-analyst');
  assert.equal(a.stage, 'pre');
  assert.equal(a.output, 'serp-analysis.json');
  assert.deepEqual(a.tools, ['Read', 'Write', 'WebFetch']);
  assert.match(a.body, /Промпт/);
  assert.equal(list.find((x) => x.id === 'critic').gate, true);
});

test('runAgents keeps at most `concurrency` sessions at once', async () => {
  let live = 0;
  let peak = 0;
  const run = async () => {
    live += 1;
    peak = Math.max(peak, live);
    await new Promise((r) => setTimeout(r, 20));
    live -= 1;
    return { ok: true, reason: null };
  };
  const list = Array.from({ length: 6 }, (_, i) => ({ id: `a${i}`, body: 'x', tools: [] }));
  const res = await agents.runAgents(list, { workDir: os.tmpdir(), vars: {}, runRole: run, concurrency: 3 });
  assert.equal(res.length, 6);
  assert.equal(peak, 3);
});

test('parseReview validates and normalises a panel answer', () => {
  const r = agents.parseReview(JSON.stringify({ score: 7, verdict: 'revise', scores: { interest: 6 }, issues: [{ where: 'вступление', problem: 'скучно', fix: 'начать с цифры', severity: 'block' }] }), 'reader');
  assert.equal(r.agent, 'reader');
  assert.equal(r.score, 7);
  assert.equal(r.verdict, 'revise');
  assert.equal(r.issues[0].id, 'reader-1');
  assert.equal(r.issues[0].severity, 'block');
  assert.equal(r.scores.interest, 6);
});

test('parseReview turns garbage into an error review, not a crash', () => {
  const r = agents.parseReview('{oops', 'critic');
  assert.equal(r.verdict, 'error');
  assert.equal(r.issues.length, 0);
});

test('parseReview clamps scores and rejects unknown verdicts', () => {
  const r = agents.parseReview(JSON.stringify({ score: 42, verdict: 'great', issues: [] }), 'auditor');
  assert.equal(r.score, 10);
  assert.equal(r.verdict, 'revise');
});

test('agent model from frontmatter goes to runRole; no field — default model', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-agents-'));
  fs.writeFileSync(path.join(dir, 'critic.md'), '---\nid: critic\nmodel: sonnet\n---\nПромпт');
  fs.writeFileSync(path.join(dir, 'writer.md'), '---\nid: writer\n---\nПромпт');
  const list = agents.loadAgents(dir);
  assert.equal(list.find((a) => a.id === 'critic').model, 'sonnet');
  assert.equal(list.find((a) => a.id === 'writer').model, null);
  const seen = {};
  await agents.runAgents(list, { workDir: dir, vars: {}, runRole: async (o) => { seen[o.role] = o.model; return { ok: true }; } });
  assert.equal(seen.critic, 'sonnet');
  assert.equal('writer' in seen && seen.writer, undefined);
});

test('parseReview reads the 4×0–2 rubric and clamps it', () => {
  const r = agents.parseReview(JSON.stringify({ score: 8, verdict: 'pass', rubric: { task: 2, gain: 5, sources: -1, product: '1' }, issues: [] }), 'auditor');
  assert.deepEqual(r.rubric, { task: 2, gain: 2, sources: 0, product: 1 });
  assert.equal(agents.parseReview(JSON.stringify({ score: 8 }), 'reader').rubric, null);
});
