'use strict';
// Почерк нейросети: штампы, одинаковые начала, монотонный ритм, тире, невидимые символы, шаблонные концовки.
const { sentences, words } = require('../text');
const STAMPS = { ru: require('../../data/ru-stamps.json').phrases };
for (const l of ['en', 'es', 'de', 'fr']) STAMPS[l] = require(`../../data/stamps-${l}.json`).phrases;
const stampsFor = (ctx) => STAMPS[(ctx && ctx.locale) || 'ru'] || STAMPS.ru;

const DEFAULTS = { stampsBlockPer1000: 1, rhythmCv: 0.25, rhythmRun: 4, dashesPer1000: 20 };
const norm = (s) => String(s).toLowerCase().replace(/ё/g, 'е').replace(/[’']/g, "'");
const th = (ctx) => ({ ...DEFAULTS, ...(ctx && ctx.thresholds) });
const paragraphs = (a) => [a.lead, ...a.sections.flatMap((s) => s.paragraphs)].filter(Boolean);
const wordCount = (a) => words(a.fullText).length || 1;

const stamps = {
  id: 'stamps',
  group: 'style',
  run(a, ctx) {
    const text = norm(a.fullText);
    const found = [];
    for (const p of stampsFor(ctx)) {
      const n = text.split(norm(p)).length - 1;
      if (n) found.push({ p, n });
    }
    // Одна фраза на длинный текст — замечание, чаще — обязательная правка.
    const severity = found.length && (found.length / wordCount(a)) * 1000 >= th(ctx).stampsBlockPer1000 ? 'block' : 'warn';
    return found.map(({ p, n }) => ({ severity, where: 'текст', message: `штамп «${p}»${n > 1 ? ` ×${n}` : ''} — переписать своими словами` }));
  },
};

const sameStarts = {
  id: 'same-starts',
  group: 'style',
  run(a) {
    const firsts = paragraphs(a).map((p) => words(p)[0]).filter(Boolean);
    const out = [];
    for (let i = 0; i + 2 < firsts.length; i += 1) {
      if (firsts[i] === firsts[i + 1] && firsts[i] === firsts[i + 2]) {
        out.push({ severity: 'warn', where: `абзацы ${i + 1}–${i + 3}`, message: `три абзаца подряд начинаются с «${firsts[i]}»` });
        i += 2;
      }
    }
    return out;
  },
};

const rhythm = {
  id: 'rhythm',
  group: 'style',
  run(a, ctx) {
    const t = th(ctx);
    const lens = paragraphs(a).flatMap((p) => sentences(p)).map((s) => words(s).length).filter((n) => n > 0);
    if (lens.length < 6) return [];
    let best = 1;
    let cur = 1;
    for (let i = 1; i < lens.length; i += 1) {
      cur = Math.abs(lens[i] - lens[i - 1]) <= 1 ? cur + 1 : 1;
      best = Math.max(best, cur);
    }
    const mean = lens.reduce((x, y) => x + y, 0) / lens.length;
    const cv = Math.sqrt(lens.reduce((x, y) => x + (y - mean) ** 2, 0) / lens.length) / mean;
    if (cv < t.rhythmCv) return [{ severity: 'block', where: 'текст', message: `${lens.length} предложений одной длины (~${Math.round(mean)} слов): монотонный ритм` }];
    if (best >= t.rhythmRun) return [{ severity: 'warn', where: 'текст', message: `${best} предложений подряд одной длины — разбавить короткими и длинными` }];
    return [];
  },
};

const dashes = {
  id: 'dashes',
  group: 'style',
  run(a, ctx) {
    const n = (a.fullText.match(/ — /g) || []).length;
    const per = (n / wordCount(a)) * 1000;
    return per > th(ctx).dashesPer1000 && n >= 3
      ? [{ severity: 'warn', where: 'текст', message: `${n} длинных тире (${Math.round(per)} на 1000 слов) — часть заменить точкой или двоеточием` }]
      : [];
  },
};

const INVISIBLE = /[\u200B-\u200F\uFEFF\u2060-\u2064\u00AD\u180E\u2028\u2029]/g;
const invisible = {
  id: 'invisible-chars',
  group: 'style',
  run(a) {
    const all = [a.title, a.seoTitle, a.description, a.fullText].join('\n');
    const n = (all.match(INVISIBLE) || []).length;
    return n ? [{ severity: 'block', where: 'текст', message: `${n} невидимых символов — удалить` }] : [];
  },
};

const ENDS = /^(в заключение|подводя итог|итак, |таким образом|в итоге|надеемся)/i;
const boilerplate = {
  id: 'boilerplate-ends',
  group: 'style',
  run(a) {
    const ps = paragraphs(a);
    const out = [];
    if (ps.length && ENDS.test(norm(ps[ps.length - 1]))) out.push({ severity: 'warn', where: 'последний абзац', message: 'шаблонная концовка — закончить советом или выводом, а не пересказом' });
    if (/^(в (современном|наше)|сегодня все|каждый (из нас|знает))/i.test(norm(a.lead))) out.push({ severity: 'warn', where: 'вступление', message: 'шаблонное вступление — начать с ответа на запрос' });
    return out;
  },
};

module.exports = { checks: [stamps, sameStarts, rhythm, dashes, invisible, boilerplate] };
