'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fromBlocks } = require('../core/article');
const seo = require('../core/checks/seo');
const geo = require('../core/checks/geo');
const links = require('../core/checks/links');
const typo = require('../core/checks/typo');

const all = [...seo.checks, ...geo.checks, ...links.checks, ...typo.checks];
const run = (id, a, ctx) => all.find((c) => c.id === id).run(a, ctx);

const filler = (n) => Array.from({ length: n }, (_, i) => `Слово${i}`).join(' ');

const base = {
  title: 'Реклама у блогеров: как выбрать канал',
  seoTitle: 'Реклама у блогеров — как выбрать канал',
  seoDescription: 'Как выбрать блогера для рекламы: где искать каналы, как проверить охват и сколько стоит интеграция в 2026 году.',
  lead: 'Рекламу у блогеров выбирают по охвату, аудитории и цене интеграции: начните с ниши и средних просмотров.',
  blocks: [
    { t: 'h2', text: 'Где искать каналы' },
    { t: 'p', text: 'Смотрите [подборки](/blog/top-blogerov-it), [цены](/tseny-na-reklamu-u-blogerov) и [каталог](/reklama-u-blogerov).' },
    { t: 'img', src: 'a.webp', alt: 'Маркетолог за ноутбуком' },
    { t: 'h2', text: 'Как проверить охват' },
    { t: 'p', text: 'Сравните медиану просмотров с подписчиками.' },
    { t: 'table', head: ['Площадка', 'Цена'], rows: [['YouTube', 'дороже'], ['Telegram', 'дешевле']] },
  ],
  faq: [
    { q: 'Сколько стоит реклама у блогера?', a: 'Зависит от охвата.' },
    { q: 'Где найти блогера?', a: 'В каталоге.' },
    { q: 'Как проверить накрутку?', a: 'По медиане просмотров.' },
  ],
};
const ctx = (over = {}) => ({
  app: { limits: { seoTitle: 60, descMin: 100, descMax: 160, minWords: 20 } },
  brief: {
    mainQuery: 'реклама у блогеров',
    queries: ['реклама у блогеров', 'как выбрать блогера'],
    groups: [{ h2: 'Где искать', queries: ['где искать блогеров'] }, { h2: 'Охват', queries: ['проверить охват'] }],
    gaps: [{ gap: 'медиана просмотров против подписчиков' }],
    compare: ['YouTube', 'Telegram'],
  },
  serp: { medianWords: 40, texts: [] },
  existingUrls: new Set(['/blog/top-blogerov-it', '/tseny-na-reklamu-u-blogerov', '/reklama-u-blogerov']),
  ...over,
});
const page = (over = {}) => fromBlocks({ ...base, ...over });

test('main-query-placement passes and fails', () => {
  assert.deepEqual(run('main-query-placement', page(), ctx()), []);
  const f = run('main-query-placement', page({ title: 'Как выбрать канал', lead: 'Начнём с ниши.' }), ctx());
  assert.ok(f.some((x) => x.where === 'title'));
});

test('groups-covered flags a group with no heading or text', () => {
  assert.deepEqual(run('groups-covered', page(), ctx()), []);
  const c = ctx();
  c.brief.groups.push({ h2: 'Договор с блогером', queries: ['договор с блогером'] });
  assert.equal(run('groups-covered', page(), c).length, 1);
});

test('gaps-covered flags an unclosed gap', () => {
  assert.deepEqual(run('gaps-covered', page(), ctx()), []);
  const c = ctx();
  c.brief.gaps.push({ gap: 'маркировка рекламы ерид' });
  assert.equal(run('gaps-covered', page(), c)[0].severity, 'block');
});

test('no-stuffing flags a query repeated too often', () => {
  const stuffed = page({ blocks: [...base.blocks, { t: 'p', text: Array(6).fill('Реклама у блогеров.').join(' ') }] });
  assert.equal(run('no-stuffing', stuffed, ctx())[0].severity, 'warn');
  assert.deepEqual(run('no-stuffing', page(), ctx()), []);
});

test('title-desc enforces limits', () => {
  assert.deepEqual(run('title-desc', page(), ctx()), []);
  assert.ok(run('title-desc', page({ seoTitle: 'x'.repeat(70), seoDescription: 'коротко' }), ctx()).length >= 2);
});

test('headings: empty h2 is a block', () => {
  assert.deepEqual(run('headings', page(), ctx()), []);
  assert.equal(run('headings', page({ blocks: [{ t: 'h2', text: '' }, ...base.blocks] }), ctx())[0].severity, 'block');
});

test('length-vs-top: the top\'s median only warns (length is never the fix), twice the top warns', () => {
  assert.equal(run('length-vs-top', page(), ctx({ serp: { medianWords: 500, texts: [] } }))[0].severity, 'warn');
  assert.deepEqual(run('length-vs-top', page(), ctx({ serp: { medianWords: 60, texts: [] } })), []);
  const long = page({ blocks: [...base.blocks, { t: 'p', text: filler(300) }] });
  assert.equal(run('length-vs-top', long, ctx({ serp: { medianWords: 60, texts: [] } }))[0].severity, 'warn');
});

test('uniqueness blocks text copied from the top', () => {
  const copied = 'Сравните медиану просмотров с подписчиками. Смотрите подборки, цены и каталог. Рекламу у блогеров выбирают по охвату, аудитории и цене интеграции: начните с ниши и средних просмотров.';
  assert.equal(run('uniqueness', page(), ctx({ serp: { medianWords: 40, texts: [copied] } }))[0].severity, 'block');
  assert.deepEqual(run('uniqueness', page(), ctx({ serp: { medianWords: 40, texts: ['Совсем другой текст про другое и иначе написанный.'] } })), []);
});

test('images-alt flags a missing alt', () => {
  assert.deepEqual(run('images-alt', page(), ctx()), []);
  assert.equal(run('images-alt', page({ blocks: [{ t: 'img', src: 'b.webp', alt: '' }] }), ctx()).length, 1);
});

test('direct-answer needs the main query in the first 60 words', () => {
  assert.deepEqual(run('direct-answer', page(), ctx()), []);
  assert.equal(run('direct-answer', page({ lead: `${filler(70)} реклама у блогеров` }), ctx())[0].severity, 'block');
});

test('faq count 3–5', () => {
  assert.deepEqual(run('faq', page(), ctx()), []);
  assert.equal(run('faq', page({ faq: [] }), ctx()).length, 1);
});

test('comparison-table required when brief compares options', () => {
  assert.deepEqual(run('comparison-table', page(), ctx()), []);
  const noTable = page({ blocks: base.blocks.filter((b) => b.t !== 'table') });
  assert.equal(run('comparison-table', noTable, ctx())[0].severity, 'block');
  assert.deepEqual(run('comparison-table', noTable, ctx({ brief: { ...ctx().brief, compare: [] } })), []);
});

test('internal-links: 3–5 that exist', () => {
  assert.deepEqual(run('internal-links', page(), ctx()), []);
  const broken = page({ blocks: [{ t: 'p', text: '[нет](/blog/net-takoy)' }] });
  const f = run('internal-links', broken, ctx());
  assert.ok(f.some((x) => /net-takoy/.test(x.message)));
  assert.ok(f.some((x) => /внутренних ссылок/.test(x.message)));
});

test('typography warns on straight quotes', () => {
  assert.deepEqual(run('typography', page(), ctx()), []);
  assert.equal(run('typography', page({ lead: 'Сервис "Пример" хорош.' }), ctx()).length, 1);
});

test('length-vs-top and title-desc use per-page ctx.limits when given', () => {
  const c = ctx({ serp: { medianWords: 0, texts: [] }, limits: { seoTitle: 60, descMin: 100, descMax: 160, minWords: 5000 } });
  assert.equal(run('length-vs-top', page(), c)[0].severity, 'block');
});

test('headings are skipped for flat pages (no h2 by format)', () => {
  assert.deepEqual(run('headings', page({ blocks: [{ t: 'p', text: 'x' }] }), ctx({ flat: true })), []);
});

test('title-desc: seoTitle below seoTitleMin blocks, inside 30–60 passes', () => {
  const L = { seoTitleMin: 30, seoTitle: 60, descMin: 100, descMax: 160, minWords: 1 };
  const short = run('title-desc', page({ seoTitle: 'Реклама у блогеров' }), ctx({ limits: L }));
  assert.match(short.find((f) => f.where === 'seoTitle').message, /нужно 30–60/);
  assert.equal(run('title-desc', page(), ctx({ limits: L })).filter((f) => f.where === 'seoTitle').length, 0);
});

test('publisher-named: comparing our product with rivals needs «we make it»', () => {
  const app = { disclosure: { label: 'Bordy', product: /bordy/i, competitors: /flighty/i, disclosed: /мы\s+делаем\s+bordy/i, example: 'x' } };
  const cmp = page({ lead: 'Bordy и Flighty показывают гейт.' });
  assert.equal(run('publisher-named', cmp, ctx({ app }))[0].severity, 'block');
  assert.deepEqual(run('publisher-named', page({ lead: 'Bordy и Flighty показывают гейт. Мы делаем Bordy, учитывайте это.' }), ctx({ app })), []);
  assert.deepEqual(run('publisher-named', page({ lead: 'Flighty показывает гейт.' }), ctx({ app })), []);
});

test('length-vs-top: above the word cap blocks; cap = 1.5× top median within the site floor and ceiling', () => {
  const { wordCap } = require('../core/checks/seo');
  const L = { minWords: 1, maxWords: 3000, maxWordsFloor: 1500 };
  assert.equal(wordCap(L, 2804), 3000);
  assert.equal(wordCap(L, 1200), 1800);
  assert.equal(wordCap(L, 400), 1500);
  assert.equal(wordCap(L, 0), 3000);
  assert.equal(wordCap({ minWords: 1 }, 1000), null);
  const long = page({ blocks: [...base.blocks, { t: 'p', text: filler(200) }] });
  const f = run('length-vs-top', long, ctx({ serp: { medianWords: 0, texts: [] }, limits: { minWords: 1, maxWords: 100 } }));
  assert.equal(f[0].severity, 'block');
  assert.match(f[0].message, /потолок 100/);
});
