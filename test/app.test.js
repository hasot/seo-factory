'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

test('loadApp returns the BloggerBase app in draft mode', () => {
  const { loadApp } = require('../core/app');
  const app = loadApp('bloggerbase');
  assert.equal(app.name, 'bloggerbase');
  assert.equal(app.site, 'https://blogger-base.ru');
  assert.equal(app.mode, 'draft');
});

test('loadApp rejects an unknown app', () => {
  const { loadApp } = require('../core/app');
  assert.throws(() => loadApp('nope'), /unknown app/);
});

test('state.dir lives under CF_STATE and creates the folder', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-'));
  process.env.CF_STATE = tmp;
  const state = require('../core/state');
  const d = state.dir('x');
  assert.equal(d, path.join(tmp, 'x'));
  assert.ok(fs.existsSync(d));
  delete process.env.CF_STATE;
});

test('cli without a command prints usage and exits 2', () => {
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'factory.js')], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage/i);
});
