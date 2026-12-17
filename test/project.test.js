'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-proj-'));
const project = require('../core/project');

const SITEMAP = `<urlset>${['/', '/skolko-stoit-bloger', '/blogers/it', '/blogers/sport', '/blog/top-blogerov-it', '/blogger/abc123', '/privacy'].map((u) => `<url><loc>https://ex.ru${u}</loc></url>`).join('')}</urlset>`;
const PAGE = (t) => `<html><head><title>${t}</title><meta name="description" content="Описание ${t}"></head><body><main><h1>${t}</h1><h2>Раздел</h2><p>${'слово '.repeat(60)}</p></main></body></html>`;

function fakeApp(overrides = {}) {
  return {
    name: 'projfake',
    site: 'https://ex.ru',
    project: { sitemap: 'https://ex.ru/sitemap.xml', skip: [/^\/blogger\//, /^\/(privacy|terms)$/], groups: [{ prefix: '/blogers/', label: 'Каталог блогеров по нишам' }, { prefix: '/blog/', label: 'Статьи блога' }], maxAgeDays: 14 },
    agentsDir: null,
    ...overrides,
  };
}

function deps(calls) {
  return {
    fetchText: async (url) => {
      calls.push(url);
      return url.endsWith('sitemap.xml') ? SITEMAP : PAGE(url.replace('https://ex.ru', '') || '/');
    },
    runAnalyst: async ({ workDir }) => {
      calls.push('analyst');
      const pages = JSON.parse(fs.readFileSync(path.join(workDir, 'pages.json'), 'utf8'));
      fs.writeFileSync(path.join(workDir, 'project-map.json'), JSON.stringify({ pages: pages.landing.map((p) => ({ url: p.path, purpose: p.title, linkWhen: 'всегда' })), rules: [{ when: 'цена рекламы', link: '/skolko-stoit-bloger', pattern: 'цен[аы] реклам', required: true }] }));
      fs.writeFileSync(path.join(workDir, 'project-map.md'), '# Карта проекта\n/skolko-stoit-bloger — оценка цены');
      return { ok: true, reason: null };
    },
  };
}

test('analyze crawls landing pages, groups catalogs and blog, skips profiles and legal pages', async () => {
  const calls = [];
  const map = await project.analyze(fakeApp(), { deps: deps(calls) });
  const dir = project.dir('projfake');
  const pages = JSON.parse(fs.readFileSync(path.join(dir, 'pages.json'), 'utf8'));
  assert.deepEqual(pages.landing.map((p) => p.path).sort(), ['/', '/skolko-stoit-bloger']);
  assert.equal(pages.groups[0].label, 'Каталог блогеров по нишам');
  assert.deepEqual(pages.groups[0].paths.sort(), ['/blogers/it', '/blogers/sport']);
  assert.ok(!calls.some((c) => c.includes('/blogger/abc123')), 'profiles are not fetched');
  assert.ok(!calls.some((c) => c.includes('/blogers/it')), 'catalog pages are listed, not fetched');
  assert.equal(pages.landing.find((p) => p.path === '/skolko-stoit-bloger').h1, '/skolko-stoit-bloger');
  assert.ok(map.allPaths.includes('/blog/top-blogerov-it'));
  assert.equal(map.rules[0].link, '/skolko-stoit-bloger');
});

test('ensure reuses a fresh map and copies it into the work folder', async () => {
  const calls = [];
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-w-'));
  const map = await project.ensure(fakeApp(), work, { deps: deps(calls) });
  assert.equal(calls.length, 0, 'fresh map from the first test is reused');
  assert.ok(fs.existsSync(path.join(work, 'project-map.md')));
  assert.ok(map.allPaths.includes('/skolko-stoit-bloger'));
});

test('ensure re-analyses when the map is stale', async () => {
  const f = path.join(project.dir('projfake'), 'project-map.json');
  const old = new Date(Date.now() - 20 * 864e5);
  fs.utimesSync(f, old, old);
  const calls = [];
  await project.ensure(fakeApp(), fs.mkdtempSync(path.join(os.tmpdir(), 'cf-w-')), { deps: deps(calls) });
  assert.ok(calls.includes('analyst'));
});

test('project-rules check warns when a required rule from the map is not linked', () => {
  const { fromBlocks } = require('../core/article');
  const check = project.rulesCheck;
  const a = fromBlocks({ title: 't', lead: '', blocks: [{ t: 'p', text: 'Цена рекламы зависит от просмотров.' }] });
  const ctx = { project: { rules: [{ when: 'цена рекламы', link: '/skolko-stoit-bloger', pattern: 'цен[аы] реклам', required: true }] } };
  assert.equal(check.run(a, ctx)[0].severity, 'warn');
  const ok = fromBlocks({ title: 't', lead: '', blocks: [{ t: 'p', text: 'Цена рекламы — [оценка](/skolko-stoit-bloger).' }] });
  assert.deepEqual(check.run(ok, ctx), []);
});
