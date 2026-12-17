'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractNumbers, words, stem } = require('../core/text');

const one = (s, locale) => extractNumbers(s, { locale })[0];

test('words keep accented letters (es, de, fr)', () => {
  assert.deepEqual(words('Retraso del vuelo: indemnización'), ['retraso', 'del', 'vuelo', 'indemnización']);
  assert.deepEqual(words('Flugverspätung Entschädigung'), ['flugverspätung', 'entschädigung']);
  assert.deepEqual(words('Vol retardé à Paris'), ['vol', 'retardé', 'à', 'paris']);
});

test('english numbers: thousands comma, units, currency', () => {
  assert.deepEqual([one('compensation of €600 per passenger', 'en').value, one('compensation of €600 per passenger', 'en').unit], [600, 'eur']);
  assert.deepEqual([one('up to $1,550 under DOT rules', 'en').value, one('up to $1,550 under DOT rules', 'en').unit], [1550, 'usd']);
  assert.deepEqual([one('a delay of 3 hours', 'en').value, one('a delay of 3 hours', 'en').unit], [3, 'hour']);
  assert.deepEqual([one('within 7 days', 'en').value, one('within 7 days', 'en').unit], [7, 'day']);
  assert.deepEqual([one('over 3,500 km', 'en').value, one('over 3,500 km', 'en').unit], [3500, 'km']);
});

test('german and spanish numbers: dot thousands, comma decimals', () => {
  assert.deepEqual([one('bis zu 1.500 km', 'de').value, one('bis zu 1.500 km', 'de').unit], [1500, 'km']);
  assert.deepEqual([one('600 Euro Entschädigung', 'de').value, one('600 Euro Entschädigung', 'de').unit], [600, 'eur']);
  assert.deepEqual([one('después de 5 horas', 'es').value, one('después de 5 horas', 'es').unit], [5, 'hour']);
  assert.deepEqual([one('2,5 %', 'es').value, one('2,5 %', 'es').unit], [2.5, 'percent']);
});

test('french numbers: space thousands, jours', () => {
  assert.deepEqual([one('1 500 km', 'fr').value, one('1 500 km', 'fr').unit], [1500, 'km']);
  assert.deepEqual([one('sous 7 jours', 'fr').value, one('sous 7 jours', 'fr').unit], [7, 'day']);
});

test('russian keeps working without a locale', () => {
  assert.deepEqual([one('Гарантия 3 года').value, one('Гарантия 3 года').unit], [3, 'year']);
});

test('stem strips simple plurals for latin languages', () => {
  assert.equal(stem('flights'), stem('flight'));
  assert.equal(stem('vuelos'), stem('vuelo'));
});
