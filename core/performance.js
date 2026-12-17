'use strict';
// Аналитика вышедших статей: Search Console по страницам блога за 28 дней и за 28 до них.
// Агент lifecycle решает: оставить, обновить, переписать, объединить.
const fs = require('fs');
const path = require('path');
const state = require('./state');

function merge(cur, prev, existing) {
  const by = (rows) => {
    const m = new Map();
    for (const r of rows) {
      const slug = (String(r.page).match(/^\/blog\/([^/?#]+)/) || [])[1];
      if (!slug) continue;
      const x = m.get(slug) || { clicks: 0, impressions: 0, posSum: 0 };
      x.clicks += r.clicks || 0;
      x.impressions += r.impressions || 0;
      x.posSum += (r.position || 0) * (r.impressions || 0);
      m.set(slug, x);
    }
    return m;
  };
  const c = by(cur);
  const p = by(prev);
  const fin = (x) => (x ? { clicks: x.clicks, impressions: x.impressions, ctr: x.impressions ? Math.round((x.clicks / x.impressions) * 1000) / 1000 : 0, position: x.impressions ? Math.round((x.posSum / x.impressions) * 10) / 10 : null } : { clicks: 0, impressions: 0, ctr: 0, position: null });
  const slugs = new Set([...c.keys(), ...existing.map((e) => e.slug)]);
  return [...slugs].map((slug) => {
    const e = existing.find((x) => x.slug === slug) || {};
    return { slug, publishedAt: e.publishedAt || null, title: e.title || e.seoTitle || null, ...fin(c.get(slug)), prev: fin(p.get(slug)) };
  }).sort((a, b) => b.impressions - a.impressions);
}

async function pagesWindow(site, start, end) {
  const gsc = require('./keywords/gsc');
  return gsc.pages({ site, start, end });
}

async function collect(app) {
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const cur = await pagesWindow(app.gscSite, day(31), day(3));
  const prev = await pagesWindow(app.gscSite, day(59), day(31));
  const existing = await app.existing();
  const rows = merge(cur, prev, existing);
  const dir = state.dir(app.name, 'performance');
  const f = path.join(dir, `${state.today()}.json`);
  fs.writeFileSync(f, JSON.stringify(rows, null, 2));
  return { rows, file: f };
}

module.exports = { merge, collect };
