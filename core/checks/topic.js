'use strict';
// Тема и дубли: такой страницы ещё нет, она не отбирает запросы у соседней, заголовок не по шаблону сайта.
const { words } = require('../text');
const { keyStems, coverage } = require('./util');

const normTitle = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').trim();

function pickDuplicate(existing, mainQuery) {
  if (!mainQuery) return null;
  const hit = (existing || []).find((p) => coverage(mainQuery, `${p.title || ''} ${p.seoTitle || ''}`) === 1);
  return hit ? hit.slug : null;
}

const duplicate = {
  id: 'duplicate',
  group: 'topic',
  run(a, ctx) {
    const ex = ctx.existing || [];
    if (ex.some((p) => p.slug === ctx.slug)) return [{ severity: 'block', where: 'тема', message: `страница ${ctx.slug} уже есть` }];
    const same = ex.find((p) => normTitle(p.seoTitle) && normTitle(p.seoTitle) === normTitle(a.seoTitle));
    if (same) return [{ severity: 'block', where: 'seoTitle', message: `такой seoTitle уже у /${same.slug}` }];
    const dup = pickDuplicate(ex, ctx.brief && ctx.brief.mainQuery);
    return dup ? [{ severity: 'block', where: 'тема', message: `запрос «${ctx.brief.mainQuery}» уже закрывает /${dup}` }] : [];
  },
};

const cannibal = {
  id: 'cannibal',
  group: 'topic',
  run(a, ctx) {
    const b = ctx.brief || {};
    const mine = new Set([b.mainQuery, ...(b.queries || [])].filter(Boolean).flatMap(keyStems));
    if (!mine.size) return [];
    const out = [];
    for (const p of ctx.existing || []) {
      if (!p.queries || !p.queries.length || p.slug === ctx.slug) continue;
      const theirs = new Set(p.queries.flatMap(keyStems));
      const shared = [...mine].filter((s) => theirs.has(s));
      if (shared.length >= 2 && shared.length / mine.size >= 0.6) {
        out.push({ severity: 'warn', where: 'тема', message: `запросы пересекаются с /${p.slug} (${shared.join(', ')}) — развести интент или сослаться` });
      }
    }
    return out;
  },
};

const formula = {
  id: 'title-formula',
  group: 'topic',
  run(a, ctx) {
    const w = words(a.title);
    if (w.length < 4) return [];
    const head = w.slice(0, 3).join(' ');
    const tail = w.slice(-3).join(' ');
    const titles = (ctx.existing || []).map((p) => words(p.title));
    const sameHead = titles.filter((t) => t.slice(0, 3).join(' ') === head).length;
    const sameTail = titles.filter((t) => t.slice(-3).join(' ') === tail).length;
    const out = [];
    if (sameTail >= 3) out.push({ severity: 'warn', where: 'title', message: `заголовок кончается как ещё ${sameTail} страниц («…${tail}») — шаблон` });
    if (sameHead >= 3) out.push({ severity: 'warn', where: 'title', message: `заголовок начинается как ещё ${sameHead} страниц («${head}…») — шаблон` });
    return out;
  },
};

module.exports = { checks: [duplicate, cannibal, formula], pickDuplicate };
