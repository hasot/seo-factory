'use strict';
// Раздача вышедших статей на внешние площадки (реестр — platforms.json). Порядок:
// статья вышла → ждём индекса оригинала и waitDays (Яндекс не учитывает canonical на чужой домен —
// копия, вышедшая раньше, становится «оригиналом») → агент пишет свою версию под каждую площадку →
// код проверяет (длина, ссылка, метки, не дубль, нет чужих чисел) → API-площадки публикует код
// (первые approveFirst — после «да» человека), ручным — пакет и уведомление → живую страницу проверяем.
// Журнал — ~/.content-factory/<app>/distribution.json, темп — свой у каждой площадки.
const fs = require('fs');
const path = require('path');
const state = require('../state');
const { check } = require('./checks');
const pub = require('./publishers');

const REGISTRY = require('./platforms.json');
const FORMAT_RULES = {
  summary: 'Выжимка для ленты соцсети: 3–4 главных вывода статьи и одна сильная цифра из неё, в конце — ссылка дочитать. Без заголовков внутри, короткие абзацы.',
  adapted: 'Переработанная версия для блог-платформы: новый заголовок и вступление под аудиторию площадки, 2–3 главных раздела статьи своими словами (не все), другой угол подачи. В конце — «Полная версия: <ссылка>».',
};
// Выжимку пишет быстрая модель, переработку — сильная (алиасы Claude; для других CLI — runner.models).
const MODEL = { summary: 'haiku', adapted: 'sonnet' };
const COUNTED = new Set(['review', 'manual', 'published']);
const RECHECK_DAYS = [7, 14, 30];

const days = (from, to) => Math.floor((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${String(from).slice(0, 10)}T12:00:00Z`)) / 864e5);

function config(app) {
  const c = app.distribution || {};
  return { enabled: !!c.enabled, waitDays: c.waitDays ?? 7, maxWaitDays: c.maxWaitDays ?? 14, maxPerRun: c.maxPerRun ?? 3, approveFirst: c.approveFirst ?? 3, author: c.author || 'редакция проекта', notes: c.notes || '', platforms: c.platforms || {} };
}

// Площадки приложения: запись реестра + настройки проекта (account, auto, свои лимиты).
function platformsFor(app, registry = REGISTRY) {
  const cfg = config(app);
  return registry.platforms.filter((p) => cfg.platforms[p.id]).map((p) => ({ ...p, ...cfg.platforms[p.id] }));
}

const file = (app) => path.join(state.dir(app.name), 'distribution.json');
const load = (app) => (fs.existsSync(file(app)) ? JSON.parse(fs.readFileSync(file(app), 'utf8')) : { entries: [] });
const save = (app, d) => fs.writeFileSync(file(app), JSON.stringify(d, null, 2));
const paceFile = (app) => path.join(state.dir(app.name), 'pace.json');

// Вышедшие статьи, которые можно раздавать: старше waitDays и оригинал уже в индексе — Яндекса или Google
// (проверяет `factory inspect`). Не подтвердилось ни там, ни там за maxWaitDays — раздаём всё равно: IndexNow
// и переобход ушли в день публикации, а ждать Google, который не индексирует блог, можно вечно.
function dueArticles(app, today = state.today()) {
  const cfg = config(app);
  const pace = fs.existsSync(paceFile(app)) ? JSON.parse(fs.readFileSync(paceFile(app), 'utf8')) : { published: [] };
  const checked = !!app.gscSite || !!(app.crawl && app.crawl.site);
  const indexed = (p) => !!((p.inspection && p.inspection.indexed) || (p.yandex && p.yandex.indexed));
  return pace.published.filter((p) => p.url && days(p.date, today) >= cfg.waitDays && (!checked || indexed(p) || days(p.date, today) >= cfg.maxWaitDays)).map((p) => ({ id: p.id, url: p.url }));
}

// Темп площадки: perWeek за 7 дней, perMonth за 30 (считаются и неопубликованные пакеты — они уже в работе).
function paceOk(entries, platform, today) {
  const mine = entries.filter((e) => e.platform === platform.id && COUNTED.has(e.status));
  if (platform.perWeek && mine.filter((e) => days(e.createdAt, today) < 7).length >= platform.perWeek) return false;
  if (platform.perMonth && mine.filter((e) => days(e.createdAt, today) < 30).length >= platform.perMonth) return false;
  return true;
}

function withUtm(url, platform, slug) {
  if (platform.utm === false) return url;
  const u = new URL(url);
  u.searchParams.set('utm_source', platform.id);
  u.searchParams.set('utm_medium', 'distribution');
  u.searchParams.set('utm_campaign', slug);
  return u.toString();
}

function htmlText(html) {
  const main = (String(html).match(/<article[\s\S]*?<\/article>/i) || String(html).match(/<main[\s\S]*?<\/main>/i) || [String(html)])[0];
  return main.replace(/<(script|style|nav|header|footer)[\s\S]*?<\/\1>/gi, ' ').replace(/<\/(p|h\d|li|tr)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\n\s+/g, '\n').trim();
}

// Текст статьи: из опубликованного черновика (page.json → модель статьи), иначе со страницы сайта.
async function sourceOf(app, item, { fetchText } = {}) {
  const dir = path.join(state.dir('published', app.name), item.id);
  if (app.toArticle && fs.existsSync(path.join(dir, 'page.json'))) {
    const a = app.toArticle(dir);
    return { title: a.title, text: a.fullText };
  }
  const html = await (fetchText || require('../ledger').defaultFetchText)(item.url);
  const title = ((String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '').replace(/<[^>]+>/g, '').trim();
  return { title, text: htmlText(html) };
}

function writerAgent(app) {
  const { loadAgents } = require('../agents');
  return (app.agentsDir && loadAgents(app.agentsDir).find((a) => a.id === 'distribution-writer')) || loadAgents(__dirname).find((a) => a.id === 'distribution-writer');
}

async function defaultWriter({ app, workDir, vars, format }) {
  const { runAgents } = require('../agents');
  const agent = writerAgent(app);
  const [r] = await runAgents([{ ...agent, model: agent.model || MODEL[format] }], { workDir, vars, runRole: require('../roles').runRole, concurrency: 1, disallowedTools: app.disallowedTools ? app.disallowedTools() : [] });
  return r;
}

// Версия для площадки: агент пишет, код проверяет; одна попытка исправить по замечаниям.
async function generate(app, item, platform, source, { runWriter = defaultWriter, today = state.today() } = {}) {
  const cfg = config(app);
  const id = `${item.id}--${platform.id}`;
  const workDir = state.dir(app.name, 'distribution', 'work', id);
  const sourceFile = path.join(workDir, 'source.md');
  fs.writeFileSync(sourceFile, `# ${source.title}\n\n${source.text}\n`);
  const out = path.join(workDir, 'version.md');
  const link = withUtm(item.url, platform, item.id);
  let errors = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const vars = {
      TODAY: today, WORK: workDir, SOURCE: sourceFile, OUT: out, LINK: link,
      PLATFORM_NAME: platform.name, FORMAT: platform.format, FORMAT_RULES: FORMAT_RULES[platform.format],
      MIN_CHARS: platform.minChars || 0, MAX_CHARS: platform.maxChars, NOTES: platform.notes || platform.domain,
      AUTHOR: cfg.author, APP_NOTES: cfg.notes || '—',
      FIX: errors.length ? `\n## Прошлая версия не прошла проверку — исправь\n${errors.map((e) => `- ${e}`).join('\n')}` : '',
    };
    const r = await runWriter({ app, workDir, vars, format: platform.format });
    if (!r.ok) return { id, ok: false, errors: [`агент: ${r.reason}`] };
    if (!fs.existsSync(out)) return { id, ok: false, errors: ['агент не записал версию'] };
    const text = fs.readFileSync(out, 'utf8');
    const res = check(text, { platform, originalText: source.text, link });
    if (res.ok) return { id, ok: true, text, link, file: out, chars: res.chars, overlap: res.overlap };
    errors = res.errors;
  }
  return { id, ok: false, errors };
}

const approvedOn = (entries, platformId) => entries.filter((e) => e.platform === platformId && e.status === 'published').length;

// Можно ли публиковать без человека: площадка уже прошла approveFirst одобренных публикаций и не запрещена (auto: false).
function autoAllowed(cfg, entries, platform) {
  if (platform.auto === false) return false;
  if (platform.auto === true) return true;
  return approvedOn(entries, platform.id) >= cfg.approveFirst;
}

async function publishEntry(app, entry, platform, { env = pub.secrets(app), api = pub.API, fetchImpl } = {}) {
  const text = fs.readFileSync(entry.file, 'utf8');
  const url = await api[platform.id]({ text, link: entry.link, env, fetchImpl });
  entry.status = 'published';
  entry.publishedAt = state.today();
  entry.publicUrl = url;
  return url;
}

// Ежедневный проход: новые версии по темпу площадок + повторные проверки вышедших (7/14/30 дней).
async function run(app, opts = {}) {
  const { today = state.today(), dry = false, urls = [], notify = require('../notify').tg, fetchText, runWriter, env = pub.secrets(app), api = pub.API, fetchImpl } = opts;
  const cfg = config(app);
  const report = [];
  if (!cfg.enabled && !urls.length) return { report: [`${app.name}: раздача выключена (distribution.enabled)`], created: [] };
  const d = load(app);
  const platforms = platformsFor(app).filter((p) => p.status === 'active' && ['summary', 'adapted'].includes(p.format) && p.method !== 'mirror');
  const usable = platforms.filter((p) => {
    if (p.method === 'api') {
      const miss = pub.missingSecrets(p, env);
      if (miss.length) report.push(`${p.name}: нет ключей ${miss.join(', ')} — пропуск`);
      return !miss.length && pub.API[p.id];
    }
    if (p.account !== true) report.push(`${p.name}: аккаунт не отмечен (account: true) — пропуск`);
    return p.account === true;
  });
  const items = urls.length ? urls.map((u) => ({ id: new URL(u).pathname.split('/').filter(Boolean).pop(), url: u })) : dueArticles(app, today);
  const created = [];
  for (const item of items) {
    for (const p of usable) {
      if (created.length >= cfg.maxPerRun) break;
      if (d.entries.some((e) => e.article === item.id && e.platform === p.id && e.status !== 'failed')) continue;
      if (!paceOk(d.entries, p, today)) continue;
      if (dry) {
        report.push(`[dry] ${item.id} → ${p.name} (${p.format})`);
        created.push({ article: item.id, platform: p.id });
        continue;
      }
      let source;
      try {
        source = await sourceOf(app, item, { fetchText });
      } catch (e) {
        report.push(`${item.id}: не прочитать статью — ${e.message}`);
        break;
      }
      const g = await generate(app, item, p, source, { runWriter, today });
      const entry = { id: g.id, app: app.name, article: item.id, url: item.url, platform: p.id, format: p.format, createdAt: today, link: g.link, file: g.file, chars: g.chars, overlap: g.overlap };
      d.entries = d.entries.filter((e) => e.id !== g.id);
      d.entries.push(entry);
      created.push(entry);
      if (!g.ok) {
        entry.status = 'failed';
        entry.errors = g.errors;
        report.push(`❌ ${item.id} → ${p.name}: ${g.errors.join('; ')}`);
      } else if (p.method === 'api' && autoAllowed(cfg, d.entries, p)) {
        try {
          const url = await publishEntry(app, entry, p, { env, api, fetchImpl });
          report.push(`✅ ${item.id} → ${p.name}: ${url || 'опубликовано'}`);
        } catch (e) {
          entry.status = 'failed';
          entry.errors = [e.message];
          report.push(`❌ ${item.id} → ${p.name}: ${e.message}`);
        }
      } else if (p.method === 'api') {
        entry.status = 'review';
        report.push(`👀 ${item.id} → ${p.name}: версия ждёт «да» (${approvedOn(d.entries, p.id)}/${cfg.approveFirst} до автопилота)\n${entry.file}\nfactory distribution ${app.name} approve ${entry.id}`);
      } else {
        entry.status = 'manual';
        entry.pack = pub.pack({ dir: state.dir(app.name, 'distribution', 'packs'), entry, platform: p, text: g.text });
        report.push(`📦 ${item.id} → ${p.name}: пакет для ручной публикации ${entry.pack}`);
      }
      save(app, d);
    }
  }
  const rechecks = dry ? [] : await recheck(app, d, { today, fetchImpl });
  report.push(...rechecks);
  save(app, d);
  // В Telegram — только когда что-то произошло; пропуски площадок без ключей видны в логе и в `distribution <app>`.
  if (!dry && (created.length || rechecks.length)) await notify(`📤 ${app.name}: раздача\n${report.join('\n')}`);
  return { report, created };
}

// Вышедшие версии: живы ли страницы и ссылка на оригинал на 7, 14 и 30 день.
async function recheck(app, d, { today = state.today(), fetchImpl } = {}) {
  const out = [];
  for (const e of d.entries.filter((x) => x.status === 'published' && x.publicUrl && x.publishedAt)) {
    const age = days(e.publishedAt, today);
    const doneDays = new Set((e.checks || []).map((c) => c.day));
    const day = RECHECK_DAYS.filter((n) => age >= n && !doneDays.has(n)).pop();
    if (!day) continue;
    const v = await pub.verify(e.publicUrl, e.url, fetchImpl ? { fetchImpl } : {});
    e.checks = [...(e.checks || []), { day, at: today, ...v }];
    if (!v.ok) out.push(`⚠️ ${e.id} (день ${day}): ${v.errors.join('; ')} — ${e.publicUrl}`);
  }
  return out;
}

function find(d, id) {
  const e = d.entries.find((x) => x.id === id);
  if (!e) throw new Error(`нет записи ${id} (factory distribution <app> — список)`);
  return e;
}

async function approve(app, id, deps = {}) {
  const d = load(app);
  const e = find(d, id);
  if (e.status !== 'review') throw new Error(`${id}: статус ${e.status}, одобрять нечего`);
  const p = platformsFor(app).find((x) => x.id === e.platform);
  const url = await publishEntry(app, e, p, deps);
  save(app, d);
  return url;
}

// Ручная площадка опубликована человеком: записать адрес и сразу проверить страницу.
async function done(app, id, publicUrl, { fetchImpl } = {}) {
  const d = load(app);
  const e = find(d, id);
  e.status = 'published';
  e.publishedAt = state.today();
  e.publicUrl = publicUrl;
  const v = await pub.verify(publicUrl, e.url, fetchImpl ? { fetchImpl } : {});
  e.checks = [{ day: 0, at: e.publishedAt, ...v }];
  save(app, d);
  return v;
}

function reject(app, id, why = '') {
  const d = load(app);
  const e = find(d, id);
  e.status = 'rejected';
  e.why = why;
  save(app, d);
}

// Сводка: площадки проекта и их состояние, записи журнала по статусам.
function summary(app, { env = pub.secrets(app) } = {}) {
  const d = load(app);
  const lines = [];
  for (const p of platformsFor(app)) {
    const mine = d.entries.filter((e) => e.platform === p.id);
    const ready = p.status !== 'active' ? `правила не подтверждены (${p.status})` : p.method === 'mirror' ? `копирует ${p.via}` : p.method === 'api' ? (pub.missingSecrets(p, env).length ? `нет ключей ${pub.missingSecrets(p, env).join(', ')}` : 'ключи есть') : p.account === true ? 'аккаунт есть' : 'нет аккаунта';
    lines.push(`${p.name} [${p.format}, ${p.method}] — ${ready}; вышло ${mine.filter((e) => e.status === 'published').length}, ждут ${mine.filter((e) => ['review', 'manual'].includes(e.status)).length}, ошибок ${mine.filter((e) => e.status === 'failed').length}`);
  }
  const waiting = d.entries.filter((e) => ['review', 'manual'].includes(e.status));
  if (waiting.length) lines.push('', 'Ждут человека:', ...waiting.map((e) => `  ${e.id} — ${e.status === 'review' ? 'одобрить' : `опубликовать вручную: ${e.pack}`}`));
  return lines;
}

module.exports = { run, approve, done, reject, summary, generate, dueArticles, paceOk, withUtm, platformsFor, config, autoAllowed, htmlText, recheck, REGISTRY };
