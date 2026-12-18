'use strict';
// Опора на запросы и классическое SEO (проверки 4–7, 19–23 дизайна).
const { words } = require('../text');
const { stemSet, coverage, hasQuery, countQuery } = require('./util');

const main = (ctx) => (ctx.brief && ctx.brief.mainQuery) || '';

// Потолок объёма: полторы медианы топа, но не меньше пола (короткий топ не душит тему) и не больше жёсткого
// потолка сайта. Правки «добавить раздел» раздували статьи до 4–5 тыс. слов — длиннее не значит полезнее.
function wordCap(limits, medianWords) {
  if (!limits || !limits.maxWords) return null;
  const floor = limits.maxWordsFloor || limits.maxWords;
  return medianWords ? Math.min(limits.maxWords, Math.max(floor, Math.round(1.5 * medianWords))) : limits.maxWords;
}

const placement = {
  id: 'main-query-placement',
  group: 'query',
  run(a, ctx) {
    const q = main(ctx);
    if (!q) return [];
    const out = [];
    if (!hasQuery(q, a.title)) out.push({ severity: 'block', where: 'title', message: `в заголовке нет главного запроса «${q}»` });
    if (!hasQuery(q, a.seoTitle)) out.push({ severity: 'warn', where: 'seoTitle', message: `в seoTitle нет главного запроса «${q}»` });
    if (!hasQuery(q, a.lead)) out.push({ severity: 'block', where: 'вступление', message: `в первом абзаце нет главного запроса «${q}»` });
    return out;
  },
};

const groups = {
  id: 'groups-covered',
  group: 'query',
  run(a, ctx) {
    const gs = (ctx.brief && ctx.brief.groups) || [];
    const heads = a.sections.map((s) => stemSet(s.h2));
    const body = stemSet(a.fullText);
    return gs
      .filter((g) => !heads.some((h) => coverage(g.h2, h) >= 0.5) && !(g.queries || []).some((q) => coverage(q, body) >= 0.75))
      .map((g) => ({ severity: 'block', where: 'структура', message: `не раскрыта группа запросов «${g.h2}» (${(g.queries || []).slice(0, 3).join(', ')})` }));
  },
};

const gaps = {
  id: 'gaps-covered',
  group: 'query',
  run(a, ctx) {
    const body = stemSet(a.fullText);
    return ((ctx.brief && ctx.brief.gaps) || [])
      .map((g) => (typeof g === 'string' ? g : g.gap))
      .filter((g) => coverage(g, body) < 0.6)
      .map((g) => ({ severity: 'block', where: 'текст', message: `не закрыт пробел конкурентов: «${g}»` }));
  },
};

const stuffing = {
  id: 'no-stuffing',
  group: 'query',
  run(a, ctx) {
    const qs = [...new Set([main(ctx), ...((ctx.brief && ctx.brief.queries) || [])].filter(Boolean))];
    const limit = Math.max(3, Math.round(words(a.fullText).length / 250));
    return qs
      .map((q) => ({ q, n: countQuery(q, a.fullText) }))
      .filter(({ n }) => n > limit)
      .map(({ q, n }) => ({ severity: 'warn', where: 'текст', message: `«${q}» встречается ${n} раз (норма до ${limit}) — переспам` }));
  },
};

const titleDesc = {
  id: 'title-desc',
  group: 'seo',
  run(a, ctx) {
    const l = ctx.limits || ctx.app.limits;
    const out = [];
    if (a.seoTitle.length > l.seoTitle || a.seoTitle.length < (l.seoTitleMin || 0)) out.push({ severity: 'block', where: 'seoTitle', message: `${a.seoTitle.length} символов, нужно ${l.seoTitleMin ? `${l.seoTitleMin}–` : '≤ '}${l.seoTitle}` });
    const d = a.description.length;
    if (d < l.descMin || d > l.descMax) out.push({ severity: 'block', where: 'description', message: `${d} символов, нужно ${l.descMin}–${l.descMax}` });
    if (main(ctx) && !hasQuery(main(ctx), a.description)) out.push({ severity: 'warn', where: 'description', message: 'в описании нет главного запроса' });
    return out;
  },
};

const headings = {
  id: 'headings',
  group: 'seo',
  run(a, ctx) {
    if (ctx && ctx.flat) return [];
    const out = [];
    if (!a.h1.trim()) out.push({ severity: 'block', where: 'H1', message: 'нет заголовка H1' });
    a.sections.slice(1).forEach((s, i) => {
      if (!s.h2.trim()) out.push({ severity: 'block', where: `H2 №${i + 1}`, message: 'пустой подзаголовок' });
    });
    if (a.sections.length < 3) out.push({ severity: 'warn', where: 'структура', message: 'меньше двух подзаголовков H2' });
    return out;
  },
};

const length = {
  id: 'length-vs-top',
  group: 'seo',
  run(a, ctx) {
    const wc = words(a.fullText).length;
    const med = (ctx.serp && ctx.serp.medianWords) || 0;
    // Обязателен только минимум сайта. Медиана топа — подсказка, не ворота: «дописать» не делает страницу
    // полезнее (seo-machine: длина — никогда не правка), а раздувает текст.
    const floor = (ctx.limits || ctx.app.limits).minWords;
    if (wc < floor) return [{ severity: 'block', where: 'объём', message: `${wc} слов, минимум сайта ${floor}` }];
    const cap = wordCap(ctx.limits || ctx.app.limits, med);
    if (cap && wc > cap) return [{ severity: 'block', where: 'объём', message: `${wc} слов, потолок ${cap}${med ? ` (полторы медианы топа ${med}, в пределах сайта)` : ''} — сократить на ${wc - cap}: убрать повторы, слить похожие разделы, вырезать воду; факты и ответы на вопросы читателя оставить` }];
    if (med && wc < 0.6 * med) return [{ severity: 'warn', where: 'объём', message: `${wc} слов при медиане топа ${med} — проверить, все ли вопросы читателя закрыты (не добивать водой)` }];
    if (med && wc > 2 * med) return [{ severity: 'warn', where: 'объём', message: `${wc} слов — вдвое больше топа (${med}): нет ли воды?` }];
    return [];
  },
};

function shingles(text) {
  const w = words(text);
  const s = new Set();
  for (let i = 0; i + 5 <= w.length; i += 1) s.add(w.slice(i, i + 5).join(' '));
  return s;
}

const uniqueness = {
  id: 'uniqueness',
  group: 'seo',
  run(a, ctx) {
    const mine = shingles(a.fullText);
    if (!mine.size) return [];
    let worst = 0;
    for (const t of (ctx.serp && ctx.serp.texts) || []) {
      const theirs = shingles(t);
      let common = 0;
      mine.forEach((x) => {
        if (theirs.has(x)) common += 1;
      });
      worst = Math.max(worst, common / mine.size);
    }
    return worst > 0.15 ? [{ severity: 'block', where: 'текст', message: `${Math.round(worst * 100)}% фраз совпадает с текстом из топа — переписать` }] : [];
  },
};

const imagesAlt = {
  id: 'images-alt',
  group: 'seo',
  run(a) {
    return a.images.filter((i) => !String(i.alt).trim()).map((i) => ({ severity: 'warn', where: i.src, message: 'у картинки нет alt' }));
  },
};

module.exports = { wordCap, checks: [placement, groups, gaps, stuffing, titleDesc, headings, length, uniqueness, imagesAlt] };
