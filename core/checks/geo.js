'use strict';
// Готовность к ответам нейросетей (проверки 25–27 дизайна).
const { hasQuery, firstWords } = require('./util');

const directAnswer = {
  id: 'direct-answer',
  group: 'geo',
  run(a, ctx) {
    const q = ctx.brief && ctx.brief.mainQuery;
    if (!q) return [];
    return hasQuery(q, firstWords(a.lead || a.fullText, 60))
      ? []
      : [{ severity: 'block', where: 'вступление', message: `в первых 60 словах нет прямого ответа на «${q}»` }];
  },
};

const faq = {
  id: 'faq',
  group: 'geo',
  run(a) {
    const n = a.faq.length;
    return n < 3 || n > 5 ? [{ severity: 'warn', where: 'FAQ', message: `${n} вопросов, нужно 3–5 из реальных запросов` }] : [];
  },
};

const comparison = {
  id: 'comparison-table',
  group: 'geo',
  run(a, ctx) {
    const cmp = (ctx.brief && ctx.brief.compare) || [];
    return cmp.length >= 2 && a.tables === 0
      ? [{ severity: 'block', where: 'структура', message: `нужна таблица сравнения: ${cmp.slice(0, 5).join(', ')}` }]
      : [];
  },
};

module.exports = { checks: [directAnswer, faq, comparison] };
