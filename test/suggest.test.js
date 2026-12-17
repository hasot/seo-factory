'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-sug-'));
const suggest = require('../core/keywords/suggest');

test('google suggest uses the market language and country', async () => {
  const urls = [];
  const fetchFn = async (u) => (urls.push(u), { ok: true, json: async () => ['flight delay', ['flight delay compensation', 'flight delay compensation usa', 'flight']] });
  const rows = await suggest.expand('flight delay', { locale: 'en', fetchFn, quick: true });
  assert.match(urls[0], /hl=en/);
  assert.match(urls[0], /gl=us/);
  assert.deepEqual(rows.map((r) => r.phrase).sort(), ['flight delay compensation', 'flight delay compensation usa']);
});

test('locale settings: de → hl=de gl=de, ru adds Yandex', () => {
  assert.deepEqual(suggest.market('de'), { hl: 'de', gl: 'de', engines: ['google'] });
  assert.deepEqual(suggest.market('ru').engines, ['yandex', 'google']);
});

test('addProposed stores the locale of new topics', () => {
  const topics = require('../core/topics');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-t-')), 'topics.json');
  fs.writeFileSync(f, JSON.stringify({ topics: [] }));
  topics.addProposed(f, [{ main: 'flight delay compensation', queries: [] }], [], { locale: 'en' });
  assert.equal(topics.load(f).topics[0].locale, 'en');
  assert.equal(topics.load(f).topics[0].id, 'en-flight-delay-compensation');
});

test('slugify folds diacritics instead of breaking words', () => {
  const { slugify } = require('../core/topics');
  assert.equal(slugify('aplicación para seguir vuelos'), 'aplicacion-para-seguir-vuelos');
  assert.equal(slugify('flugverspätung entschädigung'), 'flugverspaetung-entschaedigung');
  assert.equal(slugify('où est mon avion'), 'ou-est-mon-avion');
  assert.equal(slugify('Straße'), 'strasse');
});
