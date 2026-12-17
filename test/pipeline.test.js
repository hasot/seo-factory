'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { NeedHuman } = require('../core/browser');

process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-pipe-'));
const { runArticle } = require('../core/pipeline');

const PAGE = {
  title: 'Реклама у блогеров: как выбрать канал',
  seoTitle: 'Реклама у блогеров — как выбрать',
  seoDescription: 'Как выбрать блогера для рекламы: где искать каналы, как проверить охват и на что смотреть перед оплатой интеграции.',
  lead: 'Рекламу у блогеров выбирают по охвату и аудитории.',
  blocks: [{ t: 'h2', text: 'Где искать' }, { t: 'p', text: 'В каталоге.' }],
  faq: [],
};

const DEPT = (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-dept-'));
  for (const [id, stage, req] of [['researcher', 'pre', true], ['writer', 'write', true], ['editor', 'edit', false]]) {
    fs.writeFileSync(path.join(dir, `${id}.md`), `---\nid: ${id}\nstage: ${stage}\ntools: Read, Write\n${req ? 'required: true\n' : ''}---\nпромпт\n`);
  }
  return dir;
})();

function fakeApp(log, { checkFails = 0 } = {}) {
  let left = checkFails;
  return {
    name: 'fake',
    agentsDir: DEPT,
    pipeline: { pre: ['researcher'], writer: 'writer', panel: [], editor: 'editor', thresholds: {}, maxRounds: 3 },
    limits: { seoTitle: 60, descMin: 10, descMax: 300, minWords: 1 },
    prepare: async () => ({ existing: [], existingUrls: new Set(), facts: { numbers: [], forbidden: [] }, slug: 'new' }),
    prompts: { researcher: 'r', writer: () => 'w', editor: 'e' },
    allowedTools: () => ['Read'],
    toArticle: (dir) => require('../core/article').fromBlocks(JSON.parse(fs.readFileSync(path.join(dir, 'page.json'), 'utf8'))),
    checks: [{ id: 'fake-check', group: 'app', run: () => (left-- > 0 ? [{ severity: 'block', where: 'x', message: 'плохо' }] : []) }],
    coreChecks: [],
    validate: async () => ({ ok: true, errors: [] }),
    saveDraft: async (dir) => {
      log.push('draft');
      return 'd1';
    },
  };
}

function deps(log, { researchFails = false, serpThrows = null } = {}) {
  return {
    ddgTop: async () => {
      if (serpThrows) throw serpThrows;
      return { results: [], questions: [] };
    },
    serpTop: async () => {
      if (serpThrows) throw serpThrows;
      return { results: [], questions: [] };
    },
    fetchText: async () => '',
    notify: async (t) => log.push(`tg:${t.split('\n')[0]}`),
    runRole: async ({ role, workDir }) => {
      log.push(role);
      if (role === 'researcher') {
        if (researchFails) return { ok: false, reason: 'нет данных' };
        fs.writeFileSync(path.join(workDir, 'brief.json'), JSON.stringify({ mainQuery: 'реклама у блогеров', groups: [], gaps: [] }));
        fs.writeFileSync(path.join(workDir, 'ledger.json'), '[]');
      }
      if (role === 'writer' || role === 'editor') fs.writeFileSync(path.join(workDir, 'page.json'), JSON.stringify(PAGE));
      return { ok: true, reason: null };
    },
  };
}

const TOPIC = { id: 't1', kind: 'list', mainQuery: 'реклама у блогеров' };

test('all checks pass first time → draft, no editor', async () => {
  const log = [];
  const r = await runArticle(fakeApp(log), TOPIC, { deps: deps(log) });
  assert.equal(r.status, 'draft');
  assert.equal(r.rounds, 0);
  assert.ok(!log.includes('editor'));
  assert.ok(log.includes('draft'));
});

test('checks keep failing → after maxRounds the draft goes to a human, not rejected', async () => {
  const log = [];
  const r = await runArticle(fakeApp(log, { checkFails: 99 }), { ...TOPIC, id: 't2' }, { deps: deps(log) });
  assert.equal(r.status, 'needs-human');
  assert.equal(r.rounds, 3);
  assert.equal(log.filter((x) => x === 'editor').length, 9, 'each round: one edit + two code-fix passes');
  assert.ok(fs.existsSync(path.join(r.dir, 'report.md')));
  assert.ok(log.includes('draft'), 'saved as a draft for review');
  assert.ok(log.some((x) => /нужен|ждёт/.test(x)), 'Dmitry is told');
});

test('editor fixes on round 1 → draft after one round', async () => {
  const log = [];
  const r = await runArticle(fakeApp(log, { checkFails: 1 }), { ...TOPIC, id: 't3' }, { deps: deps(log) });
  assert.deepEqual([r.status, r.rounds], ['draft', 1]);
});

test('researcher FAIL → rejected, writer never runs', async () => {
  const log = [];
  const r = await runArticle(fakeApp(log), { ...TOPIC, id: 't4' }, { deps: deps(log, { researchFails: true }) });
  assert.equal(r.status, 'rejected');
  assert.ok(!log.includes('writer'));
});

test('NeedHuman from search → needs-human, no draft, Telegram told', async () => {
  const log = [];
  const r = await runArticle(fakeApp(log), { ...TOPIC, id: 't5' }, { deps: deps(log, { serpThrows: new NeedHuman('captcha') }) });
  assert.equal(r.status, 'needs-human');
  assert.ok(!log.includes('draft'));
  assert.ok(log.some((x) => /нужен человек/.test(x)));
});

test('a second run while the lock is held exits as busy', async () => {
  const lock = path.join(process.env.CF_STATE, 'locks', 'fake.lock');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, String(process.pid));
  const log = [];
  const r = await runArticle(fakeApp(log), { ...TOPIC, id: 't6' }, { deps: deps(log) });
  assert.equal(r.status, 'busy');
  fs.unlinkSync(lock);
});

test('review I-5: a broken page.json from the editor is a block, not a crash', async () => {
  const log = [];
  const d = deps(log);
  const orig = d.runRole;
  d.runRole = async (o) => {
    const r = await orig(o);
    if (o.role === 'writer') fs.writeFileSync(path.join(o.workDir, 'page.json'), '{"title": "обрезан');
    return r;
  };
  const r = await runArticle(fakeApp(log), { ...TOPIC, id: 't7' }, { deps: d });
  assert.equal(r.status, 'draft', 'editor rewrote a valid page in round 1');
  assert.equal(r.rounds, 1);
});

test('competitor analysis: top pages are analysed into competitors.json before research', async () => {
  const log = [];
  const d = deps(log);
  d.serpTop = async (q, engine) => (engine === 'yandex' ? { results: [{ url: 'https://lemanapro.ru/x', title: 'x' }], questions: [] } : { results: [], questions: ['Можно ли резать на столешнице?'] });
  d.fetchText = async () => fs.readFileSync(path.join(__dirname, 'fixtures', 'competitor.html'), 'utf8');
  let sawCompetitors = false;
  const orig = d.runRole;
  d.runRole = async (o) => {
    if (o.role === 'researcher') sawCompetitors = fs.existsSync(path.join(o.workDir, 'competitors.json')) && fs.existsSync(path.join(o.workDir, 'competitors.md'));
    return orig(o);
  };
  const r = await runArticle(fakeApp(log), { ...TOPIC, id: 't8' }, { deps: d });
  assert.equal(r.status, 'draft');
  assert.ok(sawCompetitors);
  const comp = JSON.parse(fs.readFileSync(path.join(r.dir, 'competitors.json'), 'utf8'));
  assert.equal(comp.pages[0].site, 'lemanapro.ru');
});

test('captcha on Yandex → competitors from DuckDuckGo; captcha on Google → article goes on without it', async () => {
  const { gatherSerp } = require('../core/pipeline');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-fb-'));
  const d = {
    serpTop: async (q, engine) => {
      throw new NeedHuman('captcha');
    },
    ddgTop: async (q, kl) => ({ results: [{ url: 'https://example.ru/a', title: 'A' }], questions: [], kl }),
    fetchText: async () => '<main><h1>A</h1><p>' + 'слово '.repeat(200) + '</p></main>',
  };
  const s = await gatherSerp('статус рейса', dir, d, { locale: 'ru' });
  assert.equal(s.yandex.source, 'ddg');
  assert.equal(s.yandex.results[0].url, 'https://example.ru/a');
  assert.deepEqual(s.google.results, []);
  assert.match(fs.readFileSync(path.join(dir, 'competitors.md'), 'utf8'), /DuckDuckGo/);
});

test('non-Russian articles take competitors from DuckDuckGo of their market and Google in their language', async () => {
  const { gatherSerp } = require('../core/pipeline');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-loc-'));
  const calls = [];
  const d = {
    serpTop: async (q, engine, opts = {}) => (calls.push([engine, opts.locale]), { results: [], questions: ['Wann gibt es Entschädigung?'] }),
    ddgTop: async (q, kl) => (calls.push(['ddg', kl]), { results: [{ url: 'https://example.de/a', title: 'A' }], questions: [] }),
    fetchText: async () => '<main><h1>A</h1><p>' + 'wort '.repeat(200) + '</p></main>',
  };
  const s = await gatherSerp('flugverspätung entschädigung', dir, d, { locale: 'de' });
  assert.deepEqual(calls, [['ddg', 'de-de'], ['google', 'de']]);
  assert.equal(s.yandex.results[0].url, 'https://example.de/a');
  assert.deepEqual(s.google.questions, ['Wann gibt es Entschädigung?']);
});
