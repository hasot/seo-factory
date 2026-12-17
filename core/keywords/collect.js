'use strict';
// Сбор тем: подсказки (app.keywords.expand) → кластеры (app.keywords.cluster)
// → частота из Wordstat → «быстрые победы» из Search Console (позиции 8–20).
const { NeedHuman } = require('../browser');
const { coverage } = require('../checks/util');

// Мусор из выгрузок: телефоны, почты, длинные числа — это не темы.
// Не больше 60 фраз Вордстата за прогон — чтобы не ловить капчу.
const WORDSTAT_MAX = 60;
const JUNK = /@|\d{5,}|\+7|https?:/;

async function collect(app, seeds, { wordstat = null, gsc = null, imported = [], locale } = {}) {
  const rows = [];
  for (const seed of seeds) rows.push(...(await (locale ? app.keywords.expand(seed, locale) : app.keywords.expand(seed))));
  const tag = app.keywords.tag || ((r) => r);
  const have = new Set(rows.map((r) => r.phrase));
  for (const r of imported) {
    const phrase = String(r.query).toLowerCase().replace(/^[,.\s]+/, '').trim();
    if (!phrase.includes(' ') || JUNK.test(phrase) || have.has(phrase)) continue;
    if (app.keywords.relevant && !app.keywords.relevant(phrase, locale)) continue;
    have.add(phrase);
    rows.push(tag({ phrase, score: Math.max(1, Math.round((r.impressions || 0) / 5)), engines: [r.engine] }));
  }
  const clusters = app.keywords.cluster(rows);
  const gscRows = gsc ? await gsc().catch((e) => {
    console.error(`keywords: Search Console недоступна — ${e.message}`);
    return [];
  }) : [];
  let calls = 0;
  let emptyInRow = 0;
  for (const c of clusters) {
    c.wordstat = null;
    if (wordstat && calls < WORDSTAT_MAX) {
      calls += 1;
      try {
        c.wordstat = (await wordstat(c.main)).total;
        emptyInRow = 0;
      } catch (e) {
        if (e instanceof NeedHuman) throw e;
        console.error(`keywords: Wordstat «${c.main}» — ${e.message}`);
        // Разлогин без редиректа выглядит как пустые таблицы подряд.
        if ((emptyInRow += 1) >= 3) throw new NeedHuman('login', 'Вордстат три раза подряд пустой');
      }
    }
    const hit = gscRows
      .filter((r) => r.position >= 8 && r.position <= 20 && coverage(c.main, r.query) >= 0.75)
      .sort((a, b) => b.impressions - a.impressions)[0];
    const mine = new Set([c.main, ...(c.queries || [])].map((q) => String(q).toLowerCase()));
    const imp = imported.filter((r) => mine.has(String(r.query).toLowerCase().replace(/^[,.\s]+/, '').trim()));
    c.impressions = imp.reduce((a, r) => a + (r.impressions || 0), 0);
    const near = imp.filter((r) => r.position >= 4 && r.position <= 20).sort((a, b) => b.impressions - a.impressions)[0];
    c.quickWin = !!hit || !!near;
    if (near) {
      c.quickWinEngine = near.engine;
      c.quickWinPosition = near.position;
    }
    if (hit) {
      c.quickWinEngine = c.quickWinEngine || 'google';
      c.gscPage = hit.page;
      c.gscPosition = hit.position;
      c.gscImpressions = hit.impressions;
    }
  }
  return clusters.sort((a, b) => (b.wordstat ?? -1) - (a.wordstat ?? -1) || (b.impressions ?? 0) - (a.impressions ?? 0) || (b.score ?? 0) - (a.score ?? 0));
}

module.exports = { collect };
