'use strict';
// Реестр фактов исследователя: утверждение → источник → дословная цитата.
// Код сам скачивает источник и проверяет, что цитата там есть.
const { extractNumbers } = require('./text');

const ENT = { nbsp: ' ', laquo: '«', raquo: '»', mdash: '—', ndash: '–', quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bdquo: '„', hellip: '…', thinsp: ' ', ensp: ' ', emsp: ' ' };
const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const norm = (s) => decode(String(s ?? '')
  .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' '))
  .replace(/[‐‑‒–—―−]/g, '-')
  .replace(/[«»“”„"]/g, '"')
  .replace(/[‘’']/g, "'")
  .toLowerCase()
  .replace(/ё/g, 'е')
  .replace(/[\s  ]+/g, ' ')
  .trim();

async function defaultFetchText(url) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15', 'accept-language': 'ru,en;q=0.8' },
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function verifyLedger(ledger, fetchText = defaultFetchText) {
  const out = new Map();
  for (const url of [...new Set((ledger || []).map((e) => e.url).filter(Boolean))]) {
    try {
      out.set(url, { ok: true, text: norm(await fetchText(url)) });
    } catch (e) {
      out.set(url, { ok: false, error: e.message });
    }
  }
  return out;
}

const squash = (s) => s.replace(/\s+/g, '');
const { words } = require('./text');

// Запись подтверждена: цитата не короче 5 слов, источник открылся, цитата на странице
// (без учёта пробелов, тегов, сущностей), в цитате то же число с той же единицей.
function confirmed(entry, sources, locale = 'ru') {
  if (words(entry.quote || '').length < 5) return 'short';
  const src = sources && sources.get(entry.url);
  if (!src || !src.ok) return 'unreachable';
  if (!squash(src.text).includes(squash(norm(entry.quote)))) return 'no-quote';
  if (entry.value != null && !extractNumbers(entry.quote, { locale }).some((n) => n.value === entry.value && n.unit === (entry.unit ?? null))) return 'no-number';
  return 'ok';
}

module.exports = { verifyLedger, confirmed, norm, defaultFetchText };
