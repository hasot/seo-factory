'use strict';
// Читаемость и «сканируемость»: чтобы статью дочитывали, а не закрывали на втором экране.
const { sentences, words } = require('../text');

const T = { sentenceAvg: 18, paragraph: 90, wallWords: 60, wallRun: 3, subheadingGap: 300, sectionWords: 400, longWord: 13, longWordShare: 0.12 };
const paras = (a) => [a.lead, ...a.sections.flatMap((s) => s.paragraphs)].filter(Boolean);
// Обычный текст по разделам, без карточек сервисов (tool) — у них своя вёрстка с заголовком.
function textSections(a) {
  if (!a.blocks || !a.blocks.length) return a.sections.map((s) => ({ h: s.h2 || 'вступление', paragraphs: s.paragraphs }));
  const out = [{ h: 'вступление', paragraphs: [] }];
  for (const b of a.blocks) {
    if (b.t === 'h2') out.push({ h: b.text, paragraphs: [] });
    else if (b.t === 'h3') out.push({ h: b.text, paragraphs: [] });
    else if (b.t === 'p' || b.t === 'note') out[out.length - 1].paragraphs.push(b.text || b.html || '');
  }
  return out;
}

const sentenceLength = {
  id: 'sentence-length',
  group: 'readability',
  run(a) {
    const lens = paras(a).flatMap(sentences).map((s) => words(s).length).filter(Boolean);
    if (!lens.length) return [];
    const avg = lens.reduce((x, y) => x + y, 0) / lens.length;
    const longOnes = lens.filter((n) => n > 30).length;
    const out = [];
    if (avg > T.sentenceAvg) out.push({ severity: 'warn', where: 'текст', message: `средняя длина предложения ${Math.round(avg)} слов (норма до ${T.sentenceAvg}) — дробить` });
    if (longOnes >= 3) out.push({ severity: 'warn', where: 'текст', message: `${longOnes} предложений длиннее 30 слов` });
    return out;
  },
};

const paragraphLength = {
  id: 'paragraph-length',
  group: 'readability',
  run(a) {
    return [a.lead, ...textSections(a).flatMap((x) => x.paragraphs)].filter(Boolean)
      .map((p) => ({ p, n: words(p).length }))
      .filter(({ n }) => n > T.paragraph)
      .map(({ p, n }) => ({ severity: 'warn', where: `абзац «${p.slice(0, 40)}…»`, message: `${n} слов — разбить на 2–3 абзаца` }));
  },
};

// Стена текста: три длинных абзаца подряд в одном разделе, без списка/таблицы/картинки между ними.
const wall = {
  id: 'wall-of-text',
  group: 'readability',
  run(a, ctx) {
    if (ctx && ctx.flat) return [];
    const blocks = (ctx && ctx.page && ctx.page.blocks) || a.blocks || null;
    const seq = blocks
      ? blocks.map((b) => (b.t === 'p' ? words(b.text || '').length : -1))
      : a.sections.flatMap((s) => [-1, ...s.paragraphs.map((p) => words(p).length)]);
    let run = 0;
    for (const n of seq) {
      run = n >= T.wallWords ? run + 1 : 0;
      if (run >= T.wallRun) return [{ severity: 'block', where: 'текст', message: `${T.wallRun} длинных абзаца подряд — стена текста: вставить список, таблицу, пример или картинку` }];
    }
    return [];
  },
};

const subheadingGap = {
  id: 'subheading-gap',
  group: 'readability',
  run(a, ctx) {
    if (ctx && ctx.flat) return [];
    return textSections(a)
      .map((x) => ({ h: x.h, n: words(x.paragraphs.join(' ')).length }))
      .filter(({ n }) => n > T.subheadingGap)
      .map(({ h, n }) => ({ severity: 'warn', where: `раздел «${h}»`, message: `${n} слов без подзаголовка — добавить H3 или разбить` }));
  },
};

// Длинный раздел только из абзацев (без списка, таблицы, картинки) читают по диагонали и уходят.
const scannable = {
  id: 'scannable-sections',
  group: 'readability',
  run(a, ctx) {
    if (ctx && ctx.flat) return [];
    const blocks = (ctx && ctx.page && ctx.page.blocks) || a.blocks;
    if (!blocks) return [];
    const out = [];
    let cur = null;
    const flush = () => {
      if (cur && cur.words > T.sectionWords && !cur.visual) out.push({ severity: 'warn', where: `раздел «${cur.h}»`, message: `${cur.words} слов сплошным текстом — нужен список, таблица, пример в рамке или картинка` });
    };
    for (const b of blocks) {
      if (b.t === 'h2') {
        flush();
        cur = { h: b.text, words: 0, visual: false };
        continue;
      }
      if (!cur) continue;
      if (['ul', 'ol', 'table', 'img', 'note', 'tool'].includes(b.t)) cur.visual = true;
      if (b.t === 'p') cur.words += words(b.text || '').length;
    }
    flush();
    return out;
  },
};

const longWords = {
  id: 'long-words',
  group: 'readability',
  run(a) {
    const w = words(a.fullText);
    if (w.length < 30) return [];
    const share = w.filter((x) => x.length >= T.longWord).length / w.length;
    return share > T.longWordShare ? [{ severity: 'warn', where: 'текст', message: `${Math.round(share * 100)}% очень длинных слов — канцелярит, заменить простыми` }] : [];
  },
};

module.exports = { checks: [sentenceLength, paragraphLength, wall, subheadingGap, scannable, longWords], T };
