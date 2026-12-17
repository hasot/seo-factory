'use strict';
// Импорт реальных запросов сайта из выгрузок:
//  - Яндекс.Вебмастер «Запросы» (.csv/.csv.gz, по файлу на метрику: показы, клики, позиция; столбцы — дни);
//  - Search Console «Эффективность» (.zip с Запросы.csv / Queries.csv).
// Хранится в ~/.content-factory/<app>/search-queries/*.json, читается сбором тем.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const state = require('../state');

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x !== ''));
}

const readText = (f) => (f.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(f)) : fs.readFileSync(f)).toString('utf8');
const num = (v) => (v === '' || v == null ? null : Number(String(v).replace('%', '').replace(',', '.')));

// Набор файлов Вебмастера: какая метрика в каком файле — по значениям (позиция дробная, показов больше, чем кликов).
function parseWebmaster(files) {
  const sets = files.map((f) => {
    const rows = parseCsv(readText(f));
    const byQuery = new Map(rows.slice(1).map((r) => [r[0], r.slice(1).map(num).filter((v) => v != null)]));
    const values = [...byQuery.values()].flat();
    return { byQuery, sum: values.reduce((a, b) => a + b, 0), decimals: values.some((v) => v % 1 !== 0) };
  });
  const pos = sets.find((s) => s.decimals);
  const rest = sets.filter((s) => s !== pos).sort((a, b) => b.sum - a.sum);
  const [shows, clicks] = rest;
  const queries = new Set(sets.flatMap((s) => [...s.byQuery.keys()]));
  return [...queries].map((query) => {
    const p = pos ? pos.byQuery.get(query) || [] : [];
    const total = (set) => (set ? (set.byQuery.get(query) || []).reduce((a, b) => a + b, 0) : 0);
    return { query, engine: 'yandex', impressions: total(shows), clicks: total(clicks), position: p.length ? Math.round((p.reduce((a, b) => a + b, 0) / p.length) * 10) / 10 : null };
  });
}

// Zip Search Console: имена файлов в архиве бывают в кривой кодировке, поэтому ищем по заголовку.
function parseGscZip(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-gsc-'));
  execFileSync('ditto', ['-x', '-k', file, dir]);
  for (const name of fs.readdirSync(dir)) {
    const rows = parseCsv(fs.readFileSync(path.join(dir, name), 'utf8'));
    if (!rows.length || !/^(Популярные запросы|Top queries)$/.test(rows[0][0])) continue;
    fs.rmSync(dir, { recursive: true, force: true });
    return rows.slice(1).map((r) => ({ query: r[0], engine: 'google', clicks: num(r[1]), impressions: num(r[2]), position: num(r[4]) }));
  }
  fs.rmSync(dir, { recursive: true, force: true });
  throw new Error(`${file}: нет таблицы запросов`);
}

function importFiles(app, files) {
  const ywm = files.filter((f) => /\.csv(\.gz)?$/.test(f) && /^"?Query"?,/.test(readText(f).replace(/^﻿/, '')));
  const zips = files.filter((f) => f.endsWith('.zip'));
  const other = files.filter((f) => !ywm.includes(f) && !zips.includes(f));
  if (other.length) throw new Error(`не знаю формат: ${other.join(', ')}`);
  const dir = state.dir(app, 'search-queries');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let n = 0;
  if (ywm.length) {
    const rows = parseWebmaster(ywm);
    fs.writeFileSync(path.join(dir, `yandex-${stamp}.json`), JSON.stringify(rows, null, 1));
    n += rows.length;
  }
  zips.forEach((z, i) => {
    const rows = parseGscZip(z);
    fs.writeFileSync(path.join(dir, `google-${stamp}-${i}.json`), JSON.stringify(rows, null, 1));
    n += rows.length;
  });
  return n;
}

// Все импортированные запросы; при повторах (запрос+поисковик) — из самой свежей выгрузки.
function load(app) {
  const dir = state.dir(app, 'search-queries');
  const out = new Map();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    for (const r of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))) out.set(`${r.engine}|${r.query}`, r);
  }
  return [...out.values()];
}

module.exports = { parseCsv, parseWebmaster, parseGscZip, importFiles, load };
