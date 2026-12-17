'use strict';
// Выдача Яндекса и Google через Chrome завода. Яндекс отдаёт настоящие адреса,
// Google прячет их за /goto — от него берём заголовки, домены и «Похожие вопросы».
const { evalDoc, guard, withBrowser, pause } = require('./browser');
const cache = require('./cache');

function parseYandexSerp(document) {
  const results = [];
  for (const li of document.querySelectorAll('li.serp-item')) {
    const a = li.querySelector('a.OrganicTitle-Link');
    if (!a) continue;
    const href = a.getAttribute('href') || '';
    if (!/^https:\/\//.test(href) || /yabs\.yandex\.|\/an\/count|yandex\.ru\/clck/.test(href)) continue;
    if (li.querySelector('a[href*="yabs.yandex."], a[href*="/an/count"]')) continue;
    const t = li.querySelector('.OrganicTitleContentSpan') || a;
    const title = String(t.textContent || '').trim();
    if (title && !results.some((r) => r.url === href)) results.push({ url: href, title });
  }
  return { results: results.slice(0, 10), questions: [] };
}

function parseGoogleSerp(document) {
  const results = [];
  for (const h of document.querySelectorAll('h3')) {
    const a = h.closest('a');
    if (!a) continue;
    let box = a;
    for (let i = 0; i < 6 && box.parentElement; i += 1) box = box.parentElement;
    const cite = box.querySelector('cite');
    const site = cite ? String(cite.textContent).split(/\s|›/)[0] : '';
    const title = String(h.textContent || '').trim();
    if (title && /^https?:\/\//.test(site)) results.push({ site, title });
  }
  const questions = [...new Set([...document.querySelectorAll('[data-q]')].map((e) => e.getAttribute('data-q')).filter(Boolean))];
  return { results: results.slice(0, 10), questions };
}

// DuckDuckGo (HTML-версия): реальные адреса, без JS. Запасной источник, когда поисковик требует капчу,
// и основной для рынков вне России (Google прячет адреса за /goto).
function parseDdgSerp(document) {
  const results = [];
  for (const r of document.querySelectorAll('.result')) {
    if (r.classList.contains('result--ad')) continue;
    const a = r.querySelector('a.result__a');
    if (!a) continue;
    let href = a.getAttribute('href') || '';
    const m = href.match(/[?&]uddg=([^&]+)/);
    if (m) href = decodeURIComponent(m[1]);
    if (!/^https?:\/\//.test(href) || /duckduckgo\.com\/y\.js/.test(href)) continue;
    const title = String(a.textContent || '').trim();
    if (title && !results.some((x) => x.url === href)) results.push({ url: href, title });
  }
  return { results: results.slice(0, 10), questions: [] };
}

async function ddgTop(query, kl = 'ru-ru') {
  const key = `ddg|${kl}|${query}`;
  const hit = cache.get('serp', key, 7);
  if (hit) return hit;
  const r = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=${kl}`, {
    headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15', 'accept-language': 'ru,en;q=0.8' },
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`DuckDuckGo ${r.status}`);
  const { parseHTML } = require('linkedom');
  const res = { query, engine: 'ddg', kl, ...parseDdgSerp(parseHTML(await r.text()).document), fetchedAt: new Date().toISOString() };
  if (!res.results.length) throw new Error('DuckDuckGo: пустая выдача');
  return cache.put('serp', key, res);
}

// Yandex Search API (Yandex Cloud, тот же ключ, что у Вордстата): выдача без браузера и без капчи.
function parseYandexXml(xml) {
  const strip = (t) => String(t || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
  const results = [];
  for (const m of String(xml).matchAll(/<doc\b[^>]*>([\s\S]*?)<\/doc>/g)) {
    const url = (m[1].match(/<url>([^<]+)<\/url>/) || [])[1];
    const title = strip((m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
    if (url && !results.some((x) => x.url === url)) results.push({ url, title: title || url });
  }
  return { results: results.slice(0, 10), questions: [] };
}

async function yandexApi(query, creds, fetchFn = fetch, searchType = 'SEARCH_TYPE_RU') {
  const r = await fetchFn('https://searchapi.api.cloud.yandex.net/v2/web/search', {
    method: 'POST',
    headers: { Authorization: `Api-Key ${creds.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { searchType, queryText: query }, folderId: creds.folder, responseFormat: 'FORMAT_XML', groupSpec: { groupsOnPage: '10' } }),
    signal: AbortSignal.timeout(40000),
  });
  if (!r.ok) throw new Error(`Yandex Search API ${r.status}`);
  const j = await r.json();
  const res = parseYandexXml(Buffer.from(j.rawData || '', 'base64').toString('utf8'));
  if (!res.results.length) throw new Error('Yandex Search API: пустая выдача');
  return res;
}

const URLS = {
  yandex: (q) => `https://yandex.ru/search/?lr=225&text=${encodeURIComponent(q)}`,
  google: (q, locale = 'ru') => {
    const m = require('./keywords/suggest').market(locale);
    return `https://www.google.com/search?hl=${m.hl}&gl=${m.gl}&num=10&q=${encodeURIComponent(q)}`;
  },
};

async function topOn(page, query, engine, locale) {
  await page.goto(URLS[engine](query, locale), { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(3000);
  await guard(page);
  return evalDoc(page, engine === 'yandex' ? parseYandexSerp : parseGoogleSerp);
}

// { query, engine, results, questions, source }. Кэш 7 дней; заблокированная страница не кэшируется.
// Яндекс: сначала API (ключ Yandex Cloud), при ошибке — Chrome завода.
async function top(query, engine, { page, locale = 'ru', creds = require('./wordstat').apiCreds(), fetchFn = fetch } = {}) {
  const key = `${engine}|${locale}|${query}`;
  const hit = cache.get('serp', key, 7);
  if (hit) return hit;
  if (engine === 'yandex' && creds && locale === 'ru') {
    try {
      return cache.put('serp', key, { query, engine, ...(await yandexApi(query, creds, fetchFn)), source: 'api', fetchedAt: new Date().toISOString() });
    } catch (e) {
      console.error(`${e.message} — пробую браузер`);
    }
  }
  const run = async (p) => ({ query, engine, ...(await topOn(p, query, engine, locale)), fetchedAt: new Date().toISOString() });
  const res = page ? await run(page) : await withBrowser(async (p) => {
    await pause(1000, 3000);
    return run(p);
  });
  return cache.put('serp', key, res);
}

module.exports = { parseYandexSerp, parseGoogleSerp, parseDdgSerp, parseYandexXml, yandexApi, ddgTop, top };
