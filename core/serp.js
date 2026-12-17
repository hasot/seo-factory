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

const URLS = {
  yandex: (q) => `https://yandex.ru/search/?lr=225&text=${encodeURIComponent(q)}`,
  google: (q) => `https://www.google.ru/search?hl=ru&gl=ru&num=10&q=${encodeURIComponent(q)}`,
};

async function topOn(page, query, engine) {
  await page.goto(URLS[engine](query), { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(3000);
  await guard(page);
  return evalDoc(page, engine === 'yandex' ? parseYandexSerp : parseGoogleSerp);
}

// { query, engine, results, questions }. Кэш 7 дней; заблокированная страница не кэшируется.
async function top(query, engine, { page } = {}) {
  const key = `${engine}|${query}`;
  const hit = cache.get('serp', key, 7);
  if (hit) return hit;
  const run = async (p) => ({ query, engine, ...(await topOn(p, query, engine)), fetchedAt: new Date().toISOString() });
  const res = page ? await run(page) : await withBrowser(async (p) => {
    await pause(1000, 3000);
    return run(p);
  });
  return cache.put('serp', key, res);
}

module.exports = { parseYandexSerp, parseGoogleSerp, top };
