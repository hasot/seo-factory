'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-td-'));
const topics = require('../core/topics');
const drafts = require('../core/drafts');

function topicsFile(list) {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-t-')), 'topics.json');
  fs.writeFileSync(f, JSON.stringify({ topics: list }));
  return f;
}

test('addProposed skips duplicates of existing topics and pages', () => {
  const f = topicsFile([{ id: 'barter-s-blogerami', mainQuery: 'бартер с блогерами', status: 'approved' }]);
  const added = topics.addProposed(f, [
    { main: 'бартер с блогерами', queries: [], wordstat: 100 },
    { main: 'как проверить блогера на накрутку', queries: ['проверка накрутки'], wordstat: 50, quickWin: true },
  ], [{ slug: 'skolko-stoit-bloger', title: 'Сколько стоит блогер' }]);
  assert.equal(added.length, 1);
  const all = topics.load(f).topics;
  const t = all.find((x) => x.status === 'proposed');
  assert.equal(t.mainQuery, 'как проверить блогера на накрутку');
  assert.match(t.id, /^[a-z0-9-]+$/);
  assert.equal(t.quickWin, true);
});

test('setStatus: approve proposed, cannot approve published', () => {
  const f = topicsFile([{ id: 'a', status: 'proposed' }, { id: 'b', status: 'published' }]);
  topics.setStatus(f, 'a', 'approved');
  assert.equal(topics.load(f).topics[0].status, 'approved');
  assert.throws(() => topics.setStatus(f, 'b', 'approved'), /уже published/);
  assert.throws(() => topics.setStatus(f, 'zzz', 'approved'), /нет темы/);
});

test('nextApproved returns the first approved topic or null', () => {
  const f = topicsFile([{ id: 'a', status: 'proposed' }, { id: 'b', status: 'approved' }]);
  assert.equal(topics.nextApproved(f).id, 'b');
  assert.equal(topics.nextApproved(topicsFile([{ id: 'a', status: 'proposed' }])), null);
});

test('drafts: list, approve publishes and marks topic, reject moves to rejected', async () => {
  const f = topicsFile([{ id: 't1', status: 'approved' }, { id: 't2', status: 'approved' }]);
  for (const id of ['2026-12-17-t1', '2026-12-17-t2']) {
    const d = path.join(process.env.CF_STATE, 'drafts', 'fake', id);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'page.json'), JSON.stringify({ title: `T ${id}` }));
    fs.writeFileSync(path.join(d, 'topic.json'), JSON.stringify({ id: id.slice(11) }));
    fs.writeFileSync(path.join(d, 'report.json'), JSON.stringify({ ok: true, blocks: [], passed: 30, total: 30, warns: [] }));
  }
  for (const draft of drafts.list('fake')) fs.writeFileSync(path.join(draft.dir, 'panel.json'), JSON.stringify({ gate: { pass: true }, contentHash: require('../core/readiness').contentHash(draft.dir) }));
  assert.equal(drafts.list('fake').length, 2);
  const published = [];
  const app = { name: 'fake', validate: async () => ({ ok: true }), publish: async (dir) => (published.push(dir), 'https://x/blog/t1'), topicsFile: f };
  const url = await drafts.approve(app, '2026-12-17-t1');
  assert.equal(url, 'https://x/blog/t1');
  assert.equal(topics.load(f).topics[0].status, 'published');
  assert.equal(drafts.list('fake').length, 1);
  await drafts.reject(app, '2026-12-17-t2', 'вода');
  assert.equal(drafts.list('fake').length, 0);
  assert.equal(topics.load(f).topics[1].status, 'approved', 'rejected draft keeps the topic for a retry');
  assert.ok(fs.existsSync(path.join(process.env.CF_STATE, 'rejected', 'fake', '2026-12-17-t2', 'why.txt')));
});

test('approve of a missing draft throws', async () => {
  await assert.rejects(drafts.approve({ name: 'fake', publish: async () => '' }, 'nope'), /нет черновика/);
});

test('preview renders title, text and the report', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-p-'));
  fs.writeFileSync(path.join(d, 'page.json'), JSON.stringify({ title: 'Заголовок', lead: 'Вступление', blocks: [{ t: 'h2', text: 'Раздел' }, { t: 'p', text: 'Текст **жирный** и [ссылка](/blog/x)' }, { t: 'table', head: ['A'], rows: [['1']] }], faq: [{ q: 'Вопрос?', a: 'Ответ' }] }));
  fs.writeFileSync(path.join(d, 'report.md'), 'Проверки: 30/31 пройдено.');
  const html = fs.readFileSync(require('../core/preview').render(d), 'utf8');
  for (const s of ['Заголовок', 'Раздел', '<strong>жирный</strong>', 'href="/blog/x"', 'Вопрос?', '30/31']) assert.ok(html.includes(s), s);
});

test('cli check prints a report for a page folder', () => {
  const { spawnSync } = require('child_process');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-c-'));
  fs.writeFileSync(path.join(d, 'page.json'), JSON.stringify({ title: 'Т', lead: 'Важно отметить, что это идеальное решение.', blocks: [], faq: [] }));
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'factory.js'), 'check', d], { encoding: 'utf8', env: { ...process.env } });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Проверки: \d+\/\d+/);
  assert.match(r.stdout, /важно отметить/);
});

test('cli status runs', () => {
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'factory.js'), 'status'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /bloggerbase: темы/);
});

test('addProposed drops service suggestions like «алиса ai ⋅ …»', () => {
  const f = topicsFile([]);
  const added = topics.addProposed(f, [{ main: 'алиса ai ⋅ поиск блогеров', queries: [] }, { main: 'поиск блогеров бесплатно', queries: [] }], []);
  assert.deepEqual(added.map((t) => t.mainQuery), ['поиск блогеров бесплатно']);
});

test('review I-2: afterRun marks drafted / counts failures; nextApproved skips them', () => {
  const f = topicsFile([{ id: 'a', status: 'approved' }, { id: 'b', status: 'approved' }, { id: 'c', status: 'approved' }]);
  topics.afterRun(f, 'a', 'draft');
  assert.equal(topics.load(f).topics[0].status, 'drafted');
  topics.afterRun(f, 'b', 'rejected');
  assert.equal(topics.load(f).topics[1].status, 'approved');
  assert.equal(topics.nextApproved(f).id, 'c', 'a failed topic waits behind fresh ones');
  topics.afterRun(f, 'b', 'rejected');
  assert.equal(topics.load(f).topics[1].status, 'failed');
});
test('review I-2: rejecting a draft returns its topic to approved', async () => {
  const f = topicsFile([{ id: 't9', status: 'drafted' }]);
  const d = path.join(process.env.CF_STATE, 'drafts', 'fake2', '2026-12-17-t9');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'page.json'), '{}');
  fs.writeFileSync(path.join(d, 'topic.json'), JSON.stringify({ id: 't9' }));
  await drafts.reject({ name: 'fake2', topicsFile: f }, '2026-12-17-t9', 'вода');
  assert.equal(topics.load(f).topics[0].status, 'approved');
});

test('reject asks the app to discard the site draft', async () => {
  const d = path.join(process.env.CF_STATE, 'drafts', 'fake3', '2026-12-17-x');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'page.json'), '{}');
  const seen = [];
  await drafts.reject({ name: 'fake3', topicsFile: topicsFile([]), discard: async (dir) => seen.push(dir) }, '2026-12-17-x', 'нет');
  assert.equal(seen.length, 1);
});

test('diffParagraphs pairs rewritten paragraphs as before/after', () => {
  const { diffParagraphs } = require('../core/preview');
  const before = { lead: 'Важно отметить, что акрил — идеальное решение.', blocks: [{ t: 'p', text: 'Без изменений.' }, { t: 'p', text: 'Старый абзац про цены.' }] };
  const after = { lead: 'Детали из акрила склеивают, и стык почти не видно.', blocks: [{ t: 'p', text: 'Без изменений.' }, { t: 'p', text: 'Новый абзац про цены с ссылкой.' }] };
  const d = diffParagraphs(before, after);
  assert.equal(d.length, 2);
  assert.equal(d[0].before, 'Важно отметить, что акрил — идеальное решение.');
  assert.equal(d[0].after, 'Детали из акрила склеивают, и стык почти не видно.');
});

test('preview shows the before/after section when history exists', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-p-'));
  fs.mkdirSync(path.join(d, 'history'));
  fs.writeFileSync(path.join(d, 'history', 'page.r1.before.json'), JSON.stringify({ title: 'Т', lead: 'Было так.', blocks: [] }));
  fs.writeFileSync(path.join(d, 'page.json'), JSON.stringify({ title: 'Т', lead: 'Стало эдак.', blocks: [] }));
  const html = fs.readFileSync(require('../core/preview').render(d), 'utf8');
  assert.match(html, /Было так\./);
  assert.match(html, /Стало эдак\./);
  assert.match(html, /до и после редактуры/i);
});

test('applyStrategy keeps the strategist lane A/B on the topic', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const topics = require('../core/topics');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-lane-')), 'topics.json');
  fs.writeFileSync(f, JSON.stringify({ topics: [{ id: 'a', status: 'proposed' }, { id: 'b', status: 'proposed' }] }));
  topics.applyStrategy(f, [{ id: 'a', priority: 5, action: 'new', lane: 'b' }, { id: 'b', priority: 4, action: 'new', lane: 'x' }]);
  const t = topics.load(f).topics;
  assert.equal(t.find((x) => x.id === 'a').lane, 'B');
  assert.equal(t.find((x) => x.id === 'b').lane, undefined);
});

test('applyStrategy keeps the format from the pain map', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const topics = require('../core/topics');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-fmt-')), 'topics.json');
  fs.writeFileSync(f, JSON.stringify({ topics: [{ id: 'a', status: 'proposed' }] }));
  topics.applyStrategy(f, [{ id: 'a', priority: 5, action: 'new', format: 'Калькулятор цены' }]);
  assert.equal(topics.load(f).topics[0].format, 'Калькулятор цены');
});
