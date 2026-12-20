'use strict';
// Анализ проекта: при первом запуске (и когда карта устарела) завод обходит сайт приложения
// и понимает, какая страница какую задачу закрывает и с чем связывать каждую тему.
// Код: карта сайта → посадочные страницы (заголовки, описание, H2) + группы (каталоги, блог).
// Агент project-analyst: интенты страниц и правила ссылок → project-map.json / project-map.md.
const fs = require('fs');
const path = require('path');
const state = require('./state');
const { analyze: analyzePage } = require('./competitors');

const dir = (app) => state.dir(app, 'project');

function pathsFromSitemap(xml, site) {
  return [...String(xml).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim().replace(site.replace(/\/$/, ''), '') || '/');
}

async function crawl(app, d) {
  const cfg = app.project;
  const xml = await d.fetchText(cfg.sitemap);
  let paths = [...new Set(pathsFromSitemap(xml, app.site))];
  // Вложенные карты сайта (sitemap index).
  const nested = paths.filter((p) => /\.xml$/.test(p));
  for (const n of nested) paths.push(...pathsFromSitemap(await d.fetchText(`${app.site}${n}`), app.site));
  paths = [...new Set(paths.filter((p) => !/\.xml$/.test(p) && !(cfg.skip || []).some((re) => re.test(p))))];
  const groups = (cfg.groups || []).map((g) => ({ ...g, paths: paths.filter((p) => p.startsWith(g.prefix)) }));
  const grouped = new Set(groups.flatMap((g) => g.paths));
  const landing = [];
  for (const p of paths.filter((x) => !grouped.has(x))) {
    try {
      const c = analyzePage(await d.fetchText(`${app.site}${p}`), `${app.site}${p}`);
      landing.push({ path: p, title: c.title, h1: c.h1, headings: c.headings.slice(0, 15).map((h) => h.text), words: c.words, description: (c.text || '').slice(0, 300) });
    } catch (e) {
      landing.push({ path: p, error: e.message });
    }
  }
  return { site: app.site, crawledAt: new Date().toISOString(), landing, groups: groups.map(({ prefix, label, paths: ps }) => ({ prefix, label, paths: ps })), allPaths: paths };
}

async function defaultAnalyst(app, workDir) {
  const { loadAgents, runAgents } = require('./agents');
  const agent = loadAgents(app.agentsDir).find((a) => a.id === 'project-analyst');
  if (!agent) return { ok: false, reason: 'нет агента project-analyst' };
  const { runRole } = require('./roles');
  const [r] = await runAgents([agent], { workDir, vars: { TODAY: state.today(), WORK: workDir, SITE: app.site }, runRole, concurrency: 1, disallowedTools: app.disallowedTools ? app.disallowedTools() : [] });
  return r;
}

function readMap(app) {
  const f = path.join(dir(app.name), 'project-map.json');
  if (!fs.existsSync(f)) return null;
  const map = JSON.parse(fs.readFileSync(f, 'utf8'));
  const pages = JSON.parse(fs.readFileSync(path.join(dir(app.name), 'pages.json'), 'utf8'));
  return { ...map, customerEvidence: require('./customer-strategy').evidence(app).records, allPaths: pages.allPaths, ageDays: (Date.now() - fs.statSync(f).mtimeMs) / 864e5 };
}

async function analyze(app, { deps = {} } = {}) {
  const d = { fetchText: require('./ledger').defaultFetchText, runAnalyst: ({ workDir }) => defaultAnalyst(app, workDir), ...deps };
  const workDir = dir(app.name);
  const pages = await crawl(app, d);
  fs.writeFileSync(path.join(workDir, 'pages.json'), JSON.stringify(pages, null, 2));
  if (app.project.llms) {
    try {
      fs.writeFileSync(path.join(workDir, 'llms.txt'), await d.fetchText(`${app.site}/llms.txt`));
    } catch {
      /* без llms.txt аналитик обойдётся страницами */
    }
  }
  for (const f of ['llms.txt', 'services.md']) {
    const src = app.projectFiles && app.projectFiles[f];
    if (src && fs.existsSync(src)) fs.copyFileSync(src, path.join(workDir, f));
  }
  fs.writeFileSync(path.join(workDir, 'audience-locales.json'), JSON.stringify(app.locales || ['ru']));
  const customers = require('./customer-strategy').evidence(app);
  fs.writeFileSync(path.join(workDir, 'customer-evidence.json'), JSON.stringify(customers, null, 2));
  const r = await d.runAnalyst({ workDir, app });
  if (!r.ok) throw new Error(`анализ проекта не удался: ${r.reason}`);
  const map = readMap(app);
  if (!map) throw new Error('аналитик не создал project-map.json');
  const problems = require('./customer-strategy').mapProblems(map, customers.records);
  if (app.project.customerStrategy && !map.customerStrategy) problems.push('аналитик не создал customerStrategy');
  if (app.project.customerStrategy) {
    for (const locale of app.locales || ['ru']) {
      try { require('./topic-planning').audienceSeeds(map, locale); } catch (e) { problems.push(e.message); }
    }
  }
  if (problems.length) {
    fs.renameSync(path.join(workDir, 'project-map.json'), path.join(workDir, 'project-map.invalid.json'));
    throw new Error(`анализ клиентов: ${problems.join('; ')}`);
  }
  return map;
}

// Карта проекта для статьи: свежая — из кэша, устаревшая или нет — анализ заново. Копия в папку статьи.
async function ensure(app, workDir, { deps = {}, force = false } = {}) {
  if (!app.project) return null;
  let map = readMap(app);
  const evidenceFile = path.join(dir(app.name), 'customer-evidence.json');
  const currentEvidence = require('./customer-strategy').evidence(app);
  const evidenceChanged = !fs.existsSync(evidenceFile) || JSON.stringify(JSON.parse(fs.readFileSync(evidenceFile, 'utf8'))) !== JSON.stringify(currentEvidence);
  const missingSeeds = app.project.customerStrategy && (app.locales || ['ru']).some(locale => {
    try { require('./topic-planning').audienceSeeds(map, locale); return false; } catch { return true; }
  });
  if (force || missingSeeds || !map || (app.project.customerStrategy && (!map.customerStrategy || evidenceChanged)) || require('./customer-strategy').mapProblems(map, map.customerEvidence).length || map.ageDays > (app.project.maxAgeDays || 14)) map = await analyze(app, { deps });
  for (const f of ['project-map.md', 'project-map.json']) {
    const src = path.join(dir(app.name), f);
    if (fs.existsSync(src)) {
      if (f === 'project-map.json') fs.writeFileSync(path.join(workDir, f), JSON.stringify(map, null, 2));
      else fs.copyFileSync(src, path.join(workDir, f));
    }
  }
  return map;
}

// Правила ссылок из карты проекта: где говорится о X — должна быть ссылка на Y. Агентские правила — замечание, не блок.
const rulesCheck = {
  id: 'project-rules',
  group: 'links',
  run(a, ctx) {
    const rules = (ctx.project && ctx.project.rules) || [];
    const hrefs = new Set(a.links.map((l) => l.href.replace(/\/$/, '')));
    return rules
      .filter((r) => r.required && r.pattern && r.link)
      .filter((r) => {
        try {
          return new RegExp(r.pattern, 'i').test(a.fullText);
        } catch {
          return false;
        }
      })
      .filter((r) => !hrefs.has(r.link.replace(/\/$/, '')))
      .map((r) => ({ severity: 'warn', where: 'ссылки', message: `по карте проекта: где «${r.when}» — нужна ссылка на ${r.link}` }));
  },
};

module.exports = { analyze, ensure, crawl, readMap, dir: (name) => dir(name), rulesCheck, pathsFromSitemap };
