'use strict';
// Почерк нейросети: штампы, одинаковые начала, монотонный ритм, тире, невидимые символы, шаблонные концовки.
const { sentences, words } = require('../text');
const STAMPS = { ru: require('../../data/ru-stamps.json').phrases };
for (const l of ['en', 'es', 'de', 'fr']) STAMPS[l] = require(`../../data/stamps-${l}.json`).phrases;
const stampsFor = (ctx) => STAMPS[(ctx && ctx.locale) || 'ru'] || STAMPS.ru;

const DEFAULTS = { stampsBlockPer1000: 1, rhythmCv: 0.25, rhythmRun: 4, dashesPer1000: 12 };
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

// Риторика, которую вторая модель находит каждый раз (seo-machine: вычистить до ревью): «не X, а Y» и тире перед
// хлёсткой концовкой. Одна на статью — замечание, три и больше — обязательная правка.
const NOT_BUT = {
  ru: /(^|[\s(«])не\s+[^,.;:!?«»]{1,50},\s+а\s+/gi,
  en: /\b(?:is|are|was|were|it's|isn't|aren't|not)\s+(?:just\s+|only\s+)?(?:about\s+)?[^,.;:!?]{1,40}[,—–-]\s+(?:but|it's|they're)\s+/gi,
  es: /\bno\s+(?:es|son)\s+[^,.;:!?]{1,40},\s+sino\s+/gi,
  de: /\bnicht\s+[^,.;:!?]{1,40},\s+sondern\s+/gi,
  fr: /\bce\s+n'est\s+pas\s+[^,.;:!?]{1,40},\s+(?:c'est|mais)\s+/gi,
};
const notBut = {
  id: 'not-x-but-y',
  group: 'style',
  run(a, ctx) {
    const re = NOT_BUT[(ctx && ctx.locale) || 'ru'] || NOT_BUT.ru;
    const hits = [...a.fullText.matchAll(re)].map((m) => a.fullText.slice(m.index, m.index + m[0].length + 25).trim());
    if (!hits.length) return [];
    const severity = hits.length >= 3 ? 'block' : 'warn';
    return [{ severity, where: 'текст', message: `оборот «не X, а Y» ×${hits.length} — сказать прямо, что есть: ${hits.slice(0, 3).map((h) => `«${h}…»`).join('; ')}` }];
  },
};

// «Мы проверили все каналы по охвату и цене — без исключений.» Тире ближе к концу длинного предложения,
// после него 1–3 слова без цифр. Определения («CPM — цена тысячи просмотров») и значения («— 19 018») не в счёт.
// Только замечание: тире бывает и законным, решает редактор.
const PUNCH = /\s—\s+([^\s—,;:\d]+(?:\s+[^\s—,;:\d]+){0,2})[.!…]?$/u;
const dashPunch = {
  id: 'dash-punchline',
  group: 'style',
  run(a) {
    const hits = sentences(a.fullText).map((x) => x.trim()).filter((x) => {
      const m = x.match(PUNCH);
      return m && x.indexOf(' — ') >= 40 && x.indexOf(' — ') === x.lastIndexOf(' — ') && !/^(к|в|у|на|с|для|по|от|до|о|об)$/i.test(m[1].split(/\s+/)[0]);
    });
    if (!hits.length) return [];
    return [{ severity: 'warn', where: 'текст', message: `${hits.length} предложений с хлёсткой концовкой через тире — оставить мысль без эффекта: ${hits.slice(0, 3).map((h) => `«…${h.slice(-60)}»`).join('; ')}` }];
  },
};

module.exports = { checks: [stamps, sameStarts, rhythm, dashes, invisible, boilerplate, notBut, dashPunch] };
