'use strict';
// Факты проверяет только код (проверки 14–18 дизайна).
const { extractNumbers, sentences } = require('../text');
const { confirmed, norm } = require('../ledger');

const sameEntry = (a, b) => a.url === b.url && a.quote === b.quote;

const numbers = {
  id: 'facts-numbers',
  group: 'facts',
  run(a, ctx) {
    const known = (ctx.facts && ctx.facts.numbers) || [];
    const ledger = ctx.ledger || [];
    const out = [];
    const seen = new Set();
    for (const n of extractNumbers(a.fullText, { locale: ctx.locale || 'ru' })) {
      if (!n.unit) continue;
      const key = `${n.value}|${n.unit}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (known.some((f) => f.unit === n.unit && Math.abs(f.value - n.value) <= (f.tolerance || 0) * f.value)) continue;
      const entries = ledger.filter((e) => e.value === n.value && (e.unit ?? null) === n.unit);
      if (!entries.length) {
        out.push({ severity: 'block', where: 'факты', message: `«${n.raw}» без источника: …${n.context}… — взять из фактов, из реестра или убрать` });
        continue;
      }
      const states = entries.map((e) => confirmed(e, ctx.sources, ctx.locale || 'ru'));
      if (states.includes('ok')) {
        const okOnes = entries.filter((e, i) => states[i] === 'ok');
        if (ctx.ledgerAtResearch && !okOnes.some((e) => ctx.ledgerAtResearch.some((r) => sameEntry(r, e)))) {
          out.push({ severity: 'warn', where: 'факты', message: `«${n.raw}» подтверждён записью, добавленной после исследования (${okOnes[0].url}) — проверить вручную` });
        }
        continue;
      }
      if (states.every((s) => s === 'short')) {
        out.push({ severity: 'block', where: 'факты', message: `«${n.raw}»: цитата в реестре слишком короткая (нужно от 5 слов) — ${entries[0].url}` });
        continue;
      }
      if (states.every((s) => s === 'unreachable')) {
        out.push({ severity: 'block', where: 'факты', message: `«${n.raw}»: источник недоступен — убрать факт (${entries[0].url})` });
      } else {
        out.push({ severity: 'block', where: 'факты', message: `«${n.raw}»: цитаты с этим числом нет на странице ${entries[0].url} — проверить или убрать` });
      }
    }
    return out;
  },
};

const forbidden = {
  id: 'facts-forbidden',
  group: 'facts',
  run(a, ctx) {
    const text = norm(a.fullText);
    return ((ctx.facts && ctx.facts.forbidden) || [])
      .filter((f) => (f instanceof RegExp ? f.test(a.fullText) : text.includes(norm(f))))
      .map((f) => ({ severity: 'block', where: 'факты', message: `запрещённое утверждение: ${f instanceof RegExp ? f.source : `«${f}»`}` }));
  },
};

const alive = {
  id: 'links-alive',
  group: 'facts',
  run(a, ctx) {
    const out = [];
    (ctx.sources || new Map()).forEach((s, url) => {
      if (!s.ok) out.push({ severity: 'warn', where: 'источники', message: `${url} не открылся (${s.error})` });
    });
    return out;
  },
};

// Цены продукта — только из llms.txt (seo-machine: факты о продукте сверяются с его собственными источниками).
// Внешняя цитата не спасает: App Store другой страны или старый обзор покажут не те цены.
// Проверяется часть предложения, где рядом с ценой названо приложение: «Flighty — 4 990 ₽, а Bordy — 3 490 ₽»
// делится по запятым и «а/но», и цена Flighty не проверяется.
const MONEY = new Set(['rub', 'usd', 'eur', 'gbp']);
const CLAUSE = /[,;]|\s(?:а|но|зато|тогда как|but|whereas|while|mientras|pero|aber|während|mais|alors que)\s/i;
const productPrices = {
  id: 'product-prices',
  group: 'facts',
  run(a, ctx) {
    const pf = ctx.app && ctx.app.productFacts;
    if (!pf || !ctx.llms) return [];
    const known = new Set();
    for (const locale of ['ru', 'en', ctx.locale || 'ru']) {
      extractNumbers(ctx.llms, { locale }).filter((n) => MONEY.has(n.unit)).forEach((n) => known.add(`${n.value}|${n.unit}`));
    }
    const out = [];
    const seen = new Set();
    for (const sentence of sentences(a.fullText)) {
      for (const clause of sentence.split(CLAUSE)) {
        if (!pf.name.test(clause) || (pf.context && !pf.context.test(clause))) continue;
        for (const n of extractNumbers(clause, { locale: ctx.locale || 'ru' })) {
          if (!MONEY.has(n.unit) || known.has(`${n.value}|${n.unit}`) || seen.has(n.raw)) continue;
          seen.add(n.raw);
          out.push({ severity: 'block', where: 'факты о продукте', message: `«${n.raw}» рядом с ${pf.label}: такой цены нет в llms.txt — взять цену из llms.txt или убрать («${clause.trim().slice(0, 100)}»)` });
        }
      }
    }
    return out;
  },
};

// Записи реестра без числа (законы, сроки, цитаты): код проверяет и их цитаты, не только числовые.
// Запись, чьей цитаты нет на странице источника, — выдуманная или пересказанная: её нельзя оставлять.
const LEVELS = /^(замерено|платформа|самоотч[её]т|вендор|продукт|наш вывод|measured|platform|self-report|vendor|product|our inference)$/i;
const ledgerQuotes = {
  id: 'ledger-quotes',
  group: 'facts',
  run(a, ctx) {
    const ledger = ctx.ledger || [];
    const out = [];
    for (const e of ledger.filter((x) => x.value == null && x.url)) {
      const st = confirmed(e, ctx.sources, ctx.locale || 'ru');
      if (st === 'no-quote') out.push({ severity: 'block', where: 'реестр фактов', message: `цитаты «${String(e.quote || '').slice(0, 80)}» нет на ${e.url} — поправить цитату дословно или убрать утверждение «${String(e.claim || '').slice(0, 60)}» из текста и реестра` });
      else if (st === 'short') out.push({ severity: 'warn', where: 'реестр фактов', message: `цитата к «${String(e.claim || '').slice(0, 60)}» короче 5 слов — код не может её проверить` });
    }
    const noLevel = ledger.filter((e) => !LEVELS.test(String(e.level || '').trim()));
    if (ledger.length && noLevel.length) out.push({ severity: 'warn', where: 'реестр фактов', message: `${noLevel.length} из ${ledger.length} записей без уровня (замерено / платформа / самоотчёт / вендор / продукт / наш вывод) — уровень решает, как подписать цифру в тексте` });
    return out;
  },
};

module.exports = { checks: [numbers, forbidden, alive, productPrices, ledgerQuotes] };
