'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fromBlocks } = require('../core/article');
const r = require('../core/checks/readability');

const run = (id, page) => r.checks.find((c) => c.id === id).run(fromBlocks({ title: 't', lead: '', ...page }), {});
const long = (n, w = 'слово') => Array.from({ length: n }, () => w).join(' ');

test('sentence-length: average over 18 words warns', () => {
  const s = `${long(25)}. ${long(24)}. ${long(26)}.`;
  assert.equal(run('sentence-length', { blocks: [{ t: 'p', text: s }] })[0].severity, 'warn');
  assert.deepEqual(run('sentence-length', { blocks: [{ t: 'p', text: 'Коротко. И ясно. Всё понятно сразу.' }] }), []);
});

test('paragraph-length: a paragraph over 90 words', () => {
  assert.equal(run('paragraph-length', { blocks: [{ t: 'p', text: `${long(95)}.` }] }).length, 1);
});

test('wall-of-text: three long paragraphs in a row block', () => {
  const p = { t: 'p', text: `${long(70)}.` };
  assert.equal(run('wall-of-text', { blocks: [p, p, p] })[0].severity, 'block');
  assert.deepEqual(run('wall-of-text', { blocks: [p, { t: 'ul', items: ['а', 'б'] }, p] }), []);
});

test('subheading-gap: more than 300 words without a subheading', () => {
  const p = { t: 'p', text: `${long(80)}.` };
  assert.equal(run('subheading-gap', { blocks: [{ t: 'h2', text: 'Раздел' }, p, p, p, p] }).length, 1);
  assert.deepEqual(run('subheading-gap', { blocks: [{ t: 'h2', text: 'А' }, p, p, { t: 'h2', text: 'Б' }, p, p] }), []);
});

test('scannable-sections: a long section without list, table or image warns', () => {
  const p = { t: 'p', text: `${long(60)}.` };
  const f = run('scannable-sections', { blocks: [{ t: 'h2', text: 'Сплошной' }, p, p, p, p, p, p, p] });
  assert.match(f[0].where, /Сплошной/);
  assert.deepEqual(run('scannable-sections', { blocks: [{ t: 'h2', text: 'С таблицей' }, p, p, p, { t: 'table', head: ['a'], rows: [['1']] }, p, p, p] }), []);
});

test('long-words: too many very long words warns', () => {
  const s = Array.from({ length: 20 }, () => 'высокоэффективнейшими интернационализированными').join(' ');
  assert.equal(run('long-words', { blocks: [{ t: 'p', text: `${s}.` }] }).length, 1);
});

test('flat pages (niche cards) skip wall, subheading and scannable checks', () => {
  const p = { t: 'p', text: `${long(80)}.` };
  const a = fromBlocks({ title: 't', lead: '', blocks: [p, p, p, p, p] });
  for (const id of ['wall-of-text', 'subheading-gap', 'scannable-sections']) assert.deepEqual(r.checks.find((c) => c.id === id).run(a, { flat: true }), [], id);
});

test('tool cards are not paragraphs for paragraph-length and subheading-gap', () => {
  const tool = { t: 'tool', name: 'Сервис', text: long(60), pros: [long(30)], cons: [long(30)], price: 'от 500 ₽' };
  const page = { blocks: [{ t: 'h2', text: 'Сервисы' }, tool, tool, tool, tool, tool, { t: 'p', text: 'Итого коротко.' }] };
  assert.deepEqual(run('paragraph-length', page), []);
  assert.deepEqual(run('subheading-gap', page), []);
});
