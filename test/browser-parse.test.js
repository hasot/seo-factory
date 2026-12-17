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
  await assert.rejects(serp.top('реклама у блогеров', 'yandex', { page: fake, creds: null }), (e) => e instanceof NeedHuman && e.reason === 'captcha');
  assert.equal(fs.readdirSync(path.join(process.env.CF_STATE, 'serp')).length, 0);
  delete process.env.CF_STATE;
});

test('wordstat.top raises NeedHuman("login") when Yandex sends us to passport', async () => {
  const wordstat = require('../core/wordstat');
  const fake = { goto: async () => {}, url: () => 'https://passport.yandex.ru/pwl-yandex/auth/add?retpath=x', evaluate: async (fn, arg) => { globalThis.document = doc('captcha.html'); try { return fn(arg); } finally { delete globalThis.document; } }, waitForTimeout: async () => {}, on: () => {}, off: () => {} };
  process.env.CF_STATE = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cf-'));
  await assert.rejects(wordstat.top('реклама у блогеров', { page: fake, creds: null }), (e) => e instanceof NeedHuman && e.reason === 'login');
  delete process.env.CF_STATE;
});

test('wordstat.parseTable reads phrase/count rows from the table view', () => {
  const wordstat = require('../core/wordstat');
  const d = parseHTML('<table class="table"><tr><td>Запрос</td><td>Число запросов</td></tr><tr><td><a>реклама у блогеров</a></td><td>12 345</td></tr><tr><td><a>реклама у блогеров цена</a></td><td>2 100</td></tr></table>').document;
  const r = wordstat.parseTable(d);
  assert.deepEqual(r.top[0], { phrase: 'реклама у блогеров', count: 12345 });
  assert.equal(r.total, 12345);
});

test('wordstat.top uses the Yandex Cloud API when a key is configured', async () => {
  const wordstat = require('../core/wordstat');
  process.env.CF_STATE = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cf-'));
  let body = null;
  const fetchFn = async (url, opts) => {
    body = JSON.parse(opts.body);
    assert.match(opts.headers.Authorization, /^Api-Key k1$/);
    return { ok: true, json: async () => ({ totalCount: '5286', results: [{ phrase: 'реклама у блогеров', count: '5286' }, { phrase: 'сколько стоит реклама у блогеров', count: '710' }], associations: [{ phrase: 'ad blogger', count: '1335' }] }) };
  };
  const r = await wordstat.top('Реклама у блогеров', { creds: { key: 'k1', folder: 'f1' }, fetchFn });
  assert.equal(body.folderId, 'f1');
  assert.equal(body.phrase, 'реклама у блогеров');
  assert.equal(r.total, 5286);
  assert.deepEqual(r.top[1], { phrase: 'сколько стоит реклама у блогеров', count: 710 });
  assert.equal(r.similar[0].count, 1335);
  assert.equal(r.source, 'api');
  delete process.env.CF_STATE;
});

test('wordstat.top falls back to the browser when the API fails', async () => {
  const wordstat = require('../core/wordstat');
  process.env.CF_STATE = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cf-'));
  const fake = { goto: async () => {}, url: () => 'https://wordstat.yandex.ru/?words=x', evaluate: async (fn, arg) => { globalThis.document = parseHTML('<table><tr><td>реклама у блогеров</td><td>5 000</td></tr></table>').document; try { return fn(arg); } finally { delete globalThis.document; } }, waitForTimeout: async () => {} };
  const r = await wordstat.top('реклама у блогеров', { creds: { key: 'k', folder: 'f' }, fetchFn: async () => ({ ok: false, status: 500, text: async () => 'boom' }), page: fake });
  assert.equal(r.total, 5000);
  assert.equal(r.source, 'browser');
  delete process.env.CF_STATE;
});

test('parseDdgSerp returns real organic URLs without ads', () => {
  const r = serp.parseDdgSerp(doc('serp-ddg.html'));
  assert.ok(r.results.length >= 5);
  assert.ok(r.results.every((x) => /^https:\/\//.test(x.url) && !/duckduckgo\.com\/y\.js/.test(x.url)));
  assert.ok(r.results.some((x) => x.url.includes('transportation.gov')));
});

test('parseYandexXml reads URLs and titles from the Yandex Search API answer', () => {
  const xml = fs.readFileSync(path.join(__dirname, 'fixtures', 'yandex-api.xml'), 'utf8');
  const r = serp.parseYandexXml(xml);
  assert.equal(r.results.length, 10);
  assert.ok(r.results.some((x) => x.url.includes('flightradar24.com')));
  assert.ok(r.results.every((x) => x.title && !/<|>/.test(x.title)));
});

test('serp.top(yandex) uses the API when a key is configured', async () => {
  process.env.CF_STATE = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cf-'));
  const xml = fs.readFileSync(path.join(__dirname, 'fixtures', 'yandex-api.xml'), 'utf8');
  let body = null;
  const fetchFn = async (u, o) => ((body = JSON.parse(o.body)), { ok: true, json: async () => ({ rawData: Buffer.from(xml).toString('base64') }) });
  const r = await serp.top('статус рейса онлайн', 'yandex', { creds: { key: 'k', folder: 'f' }, fetchFn });
  assert.equal(body.query.searchType, 'SEARCH_TYPE_RU');
  assert.equal(r.source, 'api');
  assert.equal(r.results.length, 10);
  delete process.env.CF_STATE;
});
