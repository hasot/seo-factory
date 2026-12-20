'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// BMP 64×48: горизонтальный градиент (или обратный) — для отпечатков без внешних файлов.
function bmp(file, reverse = false) {
  const w = 64; const h = 48; const row = w * 3; const size = 54 + row * h;
  const b = Buffer.alloc(size);
  b.write('BM'); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const v = Math.round(((reverse ? w - x : x) / w) * 255 * (0.5 + (y % 8) / 16));
    const p = 54 + y * row + x * 3; b[p] = v; b[p + 1] = v; b[p + 2] = v;
  }
  fs.writeFileSync(file, b);
}

function withState(fn) {
  return async () => {
    const prev = process.env.CF_STATE;
    process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-art-'));
    try { await fn(); } finally { if (prev === undefined) delete process.env.CF_STATE; else process.env.CF_STATE = prev; }
  };
}

test('pick: consecutive articles get different cover styles, palettes and heroes', withState(() => {
  const art = require('../core/artdirection');
  const app = { name: 'x' };
  const briefs = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => art.pick(app, { id }));
  assert.equal(new Set(briefs.map((b) => b.cover.style)).size, 6);
  assert.equal(new Set(briefs.map((b) => b.cover.palette)).size, 6);
  const people = briefs.map((b) => b.cover.person).filter(Boolean);
  assert.equal(new Set(people).size, people.length, 'a hero is not repeated');
  for (const b of briefs) assert.ok(!b.body.some((x) => x.style === b.cover.style), 'body images differ from the cover');
  assert.match(art.format(briefs[0]), /Обложка/);
}));

test('pick: re-running the same topic replaces its history entry', withState(() => {
  const art = require('../core/artdirection');
  art.pick({ name: 'x' }, { id: 'a' });
  art.pick({ name: 'x' }, { id: 'a' });
  assert.equal(art.history('x').length, 1);
}));

test('dhash: the same picture is close, a mirrored one is far', () => {
  const art = require('../core/artdirection');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-hash-'));
  bmp(path.join(dir, 'a.bmp'));
  bmp(path.join(dir, 'b.bmp'));
  bmp(path.join(dir, 'c.bmp'), true);
  const [a, b, c] = ['a', 'b', 'c'].map((n) => art.dhash(path.join(dir, `${n}.bmp`)));
  assert.equal(a.length, 64);
  assert.equal(art.distance(a, b), 0);
  assert.ok(art.distance(a, c) > art.SIMILAR);
});

test('cover-variety blocks a cover that looks like a past cover of the site', withState(() => {
  const art = require('../core/artdirection');
  const state = require('../core/state');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-cv-'));
  fs.mkdirSync(path.join(work, 'img'));
  bmp(path.join(work, 'img', 'cover.png'));
  const past = path.join(work, 'past.bmp');
  bmp(past);
  fs.writeFileSync(path.join(state.dir('x'), 'cover-hashes.json'), JSON.stringify([{ id: 'old-article', hash: art.dhash(past) }]));
  const f = art.coverVariety.run({}, { app: { name: 'x' }, workDir: work, topic: { id: 'new' } });
  assert.equal(f[0].severity, 'block');
  assert.match(f[0].message, /old-article/);
  fs.writeFileSync(path.join(state.dir('x'), 'cover-hashes.json'), '[]');
  assert.deepEqual(art.coverVariety.run({}, { app: { name: 'x' }, workDir: work, topic: { id: 'new' } }), []);
}));
