'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractNumbers, sentences, words, stem } = require('../core/text');

const one = (s) => extractNumbers(s)[0];

test('digits with a year unit', () => {
  assert.deepEqual([one('Гарантия 3 года').value, one('Гарантия 3 года').unit], [3, 'year']);
});
test('numerals written as words', () => {
  const n = one('Даём три года гарантии');
  assert.equal(n.value, 3);
  assert.equal(n.unit, 'year');
});
test('roubles in both spellings', () => {
  assert.deepEqual([one('стоит 1 000 ₽').value, one('стоит 1 000 ₽').unit], [1000, 'rub']);
  assert.deepEqual([one('стоит 1000 руб.').value, one('стоит 1000 руб.').unit], [1000, 'rub']);
});
test('percent with a decimal comma', () => {
  const n = one('доля 12,5 % аудитории');
  assert.equal(n.value, 12.5);
  assert.equal(n.unit, 'percent');
});
test('thousands of views', () => {
  const n = one('медиана 42 тыс. просмотров');
  assert.equal(n.value, 42000);
  assert.equal(n.unit, 'views');
});
test('days', () => {
  assert.equal(one('изготовим за 3 дня').unit, 'day');
});
test('context keeps neighbouring words', () => {
  assert.match(one('Мы изготовим столешницу за 3 дня без предоплаты').context, /столешницу.*дня.*предоплаты/);
});
test('years like 2026 are not quantities', () => {
  assert.equal(extractNumbers('в 2026 году').length, 0);
});
test('sentences split on terminal punctuation but not on abbreviations', () => {
  assert.equal(sentences('Раз. Два! Три?').length, 3);
  assert.equal(sentences('Это т. е. одно. А 42 тыс. просмотров — второе.').length, 2);
});
test('words and stem', () => {
  assert.deepEqual(words('Реклама у блогеров!'), ['реклама', 'у', 'блогеров']);
  assert.equal(stem('блогеров'), stem('блогеры'));
});

test('review I-7: a step number does not borrow the next number\'s unit', () => {
  const ns = extractNumbers('Шаг 2: 5000 ₽');
  assert.equal(ns.find((n) => n.value === 2).unit, null);
  assert.equal(ns.find((n) => n.value === 5000).unit, 'rub');
});
test('review I-7: multiplier without a noun is a count, not skipped', () => {
  assert.deepEqual([one('охват 850 тыс.').value, one('охват 850 тыс.').unit], [850000, 'count']);
});
test('review I-7: thousands separator does not cross a newline', () => {
  assert.equal(one('до 15\n200 блогеров').value, 15);
});
test('review I-7: compound number words', () => {
  assert.deepEqual([one('двадцать пять лет').value, one('двадцать пять лет').unit], [25, 'year']);
});

test('a unit is not taken across a colon, equals sign or dash', () => {
  assert.equal(extractNumbers('Причин четыре: просмотры, ниша, доля').filter((n) => n.unit).length, 0);
  assert.equal(extractNumbers('прайс ÷ просмотры × 1 000 = ___ ₽').filter((n) => n.unit).length, 0);
  assert.equal(one('медиана 42 тыс. просмотров').unit, 'views', 'ordinary case still works');
});
test('«один/одного» in words is not a checkable fact', () => {
  assert.equal(extractNumbers('цена одного просмотра').length, 0);
});
