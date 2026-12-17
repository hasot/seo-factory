'use strict';
// Реестр фактов исследователя: утверждение → источник → дословная цитата.
// Код сам скачивает источник и проверяет, что цитата там есть.
const { extractNumbers } = require('./text');

const norm = (s) => String(s ?? '')
  .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;|&#160;/g, ' ')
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

// Запись подтверждена: источник открылся, цитата на странице, число есть в цитате.
function confirmed(entry, sources) {
  const src = sources && sources.get(entry.url);
  if (!src || !src.ok) return 'unreachable';
  if (!src.text.includes(norm(entry.quote))) return 'no-quote';
  if (entry.value != null && !extractNumbers(entry.quote).some((n) => n.value === entry.value)) return 'no-number';
  return 'ok';
}

module.exports = { verifyLedger, confirmed, norm, defaultFetchText };
