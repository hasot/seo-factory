'use strict';
// Факты проверяет только код (проверки 14–18 дизайна).
const { extractNumbers } = require('../text');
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

module.exports = { checks: [numbers, forbidden, alive] };
