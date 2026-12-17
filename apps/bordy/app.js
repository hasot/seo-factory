'use strict';
// Завод Bordy (bordy.space — iPhone-трекер рейсов и журнал перелётов). Срез 1 — русский рынок:
// темы из Вордстата и выдачи Яндекса, страницы только с локалью ru. Мир (en/es/de/fr) — следующий срез.
const fs = require('fs');
const os = require('os');
const path = require('path');
const state = require('../../core/state');
const { fromBlocks } = require('../../core/article');
const { extractNumbers } = require('../../core/text');
const { keyStems, coverage } = require('../../core/checks/util');
const repo = require('./repo');

const SITE = 'https://bordy.space';
const APP_STORE = 'https://apps.apple.com/ru/app/flight-log-tracker-bordy/id6759792585';
const readJson = (dir, n, fb = null) => (fs.existsSync(path.join(dir, n)) ? JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')) : fb);
const ru = (page) => (page && page.locales && page.locales.ru) || {};

// Факты: числа из llms.txt; запреты — то, чего в приложении нет (раздел «Not in the app»), по-русски.
function factsFrom(llms) {
  const numbers = extractNumbers(llms).filter((n) => n.unit).map((n) => ({ value: n.value, unit: n.unit, about: 'llms.txt' }));
  // «5 new flights a month» — английское «month» парсер не видит, добавляем явно.
  numbers.push({ value: 5, unit: null, about: 'бесплатно: 5 новых рейсов в месяц' });
  const forbidden = [
    /(пуш|уведомлени)[а-яё]*\s+(о|об|про)\s+(начал[а-яё]*\s+)?(посадк|приземлени)/i,
    /(android|андроид)/i,
    /синхрониз[а-яё]*\s+с\s+календар/i,
    /каждые\s+(две|2|пять|5|десять|10)\s+минут/i,
    /прогноз[а-яё]*\s+задерж/i,
    /apple\s*watch/i,
    /номер[а-яё]*\s+(вашего\s+)?мест[а-яё]*\s+в\s+bordy/i,
    /(текущ|живую|в реальном времени)[а-яё]*\s+высот/i,
    /(бесплатн[а-яё]*)\s+(без\s+ограничений|безлимит)/i,
    /bordy\s+(заменяет|вместо)\s+посадочн/i,
  ];
  return { numbers, forbidden };
}

function toArticle(workDir) {
  const page = readJson(workDir, 'page.json', {});
  const l = ru(page);
  return fromBlocks({ title: l.title || '', seoTitle: l.title || '', seoDescription: l.description || '', h1: String(l.h1 || l.title || '').replace(/<br>/g, ' '), lead: l.lede || '', blocks: l.blocks || [], faq: l.faq || [] });
}

// Файл content/<kind>/<id>.json для репозитория сайта, только локаль ru.
function contentFile(page, topic, today) {
  const id = topic.slugId || topic.id;
  // Картинки статьи всегда лежат в /assets/articles/<id>/ — писатель даёт только имя файла.
  const fix = (src) => (src ? `/assets/articles/${id}/${path.basename(src)}` : src);
  const l = { ...ru(page) };
  l.blocks = (l.blocks || []).map((b) => (b.t === 'img' ? { ...b, src: fix(b.src) } : b));
  return {
    id,
    kind: topic.kind || page.kind || 'guide',
    hub: topic.hub || page.hub || 'guides',
    published: today,
    updated: today,
    related: page.related || [],
    cover: { src: fix((page.cover && page.cover.src) || 'cover.webp') },
    locales: { ru: l },
  };
}

function existingPages(repoDir) {
  const out = [];
  for (const kind of fs.readdirSync(path.join(repoDir, 'content'))) {
    for (const f of fs.readdirSync(path.join(repoDir, 'content', kind)).filter((x) => x.endsWith('.json'))) {
      const p = JSON.parse(fs.readFileSync(path.join(repoDir, 'content', kind, f), 'utf8'));
      const l = ru(p);
      out.push({ id: p.id, kind, hub: p.hub, slug: l.slug || p.id, title: l.title || '', seoTitle: l.title || '', url: l.slug ? `/ru/${l.slug}/` : null });
    }
  }
  return out;
}

async function prepare(topic, workDir) {
  const dir = await repo.sync();
  fs.copyFileSync(path.join(__dirname, 'services.md'), path.join(workDir, 'services.md'));
  const llms = fs.readFileSync(path.join(dir, 'llms.txt'), 'utf8');
  fs.writeFileSync(path.join(workDir, 'llms.txt'), llms);
  const existing = existingPages(dir);
  fs.writeFileSync(path.join(workDir, 'existing.json'), JSON.stringify(existing, null, 2));
  const id = topic.slugId || topic.id;
  return {
    existing,
    existingUrls: new Set(existing.map((p) => p.url).filter(Boolean).flatMap((u) => [u, u.replace(/\/$/, '')])),
    allowedPaths: [/^\/ru\/(instrukcii|sravnenie|aeroporty)\/?$/, /^\/ru\/?$/],
    facts: factsFrom(llms),
    slug: id,
    today: state.today(),
    flat: false,
    limits: { seoTitle: 75, descMin: 100, descMax: 180, minWords: 450 },
    vars: { ID: id, HUB: topic.hub || 'guides', APP_STORE, REPO: dir },
  };
}

// Проверка сайта: кладём файл в копию репозитория, гоняем его validate.js, убираем.
async function validate(workDir) {
  const page = readJson(workDir, 'page.json', null);
  const topic = readJson(workDir, 'topic.json', null) || { id: page && page.id };
  if (!page || !topic.id) return { ok: false, errors: ['нет page.json или темы'] };
  return repo.validate(contentFile(page, topic, state.today()), topic, path.join(workDir, 'img'));
}

async function saveDraft(workDir, report, topic, { needsHuman = false } = {}) {
  const id = path.basename(workDir);
  const dir = path.join(state.dir('drafts', 'bordy'), id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(workDir, dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'topic.json'), JSON.stringify(topic, null, 2));
  fs.writeFileSync(path.join(dir, 'site.json'), JSON.stringify({ needsHuman }, null, 2));
  return id;
}

// Публикация: коммит content + картинки, выкатка на сервер, проверка 200, IndexNow.
async function publish(draftDir) {
  const page = readJson(draftDir, 'page.json');
  const topic = readJson(draftDir, 'topic.json');
  return repo.publish(contentFile(page, topic, state.today()), topic, path.join(draftDir, 'img'));
}

async function existing() {
  return existingPages(await repo.sync());
}

// Темы: вопросы пассажиров про перелёты, без продажи билетов и вакансий.
const RELEVANT = /рейс|перел[её]т|самол[её]т|аэропорт|гейт|выход на посадк|посадк|багаж|задержк|отмен|компенсац|регистрац|пересадк|стыковк|налет|миль|авиа|бортов|турбулент|табло|вылет|прил[её]т|пассажир|ручн[аоу]я? клад/;
const NOISE = /билет[а-яё]*\s+(дешев|купить|цен)|купить\s+билет|ваканси|работа\s|игр[аы]\s|симулятор/;
const relevant = (q) => RELEVANT.test(q) && !NOISE.test(q);

function cluster(rows) {
  const out = [];
  for (const r of [...rows].sort((a, b) => (b.score || 0) - (a.score || 0))) {
    const c = out.find((x) => coverage(r.phrase, x.main) >= 0.75 || coverage(x.main, r.phrase) >= 0.75);
    if (c) {
      c.queries.push(r.phrase);
      c.score += r.score || 0;
    } else out.push({ main: r.phrase, queries: [r.phrase], score: r.score || 0, intent: 'traveler' });
  }
  return out.filter((c) => keyStems(c.main).length >= 2);
}

const keywords = {
  relevant,
  async expand(seed) {
    const found = await require('../bloggerbase/keywords').expand(typeof seed === 'string' ? seed : seed.phrase, { quick: true });
    return [...found].filter(([phrase]) => relevant(phrase)).map(([phrase, v]) => ({ phrase, score: v.score, engines: [...v.engines] }));
  },
  cluster,
  tag: (r) => r,
};

const TOOLS_DISALLOW = () => [
  `Read(/${os.homedir()}/.bloggerbase-autopublish/**)`,
  `Read(/${os.homedir()}/.bordy-autopublish/**)`,
  `Read(/${os.homedir()}/.content-factory/chrome-profile/**)`,
  'Bash(curl -X:*)', 'Bash(curl --request:*)', 'Bash(curl -d:*)', 'Bash(curl -F:*)', 'Bash(git:*)', 'Bash(ssh:*)', 'Bash(scp:*)',
];

module.exports = {
  name: 'bordy',
  site: SITE,
  locales: ['ru'],
  limits: { seoTitle: 75, descMin: 100, descMax: 180, minWords: 450 },
  mode: 'draft',
  // Одна статья в день; автопилот — как у BloggerBase, неделю.
  schedule: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
  perDay: 1,
  autopilot: { until: '2026-12-24' },
  gscSite: 'sc-domain:bordy.space',
  seeds: () => require('./seeds.json').seeds,
  agentsDir: path.join(__dirname, 'agents'),
  pipeline: {
    pre: ['serp-analyst', 'competition-analyst', 'gap-analyst', 'info-gain', 'researcher', 'architect'],
    writer: 'writer',
    judge: 'headline-judge',
    visual: 'visual',
    panel: ['domain-expert', 'semantic-seo', 'conversion', 'reader', 'auditor', 'critic'],
    editor: 'editor',
    thresholds: { auditor: 8, reader: 8 },
    concurrency: 3,
    maxRounds: 8,
    escalateAfter: 3,
    maxSessions: 80,
  },
  project: {
    sitemap: `${SITE}/sitemap.xml`,
    llms: true,
    skip: [/^\/(en|es|de|fr)\//, /^\/(privacy|terms|support)(\.html)?$/, /^\/[a-z0-9-]+\/$/],
    groups: [{ prefix: '/ru/', label: 'Русские страницы Bordy: гайды, сравнения, аэропорты' }],
    maxAgeDays: 14,
  },
  projectFiles: { 'services.md': path.join(__dirname, 'services.md') },
  social: { postsDir: path.join(os.homedir(), 'Library', 'Mobile Documents', 'iCloud~md~obsidian', 'Documents', 'posts'), langs: ['ru'] },
  allowedTools: () => [],
  disallowedTools: TOOLS_DISALLOW,
  factsFrom,
  prepare,
  toArticle,
  contentFile,
  checks: require('./checks'),
  validate,
  saveDraft,
  publish,
  existing,
  keywords,
  APP_STORE,
};
