'use strict';
const fs = require('fs');
const path = require('path');
const cfg = require('./project.json');
const state = require('../../core/state');
const read = (d, n, fallback) => fs.existsSync(path.join(d, n)) ? JSON.parse(fs.readFileSync(path.join(d, n), 'utf8')) : fallback;
const app = {
  ...cfg, locales: [cfg.locale], perDay: 1,
  agentsDir: path.join(__dirname, 'agents'),
  seeds: () => cfg.seeds,
  project: { customerStrategy: true, sitemap: `${cfg.site}/sitemap.xml`, llms: true, groups: [], maxAgeDays: 14 },
  projectFiles: { 'services.md': path.join(__dirname, 'services.md') },
  pipeline: { competitorAnalysis: false, topicDecision: true, pre: ['competition-analyst', 'researcher', 'architect'], writer: 'writer', panel: ['reader', 'auditor', 'critic'], editor: 'editor', thresholds: { reader: 8 }, rubric: { agent: 'auditor', min: 6 }, maxRounds: 2, maxSessions: 24 },
  existing: async () => {
    const map = require('../../core/project').readMap(app);
    return (map?.pages || []).map(p => ({ ...p, slug: p.path, url: p.path }));
  },
  async prepare(topic, dir) {
    fs.copyFileSync(path.join(__dirname, 'services.md'), path.join(dir, 'services.md'));
    const llms = await require('../../core/ledger').defaultFetchText(`${cfg.site}/llms.txt`).catch(() => fs.readFileSync(path.join(__dirname, 'services.md'), 'utf8'));
    fs.writeFileSync(path.join(dir, 'llms.txt'), llms);
    const existing = await app.existing();
    fs.writeFileSync(path.join(dir, 'existing.json'), JSON.stringify(existing));
    return { locale: cfg.locale, limits: cfg.limits, existing, existingUrls: new Set(existing.map(p => p.url)), facts: { numbers: [], forbidden: [] }, slug: topic.slug || topic.id };
  },
  toArticle: dir => require('../../core/article').fromBlocks(read(dir, 'page.json', {})),
  async validate(dir) {
    const p = read(dir, 'page.json', {});
    const errors = [];
    if (!p.title || !p.slug || !Array.isArray(p.blocks) || !p.blocks.length) errors.push('Нужны title, slug и blocks');
    return { ok: !errors.length, errors };
  },
  async saveDraft(dir, report, topic) {
    const id = path.basename(dir);
    const dest = path.join(state.dir('drafts', cfg.name), id);
    fs.cpSync(dir, dest, { recursive: true });
    return id;
  },
  async publish(dir) {
    const publisher = path.join(__dirname, 'publisher.js');
    if (!fs.existsSync(publisher)) throw new Error('Подключите publisher.js: async publish(draftDir) → публичный URL');
    const url = await require(publisher).publish(dir);
    if (!url || new URL(url).origin !== cfg.site) throw new Error('Publisher должен вернуть URL страницы на сайте проекта');
    return url;
  },
};
module.exports = app;
