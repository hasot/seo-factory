'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const wordstat = require('../core/wordstat');
const topics = require('../core/topics');
const perf = require('../core/performance');

test('trendOf compares the last 3 months with the 3 before', () => {
  const months = [100, 100, 100, 100, 100, 100, 150, 150, 150].map((count, i) => ({ date: `2026-0${i + 1}-01`, count }));
  assert.deepEqual(wordstat.trendOf(months), { lastAvg: 150, prevAvg: 100, changePct: 50, peakMonth: '2026-07' });
  assert.equal(wordstat.trendOf([]), null);
});

test('wordstat.dynamics calls the API and returns monthly counts with a trend', async () => {
  let url = null;
  const fetchFn = async (u, o) => {
    url = u;
    assert.equal(JSON.parse(o.body).period, 'PERIOD_MONTHLY');
    return { ok: true, json: async () => ({ results: [{ date: '2026-10-01T00:00:00Z', count: '5292' }, { date: '2026-11-01T00:00:00Z', count: '6930' }] }) };
  };
  process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-dyn-'));
  const r = await wordstat.dynamics('реклама у блогеров', { creds: { key: 'k', folder: 'f' }, fetchFn });
  assert.match(url, /wordstat\/dynamics$/);
  assert.deepEqual(r.months.map((m) => m.count), [5292, 6930]);
  delete process.env.CF_STATE;
});

test('applyStrategy stores priority, action and reason on proposed topics', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-s-')), 'topics.json');
  fs.writeFileSync(f, JSON.stringify({ topics: [{ id: 'a', status: 'proposed' }, { id: 'b', status: 'proposed' }, { id: 'c', status: 'approved' }] }));
  topics.applyStrategy(f, [{ id: 'a', priority: 9, value: 'покупатели', difficulty: 4, action: 'new', why: 'спрос' }, { id: 'b', priority: 2, action: 'reject', why: 'имя блогера' }, { id: 'zzz', priority: 5 }]);
  const t = topics.load(f).topics;
  assert.equal(t[0].priority, 9);
  assert.equal(t[0].strategy.action, 'new');
  assert.equal(t[1].strategy.action, 'reject');
  assert.equal(t[1].status, 'proposed', 'strategist suggests, Dmitry decides');
});

test('performance merges two windows per blog page', () => {
  const cur = [{ query: null, page: '/blog/a', clicks: 10, impressions: 500, position: 8.2 }, { page: '/blog/b', clicks: 0, impressions: 3, position: 40 }, { page: '/pricing', clicks: 5, impressions: 50, position: 3 }];
  const prev = [{ page: '/blog/a', clicks: 4, impressions: 300, position: 11 }];
  const rows = perf.merge(cur, prev, [{ slug: 'a', publishedAt: '2026-10-01' }, { slug: 'b' }, { slug: 'c', publishedAt: '2026-12-10' }]);
  const a = rows.find((r) => r.slug === 'a');
  assert.deepEqual([a.clicks, a.impressions, a.prev.clicks, a.ctr], [10, 500, 4, 0.02]);
  assert.ok(rows.find((r) => r.slug === 'c'), 'a page without data is still listed (age matters)');
  assert.ok(!rows.find((r) => r.slug === 'pricing'));
});

test('performance: below 30 impressions is «early», positions 8–20 are «striking»', () => {
  const cur = [{ page: '/blog/a', clicks: 1, impressions: 500, position: 12 }, { page: '/blog/b', clicks: 0, impressions: 12, position: 9 }];
  const rows = perf.merge(cur, [], [{ slug: 'a' }, { slug: 'b' }]);
  const a = rows.find((r) => r.slug === 'a');
  const b = rows.find((r) => r.slug === 'b');
  assert.deepEqual([a.early, a.striking], [false, true]);
  assert.deepEqual([b.early, b.striking], [true, false]);
});

test('performance: Bordy pages are keyed by path in every language (not only /blog/)', () => {
  const bordy = require('../apps/bordy/app');
  assert.equal(bordy.perfKey('/ru/zaderzhka-reysa/'), '/ru/zaderzhka-reysa/');
  assert.equal(bordy.perfKey('/airport-lounge-access/'), '/airport-lounge-access/');
  assert.equal(bordy.perfKey('/de/'), null);
  const rows = perf.merge([{ page: '/ru/zaderzhka-reysa/', clicks: 3, impressions: 90, position: 6 }], [], [{ slug: '/ru/zaderzhka-reysa/', publishedAt: '2026-11-01' }], bordy.perfKey);
  assert.equal(rows[0].impressions, 90);
});
