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

test('Bordy app runs the agent department with one article a day', () => {
  assert.equal(app.name, 'bordy');
  assert.equal(app.perDay, 1);
  assert.ok(app.pipeline.panel.includes('critic'));
  assert.ok(fs.existsSync(path.join(app.agentsDir, 'writer.md')));
});

test('toArticle reads the ru locale of a real Bordy page', () => {
  const a = app.toArticle(workWith(ruOnly()));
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

test('Bordy covers all site languages with weighted rotation', () => {
  assert.deepEqual(app.locales, ['en', 'ru', 'es', 'de', 'fr']);
  assert.equal(app.localeWeights.en, 2);
  for (const l of app.locales) assert.ok(app.seeds(l).length >= 8, l);
});

test('relevant() works per language', () => {
  assert.ok(app.keywords.relevant('flight delay compensation', 'en'));
  assert.ok(app.keywords.relevant('retraso vuelo indemnización', 'es'));
  assert.ok(app.keywords.relevant('flugverspätung entschädigung', 'de'));
  assert.ok(app.keywords.relevant('vol retardé indemnisation', 'fr'));
  assert.ok(!app.keywords.relevant('cheap flights to paris', 'en'));
});

test('toArticle and checks read the single locale the writer produced', () => {
  const p = read('page.json');
  const en = { ...p, locales: { en: p.locales.en } };
  const a = app.toArticle(workWith(en));
  assert.equal(a.title, p.locales.en.title);
  assert.deepEqual(run('bordy-one-locale', a, { page: en, locale: 'en' }), []);
  assert.equal(run('bordy-one-locale', a, { page: p, locale: 'en' })[0].severity, 'block');
});

test('English forbidden promises', () => {
  const f = app.factsFrom(fs.readFileSync(path.join(FX, 'llms.txt'), 'utf8'), 'en');
  for (const t of ['Bordy sends a push when boarding starts', 'available on Android', 'syncs with your calendar', 'checks your flight every two minutes', 'predicts delays']) {
    assert.ok(f.forbidden.some((x) => (x instanceof RegExp ? x.test(t) : t.includes(x))), t);
  }
});

test('pageUrl: English has no prefix, others do', () => {
  assert.equal(app.pageUrl('en', 'flight-delay'), 'https://bordy.space/flight-delay/');
  assert.equal(app.pageUrl('de', 'flugverspaetung'), 'https://bordy.space/de/flugverspaetung/');
});

test('social posts only for ru and en articles', () => {
  assert.deepEqual(app.socialLangs('ru'), ['ru']);
  assert.deepEqual(app.socialLangs('en'), ['en']);
  assert.deepEqual(app.socialLangs('de'), []);
});

test('mergeLocales adds a new language version to an existing page', () => {
  const p = read('page.json');
  const existing = { ...p, locales: { en: p.locales.en } };
  const merged = app.mergeLocales(existing, { ...p, published: '2026-12-18', locales: { de: p.locales.de } });
  assert.deepEqual(Object.keys(merged.locales).sort(), ['de', 'en']);
  assert.equal(merged.published, p.published, 'first publication date stays');
});

test('mergeLocales: a new language keeps the page\'s modified date', () => {
  const app = require('../app');
  const existing = { id: 'x', published: '2026-11-01', updated: '2026-11-05', related: [], locales: { en: { slug: 'x' } } };
  const merged = app.mergeLocales(existing, { id: 'x', published: '2026-12-18', updated: '2026-12-18', related: [], locales: { de: { slug: 'x-de' } } });
  assert.equal(merged.updated, '2026-11-05');
});

test('bordy-lane-b: a lane B page with Bordy in many paragraphs blocks, lane A does not', () => {
  const c = require('../checks').find((x) => x.id === 'bordy-lane-b');
  const { fromBlocks } = require('../../../core/article');
  const a = fromBlocks({ title: 't', lead: 'Bordy.', blocks: [{ t: 'p', text: 'Bordy раз.' }, { t: 'p', text: 'Bordy два.' }] });
  assert.equal(c.run(a, { topic: { lane: 'B' } })[0].severity, 'block');
  assert.deepEqual(c.run(a, { topic: { lane: 'A' } }), []);
  assert.deepEqual(c.run(a, { topic: {} }), []);
});

test('placeFiles: a new language keeps `updated`, a rewritten language moves it', () => {
  const prev = process.env.CF_STATE;
  process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-bordy-repo-'));
  try {
    const repo = require('../repo');
    const f = path.join(process.env.CF_STATE, 'bordy', 'repo', 'content', 'guide', 'x.json');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ id: 'x', kind: 'guide', published: '2026-11-01', updated: '2026-11-05', locales: { en: { slug: 'x' } } }));
    const img = path.join(process.env.CF_STATE, 'none');
    repo.placeFiles({ id: 'x', kind: 'guide', updated: '2026-12-18', locales: { de: { slug: 'x-de' } } }, img);
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).updated, '2026-11-05');
    repo.placeFiles({ id: 'x', kind: 'guide', updated: '2026-12-19', locales: { en: { slug: 'x' } } }, img);
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).updated, '2026-12-19');
  } finally {
    if (prev === undefined) delete process.env.CF_STATE;
    else process.env.CF_STATE = prev;
  }
});
