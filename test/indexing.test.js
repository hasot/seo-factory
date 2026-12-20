'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

function withState(fn) {
  return async () => {
    const prev = process.env.CF_STATE;
    process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-ix-'));
    try {
      await fn();
    } finally {
      if (prev === undefined) delete process.env.CF_STATE;
      else process.env.CF_STATE = prev;
    }
  };
}
const app = { name: 'x', gscSite: 'sc-domain:x.ru' };
const writePace = (published) => {
  const state = require('../core/state');
  fs.writeFileSync(path.join(state.dir('x'), 'pace.json'), JSON.stringify({ published, queue: [], written: [] }));
};
const draftTopic = (id, format) => {
  const state = require('../core/state');
  fs.mkdirSync(path.join(state.dir('drafts', 'x'), id), { recursive: true });
  fs.writeFileSync(path.join(state.dir('drafts', 'x'), id, 'topic.json'), JSON.stringify({ id, format }));
};

test('run inspects pages older than 3 days, records «submitted, not indexed» and the format', withState(async () => {
  const ix = require('../core/indexing');
  draftTopic('d1', 'Калькулятор');
  writePace([{ id: 'd1', date: '2026-12-01', url: 'https://x.ru/a' }, { id: 'd2', date: '2026-12-17', url: 'https://x.ru/b' }]);
  const seen = [];
  const res = await ix.run(app, { today: '2026-12-18', inspect: async (u) => (seen.push(u), { verdict: 'NEUTRAL', coverage: 'URL is unknown to Google', indexed: false }) });
  assert.deepEqual(seen, ['https://x.ru/a'], 'a 1-day-old page is not inspected yet');
  assert.equal(res[0].format, 'Калькулятор');
  assert.equal(res[0].inspection.indexed, false);
}));

test('heldFormats: the first page of a format not indexed after 28 days holds that format only', withState(async () => {
  const ix = require('../core/indexing');
  writePace([
    { id: 'a', date: '2026-11-01', url: 'u1', format: 'Калькулятор', inspection: { at: '2026-12-17', indexed: false } },
    { id: 'b', date: '2026-11-02', url: 'u2', format: 'Сравнение', inspection: { at: '2026-12-17', indexed: true } },
    { id: 'c', date: '2026-12-10', url: 'u3', format: 'Чек-лист', inspection: { at: '2026-12-17', indexed: false } },
    { id: 'd', date: '2026-11-01', url: 'u4', format: 'Гайд' },
  ]);
  const held = ix.heldFormats(app, '2026-12-18');
  assert.deepEqual([...held], ['Калькулятор'], 'young page and never-inspected page do not hold');
}));

test('autoPick skips topics of a held format', withState(async () => {
  const topics = require('../core/topics');
  const f = path.join(process.env.CF_STATE, 'topics.json');
  fs.writeFileSync(f, JSON.stringify({ topics: [{ id: 'a', status: 'proposed', priority: 9, format: 'Калькулятор' }, { id: 'b', status: 'proposed', priority: 5, format: 'Сравнение' }] }));
  assert.equal(topics.autoPick(f, { heldFormats: new Set(['Калькулятор']) }).id, 'b');
}));

test('run marks pages found in Yandex search and keeps checking the rest', withState(async () => {
  const ix = require('../core/indexing');
  writePace([{ id: 'a', date: '2026-12-01', url: 'https://x.ru/a', inspection: { indexed: true } }, { id: 'b', date: '2026-12-17', url: 'https://x.ru/b/' }]);
  const res = await ix.run(app, { today: '2026-12-18', inspect: async () => ({ indexed: false }), inSearch: async () => new Set(['x.ru/b']) });
  const byId = Object.fromEntries(res.map((p) => [p.id, p]));
  assert.equal(byId.a.yandex.indexed, false);
  assert.equal(byId.b.yandex.indexed, true, 'trailing slash and scheme do not matter');
  const none = await ix.run(app, { today: '2026-12-19', inspect: async () => ({ indexed: false }), inSearch: async () => null });
  assert.ok(none.every((p) => !p.yandex || p.yandex.at === '2026-12-18'), 'no Yandex token — nothing is overwritten');
}));
