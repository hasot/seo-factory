'use strict';
// Сбор тем: подсказки (app.keywords.expand) → кластеры (app.keywords.cluster)
// → частота из Wordstat → «быстрые победы» из Search Console (позиции 8–20).
const { NeedHuman } = require('../browser');
const { coverage } = require('../checks/util');

async function collect(app, seeds, { wordstat = null, gsc = null } = {}) {
  const rows = [];
  for (const seed of seeds) rows.push(...(await app.keywords.expand(seed)));
  const clusters = app.keywords.cluster(rows);
  const gscRows = gsc ? await gsc().catch((e) => {
    console.error(`keywords: Search Console недоступна — ${e.message}`);
    return [];
  }) : [];
  for (const c of clusters) {
    c.wordstat = null;
    if (wordstat) {
      try {
        c.wordstat = (await wordstat(c.main)).total;
      } catch (e) {
        if (e instanceof NeedHuman) throw e;
        console.error(`keywords: Wordstat «${c.main}» — ${e.message}`);
      }
    }
    const hit = gscRows
      .filter((r) => r.position >= 8 && r.position <= 20 && coverage(c.main, r.query) >= 0.75)
      .sort((a, b) => b.impressions - a.impressions)[0];
    c.quickWin = !!hit;
    if (hit) {
      c.gscPage = hit.page;
      c.gscPosition = hit.position;
      c.gscImpressions = hit.impressions;
    }
  }
  return clusters.sort((a, b) => (b.wordstat ?? -1) - (a.wordstat ?? -1) || (b.score ?? 0) - (a.score ?? 0));
}

module.exports = { collect };
