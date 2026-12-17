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
