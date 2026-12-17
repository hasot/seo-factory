'use strict';
// Яндекс Wordstat через Chrome завода (вход в Яндекс — один раз руками в профиле завода).
// Без входа или при капче — NeedHuman. Интерфейс top() один и тот же, чтобы позже
// подставить API Yandex Cloud, ничего не меняя выше.
const { evalDoc, guard, withBrowser, pause } = require('./browser');
const cache = require('./cache');

// Табличный вид Wordstat: строки «фраза — число». Чистая функция над document.
function parseTable(document) {
  const rows = [];
  for (const tr of document.querySelectorAll('tr')) {
    const cells = [...tr.querySelectorAll('td, th')].map((c) => String(c.textContent || '').replace(/\s+/g, ' ').trim());
    if (cells.length < 2) continue;
    const num = cells.find((c, i) => i > 0 && /^\d[\d\s ]*$/.test(c));
    if (!num || !/[а-яёa-z]/i.test(cells[0])) continue;
    rows.push({ phrase: cells[0].toLowerCase(), count: Number(num.replace(/[\s ]/g, '')) });
  }
  return { total: rows.length ? rows[0].count : 0, top: rows, similar: [] };
}

async function topOn(page, phrase) {
  await page.goto(`https://wordstat.yandex.ru/?region=all&view=table&words=${encodeURIComponent(phrase)}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(4000);
  await guard(page);
  const r = await evalDoc(page, parseTable);
  if (!r.top.length) throw new Error('Wordstat: таблица пустая — поменялась вёрстка?');
  return r;
}

// { phrase, total, top:[{phrase,count}], similar, fetchedAt }. Кэш 30 дней.
async function top(phrase, { page } = {}) {
  const hit = cache.get('wordstat', phrase, 30);
  if (hit) return hit;
  const run = async (p) => ({ phrase, ...(await topOn(p, phrase)), fetchedAt: new Date().toISOString() });
  const res = page ? await run(page) : await withBrowser(async (p) => {
    await pause(4000, 9000);
    return run(p);
  });
  return cache.put('wordstat', phrase, res);
}

module.exports = { top, parseTable };
