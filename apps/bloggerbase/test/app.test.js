'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FX = path.join(__dirname, 'fixtures');
const read = (n) => JSON.parse(fs.readFileSync(path.join(FX, n), 'utf8'));
const app = require('../app');
const bbChecks = require('../checks');
const run = (id, a, ctx) => bbChecks.find((c) => c.id === id).run(a, ctx);

function workWith(page) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-'));
  fs.writeFileSync(path.join(dir, 'page.json'), JSON.stringify(page));
  return dir;
}

test('toArticle on a real list page gives sections, faq, tools as text', () => {
  const a = app.toArticle(workWith(read('list-page.json')));
  assert.ok(a.sections.length >= 5);
  assert.ok(a.faq.length >= 3);
  assert.ok(a.fullText.includes('Plibber'));
});

test('toArticle on a real niche page uses items and figures', () => {
  const a = app.toArticle(workWith(read('niche-page.json')));
  assert.ok(a.fullText.includes('Немецкий с нуля'));
  assert.ok(a.images.length >= 1);
});

test('factsFrom collects tariff prices and channel numbers', () => {
  const f = app.factsFrom(fs.readFileSync(path.join(FX, 'llms.txt'), 'utf8'), read('niche-input.json'));
  const has = (v, u) => f.numbers.some((n) => n.value === v && n.unit === u);
  assert.ok(has(999, 'rub'));
  assert.ok(has(2999, 'rub'));
  assert.ok(has(15000, 'rub'));
  assert.ok(has(42000, 'views'), 'median views of a channel');
  assert.ok(has(853000, 'subscribers'), 'followers of a channel');
  assert.ok(f.forbidden.some((x) => x instanceof RegExp && x.test('в нашей базе 120 000 блогеров') === false && x.test('120 000 блогеров в базе')));
});

test('prepare writes llms, existing and niche input via the API', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-'));
  const calls = [];
  const api = {
    get: async (p) => {
      calls.push(p);
      if (p.startsWith('/admin/blog/existing')) return read('existing.json');
      if (p.startsWith('/admin/blog/niche-input')) return read('niche-input.json');
      throw new Error(p);
    },
    text: async () => fs.readFileSync(path.join(FX, 'llms.txt'), 'utf8'),
  };
  const ctx = await app.prepare({ id: 'top-blogerov-inostrannye-yazyki', kind: 'niche', category: 'Иностранные языки' }, dir, { api });
  for (const f of ['llms.txt', 'existing.json', 'input.json']) assert.ok(fs.existsSync(path.join(dir, f)), f);
  assert.ok(calls.some((c) => c.includes('category=')));
  assert.ok(ctx.facts.numbers.some((n) => n.value === 42000));
  assert.ok(ctx.existingUrls.has('/blog/top-blogerov-python'));
});

// ── свои проверки BloggerBase ──
const listCtx = () => ({ ledger: [{ url: 'https://plibber.ru/tariffs', value: null, quote: '' }, { url: 'https://telegrator.ru/x', value: null, quote: '' }], page: read('list-page.json') });

test('bb-not-first: ours first because «мы делаем» (real old page) → block; with a method → ok', () => {
  const page = read('list-page.json');
  assert.equal(run('bb-not-first', app.toArticle(workWith(page)), { page })[0].severity, 'block');
  const withMethod = { ...page, lead: `${page.lead} Порядок — по методике: главный критерий — прямые контакты с админами без комиссии площадки.` };
  assert.deepEqual(run('bb-not-first', app.toArticle(workWith(withMethod)), { page: withMethod }), []);
});

test('bb-honest-cons: ours without cons → block', () => {
  const page = read('list-page.json');
  assert.deepEqual(run('bb-honest-cons', null, { page }), []);
  const bad = { ...page, blocks: page.blocks.map((b) => (b.t === 'tool' && b.ours ? { ...b, cons: [] } : b)) };
  assert.equal(run('bb-honest-cons', null, { page: bad })[0].severity, 'block');
});

test('bb-competitor-price-sourced: price without a ledger entry from that service → block', () => {
  const ctx = listCtx();
  assert.deepEqual(run('bb-competitor-price-sourced', null, ctx), []);
  ctx.ledger = ctx.ledger.slice(1);
  const f = run('bb-competitor-price-sourced', null, ctx);
  assert.equal(f[0].severity, 'block');
  assert.match(f[0].message, /Plibber/);
});

test('bb-channels-alive: a quiet channel in the niche list → block', () => {
  const input = read('niche-input.json');
  const page = { ...read('niche-page.json'), items: [{ id: input.candidates[1].id, text: 'x' }] };
  const f = run('bb-channels-alive', null, { page, input, today: '2026-12-17' });
  assert.equal(f[0].severity, 'block');
  const ok = { ...page, items: [{ id: input.candidates[0].id, text: 'x' }] };
  assert.deepEqual(run('bb-channels-alive', null, { page: ok, input, today: '2026-12-17' }), []);
});

test('factsFrom takes numbers from channel names and descriptions', () => {
  const input = { candidates: [{ name: 'Smart Alex 100 % English', followers: 1, description: 'английский для детей от 0 до 5 лет' }] };
  const f = app.factsFrom('', input);
  assert.ok(f.numbers.some((n) => n.value === 100 && n.unit === 'percent'));
});

test('prepare sets niche limits and flat structure', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-'));
  const api = { get: async (p) => (p.includes('existing') ? read('existing.json') : read('niche-input.json')), text: async () => '' };
  const ctx = await app.prepare({ id: 'x', kind: 'niche' }, dir, { api });
  assert.equal(ctx.flat, true);
  assert.ok(ctx.limits.minWords < 900);
});

test('keywords.relevant keeps business and niche queries, drops single-person names', () => {
  const ok = ['реклама в телеграмме цена у блоггеров', 'подобрать блогеров', 'мото блоггеры', 'база контактов блоггеров', 'найти автора блога', 'фитнес блогеры'];
  const no = ['добряк блогер', 'алина бобёр', 'саня во флориде -- telegram', 'блогерши дуброва и комарова', 'сколько подписчиков у а4 на ютубе', 'серверные технологии', 'илья пригожин блогер'];
  for (const q of ok) assert.ok(app.keywords.relevant(q), q);
  for (const q of no) assert.ok(!app.keywords.relevant(q), q);
});

test('review I-10: validate always asks the server for a dry run', async () => {
  let opts = null;
  await app.validate('/tmp', { api: { publish: async (d, o) => ((opts = o), { ok: true, errors: [] }) } });
  assert.equal(opts.dryRun, true);
});

test('review I-8: roles cannot read BloggerBase secrets or curl arbitrary URLs', () => {
  for (const role of ['researcher', 'writer', 'editor']) {
    const tools = app.allowedTools(role);
    assert.ok(!tools.includes('Bash(curl:*)'), role);
  }
  assert.ok(app.disallowedTools().some((t) => t.includes('.bloggerbase-autopublish')));
});

test('bb-price-tool-link: a price article must link the free price estimator early', () => {
  const blocks = (link, at) => {
    const ps = Array.from({ length: 8 }, (_, i) => ({ t: 'p', text: `Абзац ${i} про цены рекламы у блогеров.` }));
    if (link) ps[at] = { t: 'p', text: 'Цену у конкретного канала проверьте в [бесплатной оценке](/skolko-stoit-bloger).' };
    return [{ t: 'h2', text: 'Цены' }, ...ps];
  };
  const ctx = (page) => ({ page, brief: { mainQuery: 'сколько стоит реклама у блогера' } });
  const pageNo = { title: 'Сколько стоит реклама у блогера', lead: 'x', blocks: blocks(false) };
  assert.equal(run('bb-price-tool-link', app.toArticle(workWith(pageNo)), ctx(pageNo))[0].severity, 'block');
  const pageEarly = { ...pageNo, blocks: blocks(true, 1) };
  assert.deepEqual(run('bb-price-tool-link', app.toArticle(workWith(pageEarly)), ctx(pageEarly)), []);
  const pageLate = { ...pageNo, blocks: blocks(true, 7) };
  assert.equal(run('bb-price-tool-link', app.toArticle(workWith(pageLate)), ctx(pageLate))[0].severity, 'block');
  const other = { title: 'Как найти блогера', lead: 'x', blocks: [{ t: 'h2', text: 'Поиск' }, { t: 'p', text: 'Ищите по нише и смотрите свежие ролики.' }] };
  assert.deepEqual(run('bb-price-tool-link', app.toArticle(workWith(other)), { page: other, brief: { mainQuery: 'как найти блогера' } }), []);
});

test('prepare copies the BloggerBase services list for the agents', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-'));
  const api = { get: async () => read('existing.json'), text: async () => '' };
  await app.prepare({ id: 'x', kind: 'list' }, dir, { api });
  assert.match(fs.readFileSync(path.join(dir, 'services.md'), 'utf8'), /skolko-stoit-bloger/);
});

test('saveDraft puts the article on the site as a draft and remembers its id', async () => {
  process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-bbd-'));
  const work = workWith(read('list-page.json'));
  let opts = null;
  const api = { publish: async (d, o) => ((opts = o), { ok: true, errors: [], id: 'post42', slug: 's', url: 'https://blogger-base.ru/blog/s' }) };
  const id = await app.saveDraft(work, { passed: 1, total: 1 }, { id: 't' }, { api });
  assert.deepEqual(opts, { dryRun: false, status: 'draft' });
  const site = JSON.parse(fs.readFileSync(path.join(process.env.CF_STATE, 'drafts', 'bloggerbase', id, 'site.json'), 'utf8'));
  assert.equal(site.id, 'post42');
  delete process.env.CF_STATE;
});

test('publish of a site draft flips its status to published', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-'));
  fs.writeFileSync(path.join(dir, 'site.json'), JSON.stringify({ id: 'post42', slug: 's', url: 'https://blogger-base.ru/blog/s' }));
  const calls = [];
  const api = { setStatus: async (id, st) => (calls.push([id, st]), { slug: 's', status: st }), publish: async () => { throw new Error('must not re-upload'); } };
  const pinged = [];
  const ping = async (o) => (pinged.push(o), [{ endpoint: 'https://yandex.com/indexnow', status: 202 }]);
  const url = await app.publish(dir, { api, ping });
  assert.deepEqual(calls, [['post42', 'published']]);
  assert.equal(url, 'https://blogger-base.ru/blog/s');
  // IndexNow: отправлено — и это записано как «отправлено», не «в индексе».
  if (pinged.length) {
    assert.deepEqual(pinged[0].urls, ['https://blogger-base.ru/blog/s', 'https://blogger-base.ru/blog']);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'site.json'), 'utf8')).submitted.indexnow[0].status, 202);
  }
});

test('bb-price-tool-link: any article that talks about ad prices must link the estimator', () => {
  const page = { title: 'Как найти блогера для рекламы', lead: 'x', blocks: [{ t: 'h2', text: 'Бюджет' }, { t: 'p', text: 'Цена рекламы у блогера зависит от просмотров, а не от подписчиков.' }, { t: 'p', text: 'Дальше о поиске.' }] };
  assert.equal(run('bb-price-tool-link', app.toArticle(workWith(page)), { page, brief: { mainQuery: 'как найти блогера' } })[0].severity, 'block');
});

test('discard hides the site draft', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-'));
  fs.writeFileSync(path.join(dir, 'site.json'), JSON.stringify({ id: 'post42' }));
  const calls = [];
  await app.discard(dir, { api: { setStatus: async (id, st) => calls.push([id, st]) } });
  assert.deepEqual(calls, [['post42', 'hidden']]);
});

test('bb-price-tool-link (higher): in a price article the link must be in the lead or the first 3 paragraphs', () => {
  const ps = (at) => [{ t: 'h2', text: 'Цены' }, ...Array.from({ length: 8 }, (_, i) => ({ t: 'p', text: i === at ? 'Проверьте цену в [бесплатной оценке](/skolko-stoit-bloger).' : `Абзац ${i}.` }))];
  const ctx = (page) => ({ page, brief: { mainQuery: 'сколько стоит реклама у блогера' } });
  const p3 = { title: 'Сколько стоит реклама у блогера', lead: 'x', blocks: ps(2) };
  assert.deepEqual(run('bb-price-tool-link', app.toArticle(workWith(p3)), ctx(p3)), []);
  const p4 = { ...p3, blocks: ps(3) };
  assert.equal(run('bb-price-tool-link', app.toArticle(workWith(p4)), ctx(p4))[0].severity, 'block');
  const lead = { ...p3, lead: 'Ответ: [оцените цену блогера](/skolko-stoit-bloger).', blocks: ps(-1) };
  assert.deepEqual(run('bb-price-tool-link', app.toArticle(workWith(lead)), ctx(lead)), []);
});

test('bb-price-tool-link (higher): elsewhere the link must sit at the first price mention or right after it', () => {
  const page = (linkAt) => ({ title: 'Как найти блогера', lead: 'x', blocks: [{ t: 'p', text: 'Ищите по нише.' }, { t: 'p', text: 'Цена рекламы у блогера зависит от просмотров.' }, { t: 'p', text: linkAt === 2 ? 'Узнать её — [оценка](/skolko-stoit-bloger).' : 'Дальше о контактах.' }, { t: 'p', text: 'Ещё абзац.' }, { t: 'p', text: linkAt === 4 ? 'Внизу [оценка](/skolko-stoit-bloger).' : 'Конец.' }] });
  const c = (p) => ({ page: p, brief: { mainQuery: 'как найти блогера' } });
  assert.deepEqual(run('bb-price-tool-link', app.toArticle(workWith(page(2))), c(page(2))), []);
  assert.equal(run('bb-price-tool-link', app.toArticle(workWith(page(4))), c(page(4)))[0].severity, 'block');
});

test('prepare excludes only its own saved draft, never a published duplicate', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-resume-'));
  const state = require('../../../core/state');
  const own = path.join(state.dir('drafts', 'bloggerbase'), 'resume-test');
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(own, 'topic.json'), JSON.stringify({ id: 'resume-topic' }));
  fs.writeFileSync(path.join(own, 'site.json'), JSON.stringify({ id: 'server-id', slug: 'resume-topic' }));
  for (const status of ['draft', 'published']) {
    const ctx = await app.prepare({ id: 'resume-topic', kind: 'list' }, work, { api: { text: async () => '', get: async () => [{ slug: 'resume-topic', status }] } });
    assert.equal(ctx.existing.length, status === 'draft' ? 0 : 1);
  }
});
