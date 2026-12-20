'use strict';
const fs = require('fs');
const path = require('path');
const nonempty = x => typeof x === 'string' && x.trim().length > 0;

function audienceSeeds(map, locale = 'ru') {
  const strategy = map?.customerStrategy;
  const seeds = strategy?.searchSeeds?.[locale];
  const segments = new Set((strategy?.segments || []).map(s => s.id));
  if (!Array.isArray(seeds) || !seeds.length || seeds.some(s => !s || !segments.has(s.segmentId) || !nonempty(s.query))) {
    throw new Error(`нет поисковых формулировок наших клиентов для ${locale}: обновите анализ проекта`);
  }
  return [...new Set(seeds.map(s => s.query.trim()))].slice(0, 20);
}

// Read the verdict from the existing competition analyst, before research and writing.
function writingDecision(workDir) {
  let report;
  try { report = JSON.parse(fs.readFileSync(path.join(workDir, 'competition.json'), 'utf8')); }
  catch { return { ok: false, reason: 'нет корректного анализа конкурентов' }; }
  const d = report?.decision;
  if (!d || !['write', 'update', 'defer', 'reject'].includes(d.action) || !nonempty(d.reason)) return { ok: false, reason: 'нет обоснованного решения после анализа конкурентов' };
  if (d.action !== 'write') return { ok: false, reason: `${d.action}: ${d.reason}` };
  if (!nonempty(d.customerValue) || !nonempty(d.advantage) || !Array.isArray(d.evidenceUrls) || !d.evidenceUrls.length) return { ok: false, reason: 'не объяснены польза клиенту и преимущество статьи на основе выдачи' };
  let competitors;
  try { competitors = JSON.parse(fs.readFileSync(path.join(workDir, 'competitors.json'), 'utf8')); } catch { /* missing evidence blocks writing */ }
  const urls = new Set((competitors?.pages || []).map(p => p.url));
  if (d.evidenceUrls.some(u => !urls.has(u))) return { ok: false, reason: 'решение ссылается на конкурентов, которых не удалось прочитать' };
  if (report.ownPageConflict) return { ok: false, reason: 'есть конфликт с нашей страницей: сначала рассмотреть обновление' };
  return { ok: true, decision: d };
}
function skipCompetitors(workDir, query) {
  const skipped = 'Competitor analysis disabled. Use our customers, product and primary factual sources. Do not infer missing competitor research.';
  const serp = { query, skipped, yandex: { results: [] }, google: { results: [], questions: [] }, medianWords: 0, texts: [] };
  // Replace stale research on resume too; no old competitor verdict should guide a new run in this mode.
  for (const file of ['competition.json', 'gaps.json', 'serp-analysis.json']) fs.rmSync(path.join(workDir, file), { force: true });
  fs.rmSync(path.join(workDir, 'top'), { recursive: true, force: true });
  fs.writeFileSync(path.join(workDir, 'competitors.json'), JSON.stringify({ query, skipped, pages: [] }));
  fs.writeFileSync(path.join(workDir, 'competitors.md'), skipped);
  fs.writeFileSync(path.join(workDir, 'serp.json'), JSON.stringify(serp));
  return serp;
}
module.exports = { audienceSeeds, writingDecision, skipCompetitors };
