'use strict';
// Индексация вышедших статей (методика seo-machine): «отправлено» — ещё не «в индексе». Google и Яндекс.
// URL Inspection Search Console проверяет каждую вышедшую страницу; гейт по формату: первая страница формата
// 28 дней не в индексе — следующие темы этого формата ждут (Google не индексирует такой тип страниц —
// плодить их дальше бессмысленно). Другие форматы идут как шли.
const fs = require('fs');
const path = require('path');
const state = require('./state');

const GATE_DAYS = 28;
const MIN_AGE_DAYS = 3;
const file = (app) => path.join(state.dir(app.name), 'pace.json');
const load = (app) => (fs.existsSync(file(app)) ? JSON.parse(fs.readFileSync(file(app), 'utf8')) : { published: [], queue: [], written: [] });
const days = (from, to) => Math.floor((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 864e5);

// Формат вышедшей статьи — из темы черновика (стратег ставит его по карте болей).
function formatOf(app, id) {
  const f = path.join(state.dir('drafts', app.name), id, 'topic.json');
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8')).format || null;
  } catch {
    return null;
  }
}

async function inspectUrl(site, url) {
  const tok = await require('./keywords/gsc').token();
  const r = await fetch('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', {
    method: 'POST',
    headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
    body: JSON.stringify({ inspectionUrl: url, siteUrl: site }),
    signal: AbortSignal.timeout(60000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`URL Inspection ${url}: HTTP ${r.status} ${(j.error && j.error.message) || ''}`);
  const s = (j.inspectionResult && j.inspectionResult.indexStatusResult) || {};
  return { verdict: s.verdict || null, coverage: s.coverageState || null, indexed: s.verdict === 'PASS' };
}

// Страницы сайта в поиске Яндекса (Вебмастер) — null, если токена нет: тогда Яндекс не проверяем.
async function yandexInSearch(app) {
  const crawl = require('./crawl');
  const c = crawl.config(app);
  return c.yandexToken && c.site ? crawl.yandexInSearch(c.yandexToken, c.site) : null;
}

// Проверить вышедшие страницы (старше 3 дней, ещё не в индексе), не больше limit за раз:
// Google — URL Inspection (inspection), Яндекс — «страницы в поиске» Вебмастера (yandex).
async function run(app, { today = state.today(), inspect = (url) => inspectUrl(app.gscSite, url), inSearch = () => yandexInSearch(app), limit = 20 } = {}) {
  const d = load(app);
  const due = d.published.filter((p) => p.url && days(p.date, today) >= MIN_AGE_DAYS && !(p.inspection && p.inspection.indexed)).slice(0, limit);
  const out = [];
  for (const p of due) {
    try {
      p.inspection = { at: today, ...(await inspect(p.url)) };
    } catch (e) {
      p.inspection = { at: today, error: e.message, indexed: false };
    }
    if (!p.format) p.format = formatOf(app, p.id);
    out.push(p);
  }
  const yaDue = d.published.filter((p) => p.url && !(p.yandex && p.yandex.indexed));
  if (yaDue.length) {
    let urls = null;
    let error = null;
    try {
      urls = await inSearch();
    } catch (e) {
      error = e.message;
    }
    const { norm } = require('./crawl');
    for (const p of yaDue) {
      if (urls) p.yandex = { at: today, indexed: urls.has(norm(p.url)) };
      else if (error) p.yandex = { at: today, indexed: false, error };
      if (p.yandex && !out.includes(p)) out.push(p);
    }
  }
  fs.writeFileSync(file(app), JSON.stringify(d, null, 2));
  return out;
}

// Формат на паузе: его первая вышедшая страница живёт ≥ 28 дней, и последняя проверка — не в индексе.
// Без проверки гейт не блокирует (нечем судить), как и в seo-machine.
function heldFormats(app, today = state.today()) {
  const first = new Map();
  for (const p of [...load(app).published].sort((a, b) => a.date.localeCompare(b.date))) {
    const fmt = p.format || formatOf(app, p.id);
    if (fmt && !first.has(fmt)) first.set(fmt, p);
  }
  const held = new Set();
  for (const [fmt, p] of first) {
    if (days(p.date, today) >= GATE_DAYS && p.inspection && !p.inspection.error && p.inspection.indexed === false && days(p.inspection.at, today) <= 7) held.add(fmt);
  }
  return held;
}

module.exports = { run, heldFormats, inspectUrl, GATE_DAYS };
