'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fromBlocks } = require('../core/article');
const style = require('../core/checks/style');

const art = (paras) => fromBlocks({ title: 't', lead: '', blocks: paras.map((text) => ({ t: 'p', text })) });
const run = (id, a) => style.checks.find((c) => c.id === id).run(a, {});

const LIVE = [
  'Детали из акрила склеивают, стык шлифуют, и на углу его почти не видно.',
  'Пластик на ДСП дешевле.',
  'Зато у него шов виден всегда, а влага со временем добирается до плиты под ним, особенно возле мойки и посудомойки.',
  'Кварц тяжёлый и холодный на ощупь.',
  'Если кухня угловая и хочется цельной поверхности, смотрите на акрил или кварцевый агломерат с заводской склейкой.',
  'Замерщик скажет точнее.',
];

test('stamps: finds both stamps from the video paragraph', () => {
  const f = run('stamps', art(['Важно отметить, что акрил — идеальное решение для угловой кухни.']));
  assert.equal(f.length, 2);
  assert.ok(f.every((x) => x.severity === 'block'));
  assert.match(f.map((x) => x.message).join(' '), /важно отметить/i);
});

test('rhythm: eight sentences of five words is blocked', () => {
  const s = Array.from({ length: 8 }, (_, i) => `Это предложение номер ${i + 1} здесь.`).join(' ');
  const f = run('rhythm', art([s]));
  assert.equal(f[0].severity, 'block');
  assert.match(f[0].message, /одной длины/);
});

test('same-starts: three paragraphs opening with the same word', () => {
  const f = run('same-starts', art(['Акрил хорош.', 'Акрил тёплый.', 'Акрил ремонтопригоден.']));
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'warn');
});

test('invisible-chars: zero-width space blocks', () => {
  const f = run('invisible-chars', art(['Текст​с водяным знаком.']));
  assert.equal(f[0].severity, 'block');
});

test('boilerplate-ends: «В заключение» in the last paragraph', () => {
  const f = run('boilerplate-ends', art([...LIVE, 'В заключение, выбор столешницы зависит от ваших потребностей.']));
  assert.equal(f.length, 1);
});

test('dashes: too many em dashes per 1000 words warns', () => {
  const f = run('dashes', art(['Акрил — тёплый — ремонтопригодный — дорогой — и всё — же — хорош.']));
  assert.equal(f[0].severity, 'warn');
});

test('live text passes every style check', () => {
  const a = art(LIVE);
  for (const c of style.checks) assert.deepEqual(c.run(a, {}), [], c.id);
});

test('stamps use the dictionary of the article language', () => {
  const en = fromBlocks({ title: 't', lead: '', blocks: [{ t: 'p', text: "In today's fast-paced world, it's important to note that travel can be stressful." }] });
  const f = style.checks.find((c) => c.id === 'stamps').run(en, { locale: 'en' });
  assert.ok(f.length >= 2, JSON.stringify(f));
  const de = fromBlocks({ title: 't', lead: '', blocks: [{ t: 'p', text: 'In der heutigen schnelllebigen Welt ist es wichtig zu beachten, dass Reisen stressig ist.' }] });
  assert.ok(style.checks.find((c) => c.id === 'stamps').run(de, { locale: 'de' }).length >= 1);
});
