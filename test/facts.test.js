'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fromBlocks } = require('../core/article');
const facts = require('../core/checks/facts');
const { verifyLedger } = require('../core/ledger');

const art = (text) => fromBlocks({ title: 't', lead: '', blocks: [{ t: 'p', text }] });
const run = (id, a, ctx) => facts.checks.find((c) => c.id === id).run(a, ctx);
const FACTS = { numbers: [{ value: 3, unit: 'year', about: 'гарантия' }], forbidden: [] };

test('number from the video: guarantee 3 years, draft says made in 3 days → block', () => {
  const f = run('facts-numbers', art('Изготовим столешницу за 3 дня.'), { facts: FACTS, ledger: [], sources: new Map() });
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'block');
  assert.match(f[0].message, /3 дня/);
});

test('number that matches the facts passes', () => {
  assert.deepEqual(run('facts-numbers', art('Гарантия 3 года.'), { facts: FACTS, ledger: [], sources: new Map() }), []);
});

test('external number backed by a ledger quote found on the fetched page passes', async () => {
  const ledger = [{ claim: 'комиссия биржи', value: 10, unit: 'percent', url: 'https://ex.com/fees', quote: 'наша комиссия 10% с каждой сделки', checked: '2026-12-17' }];
  const sources = await verifyLedger(ledger, async () => '<p>Наша комиссия 10% с каждой сделки</p>');
  assert.deepEqual(run('facts-numbers', art('Биржа берёт комиссию 10%.'), { facts: FACTS, ledger, sources }), []);
});

test('quote missing from the fetched page → block', async () => {
  const ledger = [{ claim: 'комиссия', value: 10, unit: 'percent', url: 'https://ex.com/fees', quote: 'наша комиссия 10% с каждой сделки', checked: '2026-12-17' }];
  const sources = await verifyLedger(ledger, async () => '<p>Наша комиссия 15% с каждой сделки</p>');
  const f = run('facts-numbers', art('Биржа берёт комиссию 10%.'), { facts: FACTS, ledger, sources });
  assert.equal(f[0].severity, 'block');
});

test('source that cannot be fetched → block «источник недоступен»', async () => {
  const ledger = [{ claim: 'комиссия', value: 10, unit: 'percent', url: 'https://ex.com/fees', quote: 'наша комиссия 10% с каждой сделки', checked: '2026-12-17' }];
  const sources = await verifyLedger(ledger, async () => {
    throw new Error('403');
  });
  const f = run('facts-numbers', art('Биржа берёт комиссию 10%.'), { facts: FACTS, ledger, sources });
  assert.equal(f[0].severity, 'block');
  assert.match(f[0].message, /источник недоступен — убрать факт/);
  const dead = run('links-alive', art('x'), { ledger, sources });
  assert.equal(dead.length, 1);
});

test('numbers without a unit are skipped', () => {
  assert.deepEqual(run('facts-numbers', art('Шаг 2: откройте каталог.'), { facts: FACTS, ledger: [], sources: new Map() }), []);
});

test('forbidden claim → block', () => {
  const ctx = { facts: { numbers: [], forbidden: ['отправляет письма автоматически'] } };
  const f = run('facts-forbidden', art('Сервис отправляет письма автоматически всем блогерам.'), ctx);
  assert.equal(f[0].severity, 'block');
});

test('forbidden may be a RegExp', () => {
  const ctx = { facts: { numbers: [], forbidden: [/\d[\d\s]*\s*(блогер|канал)[а-яё]*\s+в\s+базе/i] } };
  assert.equal(run('facts-forbidden', art('У нас 120 000 каналов в базе.'), ctx).length, 1);
});

test('facts with tolerance accept a rounded number', () => {
  const ctx = { facts: { numbers: [{ value: 853000, unit: 'subscribers', about: 'Katy', tolerance: 0.05 }] }, ledger: [], sources: new Map() };
  assert.deepEqual(run('facts-numbers', art('У канала около 850 тыс. подписчиков.'), ctx), []);
  assert.equal(run('facts-numbers', art('У канала 700 тыс. подписчиков.'), ctx).length, 1);
});

test('review I-3: a too-short quote does not confirm a number', async () => {
  const ledger = [{ claim: 'комиссия', value: 10, unit: 'percent', url: 'https://ex.com', quote: '10%', checked: '2026-12-17' }];
  const sources = await verifyLedger(ledger, async () => 'всякое 10% всякое');
  assert.equal(run('facts-numbers', art('Комиссия 10%.'), { facts: FACTS, ledger, sources })[0].severity, 'block');
});
test('review I-3: a ledger entry without a unit does not vouch for 3 days', async () => {
  const ledger = [{ claim: 'гарантия', value: 3, unit: null, url: 'https://ex.com', quote: 'мы даём гарантию на 3 года на все изделия', checked: '2026-12-17' }];
  const sources = await verifyLedger(ledger, async () => 'мы даём гарантию на 3 года на все изделия');
  assert.equal(run('facts-numbers', art('Изготовим за 3 дня.'), { facts: { numbers: [] }, ledger, sources }).length, 1);
});
test('review I-3: entries added after research are flagged', async () => {
  const ledger = [{ claim: 'комиссия', value: 10, unit: 'percent', url: 'https://ex.com', quote: 'комиссия площадки составляет 10% от суммы', checked: '2026-12-17' }];
  const sources = await verifyLedger(ledger, async () => 'Комиссия площадки составляет 10% от суммы');
  const f = run('facts-numbers', art('Комиссия 10%.'), { facts: FACTS, ledger, sources, ledgerAtResearch: [] });
  assert.equal(f[0].severity, 'warn');
  assert.match(f[0].message, /после исследования/);
});
test('review I-6: quote matches through tags and HTML entities', async () => {
  const ledger = [{ claim: 'тариф', value: 990, unit: 'rub', url: 'https://ex.com', quote: 'тариф «Старт» — 990 ₽ в месяц', checked: '2026-12-17' }];
  const sources = await verifyLedger(ledger, async () => '<p>тариф &laquo;Старт&raquo; &#8212; <b>990</b>&nbsp;&#8381; в месяц</p>');
  assert.deepEqual(run('facts-numbers', art('Тариф стоит 990 ₽.'), { facts: FACTS, ledger, sources }), []);
});
