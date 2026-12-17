'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseHTML } = require('linkedom');
const serp = require('../core/serp');
const { detectBlock, NeedHuman } = require('../core/browser');

const doc = (name) => parseHTML(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8')).document;

test('parseYandexSerp returns organic results only, without ads', () => {
  const r = serp.parseYandexSerp(doc('serp-yandex.html'));
  assert.ok(r.results.length >= 5, `got ${r.results.length}`);
  assert.ok(r.results.every((x) => /^https:\/\//.test(x.url)));
  assert.ok(r.results.every((x) => !/yabs\.yandex|\/an\/count/.test(x.url)));
  assert.ok(r.results.some((x) => x.url.includes('practicum.yandex.ru')), 'organic with «Реклама» in title is kept');
  assert.ok(r.results.every((x) => x.title));
});

test('parseGoogleSerp returns titles, domains and people-also-ask questions', () => {
  const r = serp.parseGoogleSerp(doc('serp-google.html'));
  assert.ok(r.results.length >= 5);
  assert.ok(r.results.every((x) => x.title && /^https?:\/\//.test(x.site)));
  assert.ok(r.questions.length >= 3);
  assert.match(r.questions[0], /\?$/);
});

test('detectBlock recognises captcha and login pages', () => {
  assert.equal(detectBlock(doc('captcha.html'), 'https://yandex.ru/showcaptcha?x=1'), 'captcha');
  assert.equal(detectBlock(doc('captcha.html'), 'https://yandex.ru/search'), 'captcha');
  assert.equal(detectBlock(doc('serp-yandex.html'), 'https://passport.yandex.ru/auth?retpath=x'), 'login');
  assert.equal(detectBlock(doc('serp-yandex.html'), 'https://yandex.ru/search?text=x'), null);
});

test('serp.top raises NeedHuman on a captcha page and does not cache it', async () => {
  const fake = { goto: async () => {}, url: () => 'https://yandex.ru/showcaptcha?x', evaluate: async (fn, arg) => { globalThis.document = doc('captcha.html'); try { return fn(arg); } finally { delete globalThis.document; } }, waitForTimeout: async () => {} };
  process.env.CF_STATE = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cf-'));
  await assert.rejects(serp.top('реклама у блогеров', 'yandex', { page: fake }), (e) => e instanceof NeedHuman && e.reason === 'captcha');
  assert.equal(fs.readdirSync(path.join(process.env.CF_STATE, 'serp')).length, 0);
  delete process.env.CF_STATE;
});
