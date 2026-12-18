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

// Издатель назван (seo-machine): страница, где наш продукт стоит рядом с конкурентами, прямо говорит, что продукт наш.
// Без этого сравнение выглядит нейтральным обзором, а это не так.
const publisherNamed = {
  id: 'publisher-named',
  group: 'geo',
  run(a, ctx) {
    const d = ctx.app && ctx.app.disclosure;
    if (!d) return [];
    const text = a.fullText;
    if (!d.product.test(text) || !d.competitors.test(text)) return [];
    return d.disclosed.test(text)
      ? []
      : [{ severity: 'block', where: 'сравнение', message: `${d.label} сравнивается с другими, но нигде не сказано, что ${d.label} делаем мы — одной фразой там, где ${d.label} впервые рядом с конкурентами («${d.example}»)` }];
  },
};

module.exports = { checks: [directAnswer, faq, comparison, publisherNamed] };
