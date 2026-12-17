'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fromBlocks } = require('../core/article');
const topic = require('../core/checks/topic');

const run = (id, a, ctx) => topic.checks.find((c) => c.id === id).run(a, ctx);
const art = (title, seoTitle = title) => fromBlocks({ title, seoTitle, lead: '', blocks: [] });
const EXISTING = [
  { slug: 'barter-s-blogerami', title: 'Бартер с блогерами: как договориться', seoTitle: 'Бартер с блогерами', queries: ['бартер с блогерами', 'бартер блогер условия'] },
  { slug: 'top-blogerov-it', title: 'Топ IT-блогеров: кому заказать интеграцию', seoTitle: 'Топ IT-блогеров' },
  { slug: 'top-blogerov-meditsina', title: 'Топ медицинских блогеров: кому заказать интеграцию', seoTitle: 'Медицинские блогеры' },
  { slug: 'top-blogerov-biohaking', title: 'Топ блогеров о биохакинге: кому заказать интеграцию', seoTitle: 'Блогеры о биохакинге' },
];
const ctx = (over = {}) => ({ existing: EXISTING, slug: 'new-page', brief: { mainQuery: 'как выбрать блогера', queries: ['как выбрать блогера'] }, ...over });

test('duplicate: same slug', () => {
  assert.equal(run('duplicate', art('Что угодно'), ctx({ slug: 'barter-s-blogerami' }))[0].severity, 'block');
});
test('duplicate: same seoTitle', () => {
  assert.equal(run('duplicate', art('Другой', 'Бартер с блогерами'), ctx())[0].severity, 'block');
});
test('duplicate: main query already answered by an existing title', () => {
  assert.equal(run('duplicate', art('Новый'), ctx({ brief: { mainQuery: 'бартер с блогерами', queries: [] } }))[0].severity, 'block');
});
test('duplicate: a new topic passes', () => {
  assert.deepEqual(run('duplicate', art('Как выбрать блогера для рекламы'), ctx()), []);
});
test('cannibal: cluster overlaps queries of one page', () => {
  const f = run('cannibal', art('Бартер'), ctx({ brief: { mainQuery: 'условия бартера', queries: ['бартер блогер условия', 'бартер с блогерами договор'] } }));
  assert.equal(f[0].severity, 'warn');
  assert.match(f[0].message, /barter-s-blogerami/);
});
test('title-formula: same ending as three existing titles', () => {
  const f = run('title-formula', art('Топ блогеров о спорте: кому заказать интеграцию'), ctx());
  assert.equal(f[0].severity, 'warn');
  assert.deepEqual(run('title-formula', art('Блогеры о спорте, которые уже продают рекламу'), ctx()), []);
});
test('pickDuplicate returns the slug that already answers the query', () => {
  assert.equal(topic.pickDuplicate(EXISTING, 'бартер с блогерами'), 'barter-s-blogerami');
  assert.equal(topic.pickDuplicate(EXISTING, 'как выбрать блогера'), null);
});
