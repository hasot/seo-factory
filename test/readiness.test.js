'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-ready-'));
const drafts = require('../core/drafts');
const { contentHash } = require('../core/readiness');
test('publication refuses missing gates and edits after review before calling publisher', async () => {
  const dir = drafts.dirOf('test', 'draft');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'page.json'), '{}');
  let published = false;
  const app = { name: 'test', publish: async () => { published = true; }, validate: async () => ({ ok: true }) };
  await assert.rejects(drafts.approve(app, 'draft'), /не прошёл/);
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify({ ok: true, blocks: [] }));
  fs.writeFileSync(path.join(dir, 'panel.json'), JSON.stringify({ gate: { pass: true }, contentHash: contentHash(dir) }));
  fs.writeFileSync(path.join(dir, 'page.json'), '{"title":"changed"}');
  await assert.rejects(drafts.approve(app, 'draft'), /изменился/);
  assert.equal(published, false);
});
test('init creates independent project and refuses overwrite and path traversal', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-init-'));
  const { create } = require('../core/scaffold');
  create('example', 'https://example.com', root);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'example/project.json'))).site, 'https://example.com');
  assert.ok(fs.existsSync(path.join(root, 'example/agents/project-analyst.md')));
  assert.throws(() => create('example', 'https://example.com', root), /существует/);
  assert.throws(() => create('../escape', 'https://example.com', root));
});

test('changing the customer, offer or article plan invalidates the review stamp', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-customer-stamp-'));
  for (const name of ['topic.json', 'project-map.json', 'customer-brief.json']) {
    const before = contentHash(dir);
    fs.writeFileSync(path.join(dir, name), JSON.stringify({ changed: name }));
    assert.notEqual(contentHash(dir), before, name);
  }
});
