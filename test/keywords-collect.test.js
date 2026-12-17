'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { collect } = require('../core/keywords/collect');
const { rowsFromApi } = require('../core/keywords/gsc');
const { NeedHuman } = require('../core/browser');

test('rowsFromApi maps Search Console rows', () => {
  const rows = rowsFromApi({ rows: [{ keys: ['реклама у блогеров', 'https://blogger-base.ru/reklama-u-blogerov'], clicks: 3, impressions: 120, ctr: 0.025, position: 11.4 }] });
  assert.deepEqual(rows[0], { query: 'реклама у блогеров', page: '/reklama-u-blogerov', clicks: 3, impressions: 120, position: 11.4 });
});

const fakeApp = (over = {}) => ({
  existing: async () => [],
  keywords: {
    expand: async () => [{ phrase: 'реклама у блогеров цена', score: 5 }, { phrase: 'реклама у блогеров цена за пост', score: 3 }, { phrase: 'как найти блогера для рекламы', score: 4 }],
    cluster: (rows) => [
      { main: 'реклама у блогеров цена', queries: rows.filter((r) => /цена/.test(r.phrase)).map((r) => r.phrase), score: 8 },
      { main: 'как найти блогера для рекламы', queries: ['как найти блогера для рекламы'], score: 4 },
    ],
  },
  ...over,
});

test('collect adds Wordstat counts and marks GSC quick wins', async () => {
  const out = await collect(fakeApp(), ['реклама у блогеров'], {
    wordstat: async (p) => ({ total: p.includes('цена') ? 900 : 300 }),
    gsc: async () => [{ query: 'реклама у блогеров цена', page: '/tseny', clicks: 1, impressions: 400, position: 12.3 }],
  });
  const price = out.find((c) => c.main === 'реклама у блогеров цена');
  assert.equal(price.wordstat, 900);
  assert.equal(price.quickWin, true);
  assert.equal(price.gscPage, '/tseny');
  assert.equal(out[0].main, 'реклама у блогеров цена', 'sorted by demand');
});

test('collect rethrows NeedHuman from Wordstat', async () => {
  await assert.rejects(collect(fakeApp(), ['x'], { wordstat: async () => { throw new NeedHuman('captcha'); }, gsc: async () => [] }), NeedHuman);
});

test('collect works without Wordstat and without GSC', async () => {
  const out = await collect(fakeApp(), ['x'], { wordstat: null, gsc: null });
  assert.equal(out.length, 2);
  assert.equal(out[0].wordstat, null);
});

test('collect drops imported queries the app marks irrelevant', async () => {
  let seen = [];
  const app = { keywords: { expand: async () => [], relevant: (p) => !p.includes('бобёр'), cluster: (rows) => ((seen = rows.map((r) => r.phrase)), []) } };
  await collect(app, [], { imported: [{ query: 'алина бобёр', engine: 'google', impressions: 33 }, { query: 'подобрать блогеров', engine: 'yandex', impressions: 44 }] });
  assert.deepEqual(seen, ['подобрать блогеров']);
});

test('review I-9: three empty Wordstat answers in a row → NeedHuman(login); at most 60 calls', async () => {
  const many = { keywords: { expand: async () => [], cluster: () => Array.from({ length: 100 }, (_, i) => ({ main: `запрос ${i}`, queries: [] })) } };
  let calls = 0;
  await assert.rejects(collect(many, [], { wordstat: async () => { calls += 1; throw new Error('Wordstat: таблица пустая — поменялась вёрстка?'); }, gsc: null }), (e) => e instanceof NeedHuman && e.reason === 'login');
  assert.equal(calls, 3);
  calls = 0;
  await collect(many, [], { wordstat: async () => ((calls += 1), { total: 1 }), gsc: null });
  assert.equal(calls, 60);
});
