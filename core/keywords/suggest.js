'use strict';
// Поисковые подсказки по рынку: язык и страна Google (и Яндекс для ru). Без ключей, кэш 14 дней.
const cache = require('../cache');

const MARKETS = {
  ru: { hl: 'ru', gl: 'ru', engines: ['yandex', 'google'] },
  en: { hl: 'en', gl: 'us', engines: ['google'] },
  es: { hl: 'es', gl: 'es', engines: ['google'] },
  de: { hl: 'de', gl: 'de', engines: ['google'] },
  fr: { hl: 'fr', gl: 'fr', engines: ['google'] },
};
const market = (locale) => MARKETS[locale] || MARKETS.ru;

const URL = {
  google: (q, m) => `https://suggestqueries.google.com/complete/search?client=firefox&hl=${m.hl}&gl=${m.gl}&q=${encodeURIComponent(q)}`,
  yandex: (q) => `https://suggest.yandex.ru/suggest-ff.cgi?uil=ru&lr=225&part=${encodeURIComponent(q)}`,
};
const LETTERS = { ru: 'абвгдежзиклмнопрстуфхцчшэюя', en: 'abcdefghijklmnopqrstuvwyz', es: 'abcdefghijlmnopqrstuvz', de: 'abcdefghijklmnopqrstuvwz', fr: 'abcdefghijlmnopqrstuvz' };

async function one(engine, q, m, fetchFn) {
  const key = `${engine}|${m.hl}|${m.gl}|${q}`;
  const hit = cache.get('suggest', key, 14);
  if (hit) return hit;
  try {
    const r = await fetchFn(URL[engine](q, m), { headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return [];
    const body = await r.json();
    const list = Array.isArray(body && body[1]) ? body[1].map((x) => (Array.isArray(x) ? x[0] : x)).filter((x) => typeof x === 'string') : [];
    return cache.put('suggest', key, list);
  } catch {
    return [];
  }
}

// Раскрыть фразу: сама фраза и фраза + буква → [{phrase, score, engines}].
async function expand(seed, { locale = 'ru', quick = false, fetchFn = fetch } = {}) {
  const m = market(locale);
  const queries = [seed, ...(quick ? [] : (LETTERS[locale] || LETTERS.en).split('').map((l) => `${seed} ${l}`))];
  const found = new Map();
  for (const engine of m.engines) {
    for (const q of queries) {
      (await one(engine, q, m, fetchFn)).forEach((raw, i) => {
        const phrase = String(raw).toLowerCase().replace(/\s+/g, ' ').trim();
        if (!phrase.includes(' ')) return;
        const cur = found.get(phrase) || { phrase, score: 0, engines: new Set() };
        cur.score += Math.max(1, 10 - i) * (q === seed ? 2 : 1);
        cur.engines.add(engine);
        found.set(phrase, cur);
      });
    }
  }
  return [...found.values()].map((x) => ({ ...x, engines: [...x.engines] }));
}

module.exports = { expand, market, MARKETS };
