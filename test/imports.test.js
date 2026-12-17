'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-imp-'));
const imports = require('../core/keywords/imports');
const FX = path.join(__dirname, 'fixtures', 'imports');
const f = (n) => path.join(FX, n);

test('Yandex Webmaster set: metrics recognised, weekly averages and sums', () => {
  const rows = imports.parseWebmaster([f('ywm-clicks.csv.gz'), f('ywm-pos.csv.gz'), f('ywm-shows.csv.gz')]);
  const r = rows.find((x) => x.query === 'как найти блогера для рекламы');
  assert.deepEqual({ engine: r.engine, impressions: r.impressions, clicks: r.clicks }, { engine: 'yandex', impressions: 12, clicks: 1 });
  assert.ok(Math.abs(r.position - 31.3) < 0.1, `position ${r.position}`);
  assert.equal(rows.find((x) => x.query === 'каталог блогеров').position, 9);
});

test('Search Console zip: Запросы.csv parsed', () => {
  const rows = imports.parseGscZip(f('gsc.zip'));
  assert.deepEqual(rows[1], { query: 'купить рекламу у блогера', engine: 'google', clicks: 0, impressions: 40, position: 11.2 });
});

test('importFiles stores rows per app and load() returns them all', () => {
  const n = imports.importFiles('bloggerbase', [f('ywm-clicks.csv.gz'), f('ywm-pos.csv.gz'), f('ywm-shows.csv.gz'), f('gsc.zip')]);
  assert.equal(n, 4);
  const all = imports.load('bloggerbase');
  assert.equal(all.length, 4);
  assert.ok(all.some((r) => r.engine === 'yandex') && all.some((r) => r.engine === 'google'));
});

test('collect uses imported queries: they join the clusters and mark Yandex quick wins', async () => {
  const { collect } = require('../core/keywords/collect');
  let seen = [];
  const app = {
    keywords: {
      expand: async () => [],
      cluster: (rows) => {
        seen = rows.map((r) => r.phrase);
        return rows.map((r) => ({ main: r.phrase, queries: [r.phrase], score: r.score }));
      },
    },
  };
  const out = await collect(app, [], { imported: imports.load('bloggerbase') });
  assert.ok(seen.includes('каталог блогеров'));
  const cat = out.find((c) => c.main === 'каталог блогеров');
  assert.equal(cat.quickWin, true);
  assert.equal(cat.quickWinEngine, 'yandex');
  assert.equal(cat.impressions, 3);
});
