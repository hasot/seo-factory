'use strict';
// План тем приложения: apps/<app>/topics.json. proposed → approved (утвердил Дмитрий) → published | rejected.
const fs = require('fs');
const { coverage } = require('./checks/util');
const { pickDuplicate } = require('./checks/topic');

const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
const DE = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
const slugify = (s) => String(s).toLowerCase().split('').map((c) => TRANSLIT[c] ?? DE[c] ?? c).join('').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').split('-').slice(0, 6).join('-');

const load = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const save = (file, data) => fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);

function addProposed(file, clusters, existingPages = [], { locale = null } = {}) {
  const data = load(file);
  const added = [];
  for (const c of clusters) {
    if (/[⋅·•]|^(алиса|yandex gpt|нейро)\b/i.test(c.main)) continue; // служебные подсказки поисковика, не запросы людей
    const tid = locale && locale !== 'ru' ? `${locale}-${slugify(c.main)}` : slugify(c.main);
    const known = data.topics.some((t) => t.id === tid || coverage(c.main, `${t.mainQuery || ''} ${t.query || ''} ${t.topic || ''}`) === 1);
    if (known || pickDuplicate(existingPages, c.main)) continue;
    const t = { id: tid, ...(locale ? { locale } : {}), kind: 'list', mainQuery: c.main, phrases: (c.queries || []).slice(0, 20), wordstat: c.wordstat ?? null, quickWin: !!c.quickWin, quickWinEngine: c.quickWinEngine || null, quickWinPosition: c.quickWinPosition ?? c.gscPosition ?? null, impressions: c.impressions || 0, gscPage: c.gscPage || null, status: 'proposed', addedAt: new Date().toISOString().slice(0, 10) };
    data.topics.push(t);
    added.push(t);
  }
  save(file, data);
  return added;
}

function setStatus(file, id, status) {
  const data = load(file);
  const t = data.topics.find((x) => x.id === id);
  if (!t) throw new Error(`нет темы ${id}`);
  if (t.status === 'published' && status !== 'published') throw new Error(`тема ${id} уже published`);
  t.status = status;
  save(file, data);
  return t;
}

// Следующая тема: утверждённая, у которой меньше неудачных попыток (свежие — раньше проваленных).
const inLocale = (t, locale) => !locale || (t.locale || 'ru') === locale;
const nextApproved = (file, { locale } = {}) => load(file).topics.filter((t) => t.status === 'approved' && inLocale(t, locale)).sort((a, b) => (a.attempts || 0) - (b.attempts || 0))[0] || null;

// После запуска: черновик → drafted (больше не берём); отбраковка → попытка, после двух — failed.
function afterRun(file, id, status) {
  const data = load(file);
  const t = data.topics.find((x) => x.id === id);
  if (!t) return null;
  if (status === 'draft') t.status = 'drafted';
  if (status === 'rejected') {
    t.attempts = (t.attempts || 0) + 1;
    if (t.attempts >= 2) t.status = 'failed';
  }
  save(file, data);
  return t;
}

// Совет стратега: приоритет, ценность, сложность, действие. Статус не меняем — решает Дмитрий.
function applyStrategy(file, strategy) {
  const data = load(file);
  for (const s of strategy || []) {
    const t = data.topics.find((x) => x.id === s.id);
    if (!t) continue;
    t.priority = Number(s.priority) || null;
    // Линия (seo-machine): A — продукт честный следующий шаг читателя, B — страница зарабатывает доверие без продажи.
    if (/^[AB]$/i.test(String(s.lane || '').trim())) t.lane = String(s.lane).trim().toUpperCase();
    // Формат из карты болей: какой тип страницы отвечает на боль читателя (калькулятор, чек-лист, сравнение…).
    if (s.format) t.format = String(s.format);
    if (s.conversion && typeof s.conversion === 'object' && !Array.isArray(s.conversion)) t.conversion = JSON.parse(JSON.stringify(s.conversion));
    t.strategy = { action: s.action || null, value: s.value || '', difficulty: s.difficulty ?? null, why: s.why || '' };
  }
  save(file, data);
  return data.topics;
}

// Автопилот: нет утверждённых тем — берём лучшую предложенную. Стратег отклонил или советует обновить
// существующую страницу — пропускаем. Порядок: приоритет стратега, быстрая победа, показы сайта.
// heldFormats — форматы на паузе (core/indexing.js: первая страница формата 28 дней не в индексе).
function autoPick(file, { locale, heldFormats = new Set(), project = null } = {}) {
  const data = load(file);
  const ok = (t) => !require('./customer-strategy').planProblems(t, project).length && t.status === 'proposed' && inLocale(t, locale) && !(t.strategy && /^(reject|update)/.test(String(t.strategy.action || ''))) && !(t.format && heldFormats.has(t.format));
  const score = (t) => [t.priority || 0, t.quickWin ? 1 : 0, t.impressions || 0, t.wordstat || 0];
  const best = data.topics.filter(ok).sort((a, b) => {
    const x = score(a);
    const y = score(b);
    for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return y[i] - x[i];
    return 0;
  })[0];
  if (!best) return null;
  best.status = 'approved';
  best.approvedBy = 'autopilot';
  save(file, data);
  return best;
}

module.exports = { load, addProposed, setStatus, nextApproved, afterRun, applyStrategy, autoPick, slugify };
