'use strict';
// Карта болей и интересов читателя (методика seo-machine): что читатели пытаются сделать, где застревают,
// их слова с адресами, цифры, которые выдерживают проверку, и цифры, которые не держатся.
// Строит агент pain-map раз в 90 дней (на приложение и язык), код проверяет карту и запрещает статьям
// цитировать цифры, которые не держатся. Стратег берёт из карты форматы, автор — слова читателей.
const fs = require('fs');
const path = require('path');
const state = require('./state');
const { extractNumbers, sentences } = require('./text');
const { norm } = require('./ledger');

const MAX_AGE_DAYS = 90;
const dir = (appName, locale = 'ru') => state.dir(appName, 'pain-map', locale);

const host = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

function read(appName, locale = 'ru') {
  const f = path.join(dir(appName, locale), 'pain-map.json');
  if (!fs.existsSync(f)) return null;
  try {
    const map = JSON.parse(fs.readFileSync(f, 'utf8'));
    return { ...map, ageDays: (Date.now() - fs.statSync(f).mtimeMs) / 864e5 };
  } catch {
    return null;
  }
}

// Планки seo-machine (research.mjs check-map): 6+ линий по 3+ источника, 10+ разных адресов,
// 8+ дословных цитат с адресом из 5+ источников, цифры с уровнем, раздел «не держатся» есть всегда.
// sources — Map url → { ok, text } (verifyLedger): цитата, которой нет на открывшейся странице, — выдумана.
function check(map, sources = new Map()) {
  const problems = [];
  if (!map) return ['карты нет'];
  const threads = Array.isArray(map.threads) ? map.threads : [];
  if (threads.length < 6) problems.push(`линий исследования ${threads.length}, нужно от 6`);
  threads.filter((t) => new Set(t.sources || []).size < 3).forEach((t) => problems.push(`в линии «${t.name}» меньше 3 источников`));
  const urls = new Set([...threads.flatMap((t) => t.sources || []), ...(map.quotes || []).map((q) => q.url)].filter(Boolean));
  if (urls.size < 10) problems.push(`разных источников ${urls.size}, нужно от 10`);
  const quotes = (map.quotes || []).filter((q) => q && q.text && q.url);
  if (quotes.length < 8) problems.push(`цитат читателей с адресом ${quotes.length}, нужно от 8`);
  if (new Set(quotes.map((q) => q.url)).size < 5) problems.push('цитаты должны быть минимум из 5 разных источников');
  for (const q of quotes) {
    const s = sources.get(q.url);
    if (s && s.ok && !s.text.replace(/\s+/g, '').includes(norm(q.text).split('…')[0].replace(/\s+/g, '').slice(0, 120))) {
      problems.push(`цитаты «${String(q.text).slice(0, 60)}…» нет на ${q.url} — переписать дословно или убрать`);
    }
  }
  const hold = Array.isArray(map.numbersHold) ? map.numbersHold : null;
  if (!hold || !hold.length) problems.push('нет цифр, которые выдерживают проверку');
  else hold.filter((n) => !n.level).forEach((n) => problems.push(`у цифры «${n.claim}» нет уровня (замерено / платформа / самоотчёт / вендор)`));
  if (!Array.isArray(map.numbersBad)) problems.push('нет раздела «цифры, которые не держатся» (пустой список — можно, отсутствие — нет)');
  if (!Array.isArray(map.formats) || !map.formats.length) problems.push('нет форматов: какой тип страницы отвечает на какую боль');
  return problems;
}

// Слова утверждения длиной от 5 букв — по основе (первые 5 букв), чтобы ловить падежи.
const stems = (s) => [...new Set((String(s).toLowerCase().replace(/ё/g, 'е').match(/[a-zа-я]{5,}/g) || []).map((w) => w.slice(0, 5)))];

// Цифры, которые не держатся: блок, если в одном предложении статьи то же число и 2+ слова из утверждения.
// Число прописью проверку не обходит: так пишут, чтобы её обойти, — а читатель видит то же утверждение.
const bannedNumbers = {
  id: 'pain-map-banned-numbers',
  group: 'facts',
  run(a, ctx) {
    const bad = (ctx.painMap && ctx.painMap.numbersBad) || [];
    const locale = ctx.locale || 'ru';
    const out = [];
    for (const item of bad) {
      const values = new Set(extractNumbers(`${item.number || ''} ${item.claim || ''}`, { locale }).map((n) => n.value));
      const words = stems(String(item.claim || '').replace(/\d+/g, ''));
      if (!values.size || words.length < 2) continue;
      const hit = sentences(a.fullText).find((s) => {
        if (!extractNumbers(s, { locale }).some((n) => values.has(n.value))) return false;
        const st = new Set(stems(s));
        return words.filter((w) => st.has(w)).length >= 2;
      });
      if (hit) out.push({ severity: 'block', where: 'факты', message: `цифра из «не держатся» карты болей: «${item.claim}»${item.why ? ` (${item.why})` : ''} — убрать: «${hit.slice(0, 120)}»` });
    }
    return out;
  },
};

async function defaultBuilder(app, workDir, vars) {
  const { loadAgents, runAgents } = require('./agents');
  const agent = loadAgents(app.agentsDir).find((x) => x.id === 'pain-map');
  if (!agent) return { ok: false, reason: 'нет агента pain-map' };
  return (await runAgents([agent], { workDir, vars, runRole: require('./roles').runRole, concurrency: 1, disallowedTools: app.disallowedTools ? app.disallowedTools() : [] }))[0];
}

// Построить карту: агент пишет в черновую папку, код проверяет; принятая карта заменяет прежнюю.
async function build(app, { locale = 'ru', vars = {}, deps = {} } = {}) {
  const d = { runBuilder: defaultBuilder, fetchText: require('./ledger').defaultFetchText, ...deps };
  const target = dir(app.name, locale);
  const work = path.join(target, `work-${state.today()}`);
  fs.mkdirSync(work, { recursive: true });
  if (app.projectFiles) {
    for (const [name, src] of Object.entries(app.projectFiles)) if (fs.existsSync(src)) fs.copyFileSync(src, path.join(work, name));
  }
  const r = await d.runBuilder(app, work, { TODAY: state.today(), WORK: work, LOCALE: locale, ...vars });
  if (!r.ok) return { ok: false, problems: [`агент: ${r.reason}`], dir: work };
  let map = null;
  try {
    map = JSON.parse(fs.readFileSync(path.join(work, 'pain-map.json'), 'utf8'));
  } catch (e) {
    return { ok: false, problems: [`pain-map.json не читается: ${e.message}`], dir: work };
  }
  const urls = [...new Set((map.quotes || []).map((q) => q.url).filter(Boolean))];
  const sources = await require('./ledger').verifyLedger(urls.map((url) => ({ url })), d.fetchText);
  const problems = check(map, sources);
  if (problems.length) return { ok: false, problems, dir: work };
  for (const f of ['pain-map.json', 'pain-map.md']) if (fs.existsSync(path.join(work, f))) fs.copyFileSync(path.join(work, f), path.join(target, f));
  fs.rmSync(work, { recursive: true, force: true });
  return { ok: true, problems: [], map: read(app.name, locale), dir: target };
}

const stale = (appName, locale) => {
  const m = read(appName, locale);
  return !m || m.ageDays > MAX_AGE_DAYS;
};

// Копия карты в папку статьи (если есть). Статья без карты пишется, как раньше: карта не тормозит выпуск.
function attach(appName, locale, workDir) {
  const map = read(appName, locale);
  if (!map) return null;
  for (const f of ['pain-map.md', 'pain-map.json']) {
    const src = path.join(dir(appName, locale), f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(workDir, f));
  }
  return map;
}

module.exports = { read, check, build, stale, attach, bannedNumbers, dir, MAX_AGE_DAYS };
