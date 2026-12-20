'use strict';
// Проверки версии статьи для внешней площадки. Решает код: длина, ссылка на оригинал, метки,
// не дубль ли оригинала (Яндекс не учитывает canonical на чужой домен — дубль отбирает трафик у сайта),
// и нет ли чисел, которых нет в статье.
const { words } = require('../text');

// Предел совпадения пятисловий с оригиналом: выжимка почти не цитирует, переработка — частично.
const MAX_OVERLAP = { summary: 0.35, adapted: 0.5, original: 0.2 };

function visible(text) {
  return String(text).replace(/^#\s+.*\n?/, '').trim();
}

function shingles(text, n = 5) {
  const w = words(text);
  const out = new Set();
  for (let i = 0; i + n <= w.length; i += 1) out.add(w.slice(i, i + n).join(' '));
  return out;
}

// Доля пятисловий версии, которые есть в оригинале.
function overlap(version, original) {
  const v = shingles(version);
  if (!v.size) return 0;
  const o = shingles(original);
  let same = 0;
  for (const s of v) if (o.has(s)) same += 1;
  return same / v.size;
}

// Числа версии (≥ 2 цифр или с %), которых нет в оригинале, — выдуманные. Ссылки не считаются.
function foreignNumbers(version, original) {
  const strip = (s) => String(s).replace(/https?:\/\/\S+/g, ' ');
  const norm = (s) => s.replace(/[\s ]/g, '').replace(',', '.');
  const nums = (s) => (strip(s).match(/\d[\d\s ]*(?:[.,]\d+)?\s?%?/g) || []).map((x) => norm(x.trim())).filter((x) => x.replace(/\D/g, '').length >= 2 || x.endsWith('%'));
  const have = new Set(nums(original).map((x) => x.replace(/%$/, '')));
  return [...new Set(nums(version))].filter((x) => !have.has(x.replace(/%$/, '')));
}

function check(text, { platform, originalText, link }) {
  const errors = [];
  const body = visible(text);
  const len = body.length;
  if (platform.maxChars && len > platform.maxChars) errors.push(`длина ${len} символов, лимит ${platform.name} — ${platform.maxChars}`);
  if (platform.minChars && len < platform.minChars) errors.push(`длина ${len} символов, нужно от ${platform.minChars}`);
  if (!body.includes(link)) errors.push(`нет ссылки на оригинал ${link}`);
  if (platform.utm === false && /[?&]utm_/i.test(body)) errors.push(`${platform.name} запрещает UTM-метки`);
  const ov = overlap(body, originalText);
  const max = MAX_OVERLAP[platform.format] ?? 0.5;
  if (ov > max) errors.push(`совпадение с оригиналом ${Math.round(ov * 100)}% (предел ${Math.round(max * 100)}%) — это дубль, а не ${platform.format === 'summary' ? 'выжимка' : 'переработка'}`);
  const foreign = foreignNumbers(body, originalText);
  if (foreign.length) errors.push(`числа, которых нет в статье: ${foreign.slice(0, 5).join(', ')}`);
  return { ok: !errors.length, errors, chars: len, overlap: Math.round(ov * 100) / 100 };
}

module.exports = { check, overlap, foreignNumbers, visible, MAX_OVERLAP };
