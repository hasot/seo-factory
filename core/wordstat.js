'use strict';
// Яндекс Wordstat: сначала API Yandex Cloud (YC_SEARCH_API_KEY + YC_FOLDER_ID в
// ~/.bloggerbase-autopublish/env), при ошибке API — Chrome завода (вход в Яндекс один раз руками).
// Без входа или при капче в браузере — NeedHuman.
const { evalDoc, guard, withBrowser, pause } = require('./browser');
const cache = require('./cache');
const fs = require('fs');
const os = require('os');
const path = require('path');

const API = 'https://searchapi.api.cloud.yandex.net/v2/wordstat/topRequests';

function apiCreds() {
  const env = { ...process.env };
  const f = path.join(os.homedir(), '.bloggerbase-autopublish', 'env');
  if (fs.existsSync(f)) {
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      const m = line.match(/^\s*(YC_SEARCH_API_KEY|YC_FOLDER_ID)=(.*)$/);
      if (m && !env[m[1]]) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  }
  return env.YC_SEARCH_API_KEY && env.YC_FOLDER_ID ? { key: env.YC_SEARCH_API_KEY, folder: env.YC_FOLDER_ID } : null;
}

async function viaApi(phrase, creds, fetchFn) {
  const r = await fetchFn(API, {
    method: 'POST',
    headers: { Authorization: `Api-Key ${creds.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ phrase, numPhrases: '50', devices: ['DEVICE_ALL'], folderId: creds.folder }),
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`Wordstat API ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const raw = await r.json();
  const rows = (list) => (list || []).map((x) => ({ phrase: x.phrase, count: Number(x.count) || 0 }));
  return { total: Number(raw.totalCount) || 0, top: rows(raw.results), similar: rows(raw.associations), source: 'api' };
}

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

// { phrase, total, top:[{phrase,count}], similar, source, fetchedAt }. Кэш 30 дней.
async function top(rawPhrase, { page, creds = apiCreds(), fetchFn = fetch } = {}) {
  const phrase = String(rawPhrase).toLowerCase().replace(/\s+/g, ' ').trim();
  const hit = cache.get('wordstat', phrase, 30);
  if (hit) return hit;
  if (creds) {
    try {
      return cache.put('wordstat', phrase, { phrase, ...(await viaApi(phrase, creds, fetchFn)), fetchedAt: new Date().toISOString() });
    } catch (e) {
      console.error(`${e.message} — пробую браузер`);
    }
  }
  const run = async (p) => ({ phrase, ...(await topOn(p, phrase)), source: 'browser', fetchedAt: new Date().toISOString() });
  const res = page ? await run(page) : await withBrowser(async (p) => {
    await pause(4000, 9000);
    return run(p);
  });
  return cache.put('wordstat', phrase, res);
}

// Динамика спроса по месяцам за год (API Yandex Cloud). Кэш 30 дней.
const DYN = 'https://searchapi.api.cloud.yandex.net/v2/wordstat/dynamics';

function trendOf(months) {
  if (!months || months.length < 6) return null;
  const avg = (xs) => Math.round(xs.reduce((a, m) => a + m.count, 0) / xs.length);
  const last = months.slice(-3);
  const prev = months.slice(-6, -3);
  const lastAvg = avg(last);
  const prevAvg = avg(prev);
  const peak = months.reduce((a, m) => (m.count > a.count ? m : a), months[0]);
  return { lastAvg, prevAvg, changePct: prevAvg ? Math.round(((lastAvg - prevAvg) / prevAvg) * 100) : null, peakMonth: peak.date.slice(0, 7) };
}

async function dynamics(rawPhrase, { creds = apiCreds(), fetchFn = fetch } = {}) {
  const phrase = String(rawPhrase).toLowerCase().replace(/\s+/g, ' ').trim();
  const hit = cache.get('wordstat-dyn', phrase, 30);
  if (hit) return hit;
  if (!creds) return null;
  const from = new Date();
  from.setUTCMonth(from.getUTCMonth() - 12, 1);
  const r = await fetchFn(DYN, {
    method: 'POST',
    headers: { Authorization: `Api-Key ${creds.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ phrase, period: 'PERIOD_MONTHLY', fromDate: `${from.toISOString().slice(0, 10)}T00:00:00Z`, devices: ['DEVICE_ALL'], folderId: creds.folder }),
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`Wordstat dynamics ${r.status}`);
  const raw = await r.json();
  const months = (raw.results || []).map((m) => ({ date: String(m.date).slice(0, 10), count: Number(m.count) || 0 }));
  return cache.put('wordstat-dyn', phrase, { phrase, months, trend: trendOf(months) });
}

module.exports = { top, parseTable, dynamics, trendOf, apiCreds };
