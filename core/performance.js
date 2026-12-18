'use strict';
// Аналитика вышедших статей: Search Console по страницам блога за 28 дней и за 28 до них.
// Агент lifecycle решает: оставить, обновить, переписать, объединить.
const fs = require('fs');
const path = require('path');
const state = require('./state');

// Порог seo-machine: меньше 30 показов за 28 дней — «рано судить», страницу не трогаем.
const FLOOR = 30;
// Позиции 8–20 — «почти в топе»: углубить ответ и дать на страницу ссылки с 2–3 соседних.
const STRIKING = [8, 20];
// Ключ страницы: у BloggerBase — slug из /blog/<slug>, у других сайтов приложение даёт свой (app.perfKey).
const blogKey = (p) => (String(p).match(/^\/blog\/([^/?#]+)/) || [])[1] || null;

function merge(cur, prev, existing, keyOf = blogKey) {
  const by = (rows) => {
    const m = new Map();
    for (const r of rows) {
      const slug = keyOf(String(r.page));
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
    const now = fin(c.get(slug));
    return {
      slug,
      publishedAt: e.publishedAt || null,
      title: e.title || e.seoTitle || null,
      ...now,
      // «рано судить — N из 30»: решение по такой странице не принимается.
      early: now.impressions < FLOOR,
      striking: now.impressions >= FLOOR && now.position != null && now.position >= STRIKING[0] && now.position <= STRIKING[1],
      prev: fin(p.get(slug)),
    };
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
  const existing = app.perfPages ? await app.perfPages() : await app.existing();
  const rows = merge(cur, prev, existing, app.perfKey || blogKey);
  const dir = state.dir(app.name, 'performance');
  const f = path.join(dir, `${state.today()}.json`);
  fs.writeFileSync(f, JSON.stringify(rows, null, 2));
  return { rows, file: f };
}

module.exports = { merge, collect, FLOOR };
