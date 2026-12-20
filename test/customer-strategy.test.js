'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-customer-'));
const customer = require('../core/customer-strategy');
const { fromBlocks } = require('../core/article');
const records = [{ id: 'support-1', kind: 'support', observation: 'Wants to check price before subscribing', source: 'anonymized support summary' }];
const map = () => ({ allPaths: ['/price/', '/blog/'], customerEvidence: records, customerStrategy: { version: 1, segments: [{ id: 'buyer', job: 'Estimate a placement', trigger: 'Received a quote', objections: ['Is it overpriced?'], desiredOutcome: 'Choose a creator', confidence: 'observed', evidenceIds: ['support-1'] }], offers: [{ id: 'estimate', path: '/price/', value: 'Estimate a creator', nextStep: 'Paste link' }] } });
const topic = () => ({ id: 'prices', lane: 'A', conversion: { segmentId: 'buyer', offerId: 'estimate', objection: 'Is it overpriced?', artifact: { type: 'checklist', heading: 'Before you pay' }, nextStep: { href: '/price/', label: 'Check price' }, metric: 'paid_subscription' } });
const page = () => ({ title: 'Pricing', blocks: [{ t: 'h2', text: 'Before you pay' }, { t: 'ul', items: ['Check views', 'Compare price', 'Check audience'] }, { t: 'p', text: '[Estimate](/price/)' }] });
const ctx = () => ({ topic: topic(), project: map(), app: { site: 'https://example.com' } });

test('observed segments require first-party evidence, hypotheses can be empty', () => {
  assert.deepEqual(customer.mapProblems(map(), records), []);
  assert.ok(customer.mapProblems(map(), []).some(x => x.includes('неизвестный источник')));
  const m = map(); m.customerStrategy.segments[0].evidenceIds = [];
  assert.ok(customer.mapProblems(m).some(x => x.includes('observed')));
  m.customerStrategy.segments[0].confidence = 'hypothesis';
  assert.deepEqual(customer.mapProblems(m), []);
});

test('landing pages must exist and customer objections must belong to the segment', () => {
  const m = map(); m.customerStrategy.offers[0].path = '/invented';
  assert.ok(customer.planProblems(topic(), m).length);
  const t = topic(); t.conversion.objection = 'invented objection';
  assert.ok(customer.planProblems(t, map()).some(x => x.includes('возражение')));
  t.conversion.nextStep.href = '//evil.example/price';
  assert.ok(customer.planProblems(t, map()).some(x => x.includes('следующий шаг')));
});

test('checks require a real artifact and a route to the selected offer, not merely a heading', () => {
  assert.deepEqual(customer.check.run(fromBlocks(page()), ctx()), []);
  const p = page(); p.blocks[1].items = ['One empty suggestion'];
  assert.ok(customer.check.run(fromBlocks(p), ctx()).some(x => x.message.includes('пуст')));
  p.blocks[1].items = ['A', 'B', 'C']; p.blocks[2].text = '[Other](https://evil.example/price/)';
  assert.ok(customer.check.run(fromBlocks(p), ctx()).some(x => x.message.includes('нет следующего шага')));
  p.blocks[2].text = '[Estimate](https://example.com/price/?utm_source=article)';
  assert.deepEqual(customer.check.run(fromBlocks(p), ctx()), []);
});

test('lane B remains useful without a forced sale; legacy maps warn without breaking drafts', () => {
  assert.deepEqual(customer.planProblems({ lane: 'B' }, map()), []);
  assert.deepEqual(customer.check.run(fromBlocks({}), { topic: { lane: 'B' }, project: map() }), []);
  assert.equal(customer.check.run(fromBlocks({}), { topic: {}, project: {} })[0].severity, 'warn');
  assert.ok(customer.planProblems({}, map()).length);
});

test('customer evidence loader rejects competitors and duplicates, strips undeclared raw fields', () => {
  const dir = path.join(process.env.CF_STATE, 'fake'); fs.mkdirSync(dir);
  const file = path.join(dir, 'customer-evidence.json');
  const write = r => fs.writeFileSync(file, JSON.stringify({ records: r }));
  assert.deepEqual(customer.evidence({ name: 'missing' }), { records: [] });
  write([{ ...records[0], rawTranscript: 'private', email: 'private@example.com' }]);
  assert.deepEqual(customer.evidence({ name: 'fake' }), { records });
  write([{ ...records[0], kind: 'competitor' }]);
  assert.throws(() => customer.evidence({ name: 'fake' }));
  write([records[0], records[0]]); assert.throws(() => customer.evidence({ name: 'fake' }));
});

test('strategy retains the customer plan; autopilot skips unprepared sales topics', () => {
  const topics = require('../core/topics');
  const file = path.join(process.env.CF_STATE, 'topics.json');
  fs.writeFileSync(file, JSON.stringify({ topics: [{ id: 'prices', status: 'proposed' }, { id: 'unprepared', status: 'proposed', priority: 99 }] }));
  topics.applyStrategy(file, [{ ...topic(), priority: 4, action: 'new' }]);
  assert.deepEqual(topics.load(file).topics[0].conversion, topic().conversion);
  assert.equal(topics.autoPick(file, { project: map() }).id, 'prices');
});

test('missing sales route stops before SERP or AI work', async () => {
  let calls = 0;
  const app = { name: 'preflight', prepare: async () => ({}), pipeline: {}, agentsDir: '/unused' };
  const result = await require('../core/pipeline').runArticle(app, { id: 'missing-plan', lane: 'A' }, { dry: true, deps: { ensureProject: async () => map(), serpTop: async () => { calls++; throw Error('must not search'); }, runRole: async () => { calls++; throw Error('must not run model'); }, notify: async () => {} } });
  assert.equal(result.status, 'needs-human');
  assert.match(result.reason, /conversion/);
  assert.equal(calls, 0);
});

test('brief contains only relevant customer evidence; shared instructions do not add sessions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-cbrief-'));
  customer.attach(topic(), map(), dir);
  const brief = JSON.parse(fs.readFileSync(path.join(dir, 'customer-brief.json')));
  assert.deepEqual(brief.evidence, records);
  customer.attach({ lane: 'B' }, map(), dir);
  assert.equal(fs.existsSync(path.join(dir, 'customer-brief.json')), false);
  const guidance = require('../core/customer-guidance');
  assert.match(guidance.forAgent('project-analyst'), /customer-evidence/);
  assert.match(guidance.forAgent('writer-list'), /customer-brief/);
  assert.equal(guidance.forAgent('visual'), '');
});
