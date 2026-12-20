'use strict';
// Customer evidence and the article's route to a useful product action. No model calls.
const fs = require('fs');
const path = require('path');
const state = require('./state');
const KINDS = new Set(['interview', 'support', 'review', 'sales', 'analytics']);
const ARTIFACTS = new Set(['checklist', 'template', 'worked-example', 'decision-table']);
const METRICS = new Set(['qualified_lead', 'product_activation', 'purchase', 'paid_subscription']);
const text = s => typeof s === 'string' && s.trim().length > 0;
const list = x => Array.isArray(x) ? x : [];
const localPath = s => typeof s === 'string' && /^\/(?!\/)/.test(s) && !/[\\?#]/.test(s) ? s.replace(/\/$/, '') || '/' : null;

function evidence(app) {
  const file = path.join(state.base(), app.name, 'customer-evidence.json');
  if (!fs.existsSync(file)) return { records: [] };
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(data.records)) throw new Error('customer-evidence.json: нужен массив records');
  const ids = new Set();
  const records = data.records.map(r => {
    if (!r || !text(r.id) || ids.has(r.id) || !KINDS.has(r.kind) || !text(r.observation) || !text(r.source)) throw new Error('customer-evidence.json: нужны уникальный id, kind, observation и source');
    ids.add(r.id);
    // Only the documented, anonymized evidence fields are shared with the writer.
    return { id: r.id, kind: r.kind, observation: r.observation, source: r.source, ...(text(r.observedAt) ? { observedAt: r.observedAt } : {}) };
  });
  return { records };
}

function mapProblems(map, records = []) {
  const s = map.customerStrategy;
  if (!s) return []; // Old maps remain readable; article checks explain the missing analysis.
  if (s.version !== 1) return ['customerStrategy.version должен быть 1'];
  const out = [], ids = new Set(), known = new Set(records.map(r => r.id));
  if (!list(s.segments).length) out.push('нет клиентских сегментов');
  for (const seg of list(s.segments)) {
    if (!seg || !text(seg.id) || ids.has(seg.id)) { out.push('нет уникального id сегмента'); continue; }
    ids.add(seg.id);
    if (![seg.job, seg.trigger, seg.desiredOutcome].every(text) || !list(seg.objections).some(text)) out.push(`${seg.id}: нужны задача, повод поиска, результат и возражения`);
    if (!['observed', 'hypothesis'].includes(seg.confidence)) out.push(`${seg.id}: нужна confidence observed/hypothesis`);
    if (seg.confidence === 'observed' && !list(seg.evidenceIds).length) out.push(`${seg.id}: observed без клиентских данных`);
    if (list(seg.evidenceIds).some(id => !known.has(id))) out.push(`${seg.id}: неизвестный источник клиентских данных`);
  }
  const paths = new Set(list(map.allPaths).map(localPath).filter(Boolean));
  const offers = new Set();
  for (const offer of list(s.offers)) {
    if (!offer || !text(offer.id) || offers.has(offer.id)) { out.push('нет уникального id предложения'); continue; }
    offers.add(offer.id);
    if (!paths.has(localPath(offer.path))) out.push(`${offer.id}: посадочная не найдена в карте сайта`);
    if (![offer.value, offer.nextStep].every(text)) out.push(`${offer.id}: нужны ценность предложения и действие клиента`);
  }
  return out;
}

function planProblems(topic, map) {
  if (topic.lane === 'B') return []; // A trust article must not be forced into a sale.
  if (!map?.customerStrategy) return topic.conversion ? ['сначала обновите анализ клиентов: factory analyze'] : [];
  const invalid = mapProblems(map, list(map.customerEvidence));
  if (invalid.length) return invalid;
  const c = topic.conversion, s = map.customerStrategy;
  if (!c || typeof c !== 'object') return ['нет плана статьи для клиента (conversion)'];
  const out = [];
  const segment = list(s.segments).find(x => x.id === c.segmentId);
  const offer = list(s.offers).find(x => x.id === c.offerId);
  if (!segment) out.push('неизвестный клиентский сегмент');
  if (!offer) out.push('нет подходящей коммерческой страницы; подготовьте предложение до статьи');
  if (!text(c.objection) || !list(segment?.objections).includes(c.objection)) out.push('возражение не взято из анализа выбранного клиента');
  if (!ARTIFACTS.has(c.artifact?.type) || !text(c.artifact?.heading)) out.push('нужен полезный материал: тип и заголовок');
  if (!text(c.nextStep?.label) || !localPath(c.nextStep?.href) || localPath(c.nextStep.href) !== localPath(offer?.path) || !list(map.allPaths).some(p => localPath(p) === localPath(c.nextStep?.href))) out.push('следующий шаг должен вести на существующую страницу предложения');
  if (!METRICS.has(c.metric)) out.push('укажите результат: qualified_lead/product_activation/purchase/paid_subscription');
  return out;
}

function attach(topic, map, workDir) {
  const file = path.join(workDir, 'customer-brief.json');
  if (!map?.customerStrategy || !topic.conversion || topic.lane === 'B') {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    return;
  }
  const segment = list(map.customerStrategy.segments).find(s => s.id === topic.conversion.segmentId);
  const offer = list(map.customerStrategy.offers).find(o => o.id === topic.conversion.offerId);
  fs.writeFileSync(file, JSON.stringify({ segment, offer, conversion: topic.conversion, evidence: list(map.customerEvidence).filter(r => list(segment?.evidenceIds).includes(r.id)), note: 'Internal planning only. Do not publish evidence records or sources. Hypotheses are not customer research results.' }, null, 2));
}

const check = {
  id: 'customer-conversion', group: 'conversion',
  run(article, ctx) {
    if (ctx.topic?.lane === 'B') return [];
    const problem = (message, severity = 'block') => ({ severity, where: 'путь клиента', message });
    const errors = planProblems(ctx.topic || {}, ctx.project);
    if (errors.length) return errors.map(x => problem(x));
    if (!ctx.project?.customerStrategy) return [problem('нет анализа наших клиентов: обновите карту проекта; портреты без данных остаются гипотезами', 'warn')];
    const c = ctx.topic.conversion, out = [];
    const hrefs = article.links.map(l => l.href);
    if (article.cta?.href) hrefs.push(article.cta.href);
    const localePage = ctx.page?.locales?.[ctx.locale || 'ru'];
    if (localePage?.cta?.href) hrefs.push(localePage.cta.href);
    const target = localPath(c.nextStep.href);
    const matches = hrefs.some(h => {
      try { const u = new URL(h, ctx.app.site); return u.origin === new URL(ctx.app.site).origin && localPath(u.pathname) === target; } catch { return false; }
    });
    if (!matches) out.push(problem(`нет следующего шага на ${c.nextStep.href}`));
    const blocks = article.blocks || [];
    const start = blocks.findIndex(b => ['h2', 'h3'].includes(b.t) && (b.text || b.html) === c.artifact.heading);
    const end = start < 0 ? 0 : blocks.findIndex((b, i) => i > start && ['h2', 'h3'].includes(b.t));
    const section = start < 0 ? [] : blocks.slice(start + 1, end < 0 ? undefined : end);
    const useful = c.artifact.type === 'checklist' ? section.some(b => ['ul', 'ol'].includes(b.t) && list(b.items).filter(text).length >= 3)
      : c.artifact.type === 'decision-table' ? section.some(b => b.t === 'table' && list(b.rows).length >= 2)
        : section.some(b => ['p', 'note'].includes(b.t) && String(b.text || b.html || '').trim().length >= 80);
    if (!useful) out.push(problem(`обещанный ${c.artifact.type} отсутствует или пуст в разделе «${c.artifact.heading}»`));
    return out;
  },
};
module.exports = { evidence, mapProblems, planProblems, attach, check };
