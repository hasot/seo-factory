'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-pace-'));
const pace = require('../core/pace');

test('one publication per day: the second approve of the day is queued', async () => {
  const published = [];
  const app = { name: 'paceapp', perDay: 1 };
  const publishNow = async (id) => (published.push(id), `https://x/${id}`);
  const r1 = await pace.approve(app, 'd1', { publishNow, today: '2026-12-17' });
  assert.equal(r1.status, 'published');
  const r2 = await pace.approve(app, 'd2', { publishNow, today: '2026-12-17' });
  assert.equal(r2.status, 'queued');
  assert.equal(r2.date, '2026-12-18');
  const r3 = await pace.approve(app, 'd3', { publishNow, today: '2026-12-17' });
  assert.equal(r3.date, '2026-12-19', 'each queued draft gets its own day');
  assert.deepEqual(published, ['d1']);
});

test('the daily run publishes exactly one queued draft per day, oldest first', async () => {
  const published = [];
  const app = { name: 'paceapp', perDay: 1 };
  const publishNow = async (id) => (published.push(id), `https://x/${id}`);
  assert.equal((await pace.releaseQueued(app, { publishNow, today: '2026-12-18' })).id, 'd2');
  assert.equal(await pace.releaseQueued(app, { publishNow, today: '2026-12-18' }), null, 'already one today');
  assert.equal((await pace.releaseQueued(app, { publishNow, today: '2026-12-19' })).id, 'd3');
  assert.deepEqual(published, ['d2', 'd3']);
});

test('force publishes beyond the daily limit', async () => {
  const app = { name: 'paceapp2', perDay: 1 };
  const publishNow = async (id) => `https://x/${id}`;
  await pace.approve(app, 'a', { publishNow, today: '2026-12-20' });
  assert.equal((await pace.approve(app, 'b', { publishNow, today: '2026-12-20', force: true })).status, 'published');
});

test('writing: one article per day — wroteToday after a run', () => {
  const app = { name: 'paceapp3' };
  assert.equal(pace.wroteToday(app, '2026-12-17'), false);
  pace.markWritten(app, '2026-12-17', 'topic-a');
  assert.equal(pace.wroteToday(app, '2026-12-17'), true);
  assert.equal(pace.wroteToday(app, '2026-12-18'), false);
});

test('autopilot is active only up to its end date', () => {
  assert.equal(pace.autopilot({ autopilot: { until: '2026-12-24' } }, '2026-12-24'), true);
  assert.equal(pace.autopilot({ autopilot: { until: '2026-12-24' } }, '2026-12-25'), false);
  assert.equal(pace.autopilot({}, '2026-12-20'), false);
});

test('autoPick takes the best proposed topic, skipping strategist rejects and updates', () => {
  const topics = require('../core/topics');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-ap-')), 'topics.json');
  fs.writeFileSync(f, JSON.stringify({ topics: [
    { id: 'low', status: 'proposed', priority: 3, impressions: 10 },
    { id: 'rej', status: 'proposed', priority: 10, strategy: { action: 'reject' } },
    { id: 'upd', status: 'proposed', priority: 9, strategy: { action: 'update:/skolko-stoit-bloger' } },
    { id: 'best', status: 'proposed', priority: 8, impressions: 5, strategy: { action: 'new' } },
    { id: 'noprio', status: 'proposed', impressions: 300, quickWin: true },
  ] }));
  const t = topics.autoPick(f);
  assert.equal(t.id, 'best');
  assert.equal(topics.load(f).topics.find((x) => x.id === 'best').status, 'approved');
  assert.equal(topics.load(f).topics.find((x) => x.id === 'best').approvedBy, 'autopilot');
});

test('autoPick without strategist priorities falls back to impressions and quick wins', () => {
  const topics = require('../core/topics');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-ap-')), 'topics.json');
  fs.writeFileSync(f, JSON.stringify({ topics: [{ id: 'a', status: 'proposed', impressions: 10 }, { id: 'b', status: 'proposed', impressions: 44, quickWin: true }] }));
  assert.equal(topics.autoPick(f).id, 'b');
});

test('localeFor rotates languages by weight: en and ru twice a week, es/de/fr once', () => {
  const app = { locales: ['en', 'ru', 'es', 'de', 'fr'], localeWeights: { en: 2, ru: 2, es: 1, de: 1, fr: 1 } };
  const week = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'].map((d) => pace.localeFor(app, d));
  const count = (l) => week.filter((x) => x === l).length;
  assert.deepEqual([count('en'), count('ru'), count('es'), count('de'), count('fr')], [2, 2, 1, 1, 1]);
  assert.equal(pace.localeFor({ locales: ['ru'] }, '2026-12-14'), 'ru');
});

test('topics: nextApproved and autoPick respect the locale', () => {
  const topics = require('../core/topics');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-loc-')), 'topics.json');
  fs.writeFileSync(f, JSON.stringify({ topics: [{ id: 'ru1', status: 'approved' }, { id: 'en1', locale: 'en', status: 'proposed', priority: 5 }, { id: 'de1', locale: 'de', status: 'approved' }] }));
  assert.equal(topics.nextApproved(f, { locale: 'ru' }).id, 'ru1', 'no locale means ru');
  assert.equal(topics.nextApproved(f, { locale: 'de' }).id, 'de1');
  assert.equal(topics.nextApproved(f, { locale: 'en' }), null);
  assert.equal(topics.autoPick(f, { locale: 'en' }).id, 'en1');
  assert.equal(topics.autoPick(f, { locale: 'fr' }), null);
});

test('localeFor with a weekly schedule rotates languages week by week', () => {
  const pace = require('../core/pace');
  const app = { locales: ['en', 'ru', 'es', 'de', 'fr'], localeWeights: { en: 2, ru: 2 }, schedule: ['thu'] };
  const thursdays = ['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31', '2027-01-07', '2027-01-14'].map((d) => pace.localeFor(app, d));
  assert.deepEqual([...thursdays].sort(), ['de', 'en', 'en', 'es', 'fr', 'ru', 'ru']);
});
