'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FX = path.join(__dirname, 'fixtures');
const read = (n) => JSON.parse(fs.readFileSync(path.join(FX, n), 'utf8'));
const app = require('../app');
const run = (id, a, ctx) => app.checks.find((c) => c.id === id).run(a, ctx);
const workWith = (page) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bordy-'));
  fs.writeFileSync(path.join(d, 'page.json'), JSON.stringify(page));
  return d;
};
const ruOnly = (over = {}) => {
  const p = read('page.json');
  return { ...p, locales: { ru: { ...p.locales.ru, ...over } } };
};

test('Bordy app is a Russian-market factory with the agent department and one article a day', () => {
  assert.equal(app.name, 'bordy');
  assert.deepEqual(app.locales, ['ru']);
  assert.equal(app.perDay, 1);
  assert.ok(app.pipeline.panel.includes('critic'));
  assert.ok(fs.existsSync(path.join(app.agentsDir, 'writer.md')));
});

test('toArticle reads the ru locale of a real Bordy page', () => {
  const a = app.toArticle(workWith(read('page.json')));
  assert.match(a.title, /Авиарежим/);
  assert.ok(a.sections.length >= 5);
  assert.ok(a.faq.length >= 3);
  assert.ok(!a.fullText.includes('<strong>'));
});

test('factsFrom: numbers from llms.txt, forbidden promises in Russian', () => {
  const f = app.factsFrom(fs.readFileSync(path.join(FX, 'llms.txt'), 'utf8'));
  assert.ok(f.numbers.some((n) => n.value === 5), 'free plan: 5 flights a month');
  const bad = ['Bordy пришлёт пуш о начале посадки', 'приложение есть на Android', 'синхронизация с календарём', 'Bordy проверяет рейс каждые две минуты', 'в Bordy есть прогноз задержки'];
  for (const t of bad) assert.ok(f.forbidden.some((x) => (x instanceof RegExp ? x.test(t) : t.includes(x))), t);
  assert.ok(!f.forbidden.some((x) => x instanceof RegExp && x.test('пуш о задержке рейса')), 'delay push is real');
});

test('bordy-pro-labeled: a Pro feature mentioned without «Pro» blocks', () => {
  const bad = ruOnly({ blocks: [{ t: 'h2', text: 'Гейт' }, { t: 'p', html: 'Bordy пришлёт пуш, когда назначат гейт.' }] });
  assert.equal(run('bordy-pro-labeled', app.toArticle(workWith(bad)), { page: bad })[0].severity, 'block');
  const ok = ruOnly({ blocks: [{ t: 'h2', text: 'Гейт' }, { t: 'p', html: 'В Bordy Pro придёт пуш, когда назначат гейт.' }] });
  assert.deepEqual(run('bordy-pro-labeled', app.toArticle(workWith(ok)), { page: ok }), []);
});

test('bordy-cta: the page needs a cta with a button', () => {
  assert.deepEqual(run('bordy-cta', null, { page: read('page.json') }), []);
  const no = ruOnly({ cta: null });
  assert.equal(run('bordy-cta', null, { page: no })[0].severity, 'block');
});

test('keywords.relevant keeps passenger questions, drops noise', () => {
  for (const q of ['задержка рейса компенсация', 'как узнать гейт', 'отследить рейс по номеру', 'сколько миль я налетал']) assert.ok(app.keywords.relevant(q), q);
  for (const q of ['купить авиабилеты дешево москва', 'вакансии бортпроводник']) assert.ok(!app.keywords.relevant(q), q);
});

test('contentFile builds a ru-only content file for the repo', () => {
  const page = read('page.json');
  const f = app.contentFile({ ...page, locales: { ru: page.locales.ru } }, { id: 'x-test', kind: 'guide', hub: 'guides' }, '2026-12-18');
  assert.deepEqual(Object.keys(f.locales), ['ru']);
  assert.equal(f.id, 'x-test');
  assert.equal(f.published, '2026-12-18');
  assert.match(f.cover.src, /^\/assets\/articles\/x-test\//);
});
