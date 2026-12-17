'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fromBlocks } = require('../core/article');
const { runChecks, formatReport } = require('../core/checks');

const page = {
  title: 'Как выбрать блогера для рекламы',
  seoTitle: 'Как выбрать блогера',
  seoDescription: 'Описание',
  lead: 'Вступление про выбор.',
  blocks: [
    { t: 'ul', items: ['Коротко раз', 'Коротко два'] },
    { t: 'h2', text: 'Где искать' },
    { t: 'p', text: 'Смотрите [каталог](/blog/top-blogerov-it) и [сайт](https://example.com).' },
    { t: 'img', src: 'a.webp', alt: 'Ноутбук' },
    { t: 'h2', text: 'Цены' },
    { t: 'table', head: ['A', 'B'], rows: [['1', '2']] },
    { t: 'tool', name: 'Сервис', text: 'Текст про сервис.', pros: ['плюс'], cons: ['минус'], price: 'от 500 ₽' },
  ],
  faq: [{ q: 'Сколько стоит?', a: 'Зависит от охвата.' }],
};

test('fromBlocks splits sections on h2 and collects links, images, tables', () => {
  const a = fromBlocks(page);
  assert.deepEqual(a.sections.map((s) => s.h2), ['', 'Где искать', 'Цены']);
  assert.deepEqual(a.links.map((l) => l.href), ['/blog/top-blogerov-it', 'https://example.com']);
  assert.equal(a.images.length, 1);
  assert.equal(a.tables, 1);
  assert.equal(a.h1, page.title);
  assert.equal(a.description, 'Описание');
});

test('fullText contains lead, list items, tool text and faq', () => {
  const t = fromBlocks(page).fullText;
  for (const s of ['Вступление', 'Коротко раз', 'Текст про сервис', 'от 500 ₽', 'Зависит от охвата']) assert.ok(t.includes(s), s);
  assert.ok(!t.includes('](/blog'), 'markdown link syntax stripped');
});

test('runChecks counts passed checks and turns a crash into a block', () => {
  const checks = [
    { id: 'ok', group: 'seo', run: () => [] },
    { id: 'warny', group: 'seo', run: () => [{ id: 'warny', severity: 'warn', where: 'title', message: 'длинно' }] },
    { id: 'boom', group: 'seo', run: () => { throw new Error('сломалось'); } },
  ];
  const r = runChecks(fromBlocks(page), {}, checks);
  assert.equal(r.total, 3);
  assert.equal(r.passed, 2);
  assert.equal(r.blocks.length, 1);
  assert.match(r.blocks[0].message, /сломалось/);
  assert.equal(r.warns.length, 1);
  assert.equal(r.ok, false);
  assert.match(formatReport(r), /boom/);
});

test('fromBlocks also extracts HTML <a href> links (Bordy pages)', () => {
  const a = fromBlocks({ title: 't', lede: 'x', blocks: [{ t: 'p', html: 'См. <a href="/ru/instrukcii/zaderzhka/">гайд</a> и <strong>важное</strong>.' }, { t: 'ul', items: ['<a href="https://apps.apple.com/app/x">App Store</a>'] }] });
  assert.deepEqual(a.links.map((l) => l.href), ['/ru/instrukcii/zaderzhka/', 'https://apps.apple.com/app/x']);
  assert.ok(!a.fullText.includes('<a'), 'tags stripped from text');
});
