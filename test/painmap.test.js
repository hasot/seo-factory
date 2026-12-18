'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fromBlocks } = require('../core/article');
const pm = require('../core/painmap');

const url = (i) => `https://forum.example/t/${i}`;
function goodMap() {
  return {
    date: '2026-12-18',
    threads: Array.from({ length: 6 }, (_, i) => ({ name: `линия ${i}`, sources: [url(i * 3), url(i * 3 + 1), url(i * 3 + 2)] })),
    quotes: Array.from({ length: 8 }, (_, i) => ({ text: `не понимаю сколько платить блогеру номер ${i}`, url: url(i) })),
    numbersHold: [{ claim: 'средний CPM 450 ₽', number: '450 ₽', level: 'платформа', url: url(1) }],
    numbersBad: [{ claim: '90 % блогеров накручивают подписчиков', number: '90 %', why: 'нет источника' }],
    formats: [{ name: 'Калькулятор цены', pain: 'не знают цену', unique: 'формула с источниками', artefact: 'калькулятор', lane: 'A' }],
  };
}

test('check: a map that meets the seo-machine bars passes', () => {
  assert.deepEqual(pm.check(goodMap()), []);
});

test('check: thin map fails with plain reasons', () => {
  const m = { ...goodMap(), threads: goodMap().threads.slice(0, 3), quotes: goodMap().quotes.slice(0, 2), numbersHold: [{ claim: 'x' }] };
  delete m.numbersBad;
  const p = pm.check(m).join(' | ');
  assert.match(p, /линий исследования 3/);
  assert.match(p, /цитат читателей с адресом 2/);
  assert.match(p, /нет уровня/);
  assert.match(p, /не держатся/);
});

test('check: a quote that is not on its opened page is flagged as made up', () => {
  const sources = new Map([[url(0), { ok: true, text: 'совсем другой текст' }]]);
  assert.match(pm.check(goodMap(), sources).join(' '), /цитаты «не понимаю/);
});

test('banned numbers: the same claim with the number blocks; the number in another claim passes', () => {
  const art = (text) => fromBlocks({ title: 't', lead: '', blocks: [{ t: 'p', text }] });
  const ctx = { painMap: goodMap(), locale: 'ru' };
  const f = pm.bannedNumbers.run(art('По статистике, 90 % блогеров накручивают подписчиков.'), ctx);
  assert.equal(f[0].severity, 'block');
  assert.deepEqual(pm.bannedNumbers.run(art('90 % рекламодателей платят по счёту.'), ctx), []);
  assert.deepEqual(pm.bannedNumbers.run(art('Блогеры накручивают подписчиков, это видно по охвату.'), ctx), []);
});

test('build: agent writes the map, code checks it; a passing map replaces the old one, a failing one does not', async () => {
  const prev = process.env.CF_STATE;
  process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-pm-'));
  try {
    const app = { name: 'x' };
    const okBuilder = async (a, work) => {
      fs.writeFileSync(path.join(work, 'pain-map.json'), JSON.stringify(goodMap()));
      fs.writeFileSync(path.join(work, 'pain-map.md'), '# карта');
      return { ok: true };
    };
    const r = await pm.build(app, { deps: { runBuilder: okBuilder, fetchText: async () => { throw new Error('offline'); } } });
    assert.equal(r.ok, true);
    assert.equal(pm.stale('x', 'ru'), false);
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-pm-art-'));
    assert.ok(pm.attach('x', 'ru', work));
    assert.ok(fs.existsSync(path.join(work, 'pain-map.md')));
    const bad = await pm.build(app, { deps: { runBuilder: async (a, w) => (fs.writeFileSync(path.join(w, 'pain-map.json'), '{"threads":[]}'), { ok: true }), fetchText: async () => '' } });
    assert.equal(bad.ok, false);
    assert.equal(pm.read('x', 'ru').threads.length, 6, 'old map kept');
  } finally {
    if (prev === undefined) delete process.env.CF_STATE;
    else process.env.CF_STATE = prev;
  }
});
