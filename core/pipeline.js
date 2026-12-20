'use strict';
// Конвейер одной статьи: выдача → исследователь → автор → (проверки ↔ редактор, до 3 кругов) → черновик.
// Решение «годно/нет» принимает код (проверки + серверная проверка приложения), не роль.
const fs = require('fs');
const path = require('path');
const state = require('./state');
const { NeedHuman } = require('./browser');
const { runChecks, formatReport } = require('./checks');
const { verifyLedger } = require('./ledger');
const { words } = require('./text');

const MAX_ROUNDS = 3;

function readJson(dir, name, fallback) {
  const f = path.join(dir, name);
  if (!fs.existsSync(f)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return fallback;
  }
}

// Битый JSON от роли — не падение запуска, а замечание редактору.
function parseError(dir, name) {
  const f = path.join(dir, name);
  if (!fs.existsSync(f)) return `${name} нет`;
  try {
    JSON.parse(fs.readFileSync(f, 'utf8'));
    return null;
  } catch (e) {
    return `${name} не парсится (${e.message}) — переписать файл целиком валидным JSON`;
  }
}

function lock(appName) {
  const f = path.join(state.dir('locks'), `${appName}.lock`);
  if (fs.existsSync(f)) {
    const pid = Number(fs.readFileSync(f, 'utf8'));
    try {
      process.kill(pid, 0);
      return null;
    } catch {
      /* процесс умер — лок протух */
    }
  }
  fs.writeFileSync(f, String(process.pid));
  return () => fs.rmSync(f, { force: true });
}

function defaultDeps() {
  return {
    runRole: require('./roles').runRole,
    serpTop: require('./serp').top,
    fetchText: require('./ledger').defaultFetchText,
    notify: require('./notify').tg,
  };
}

// Выдача и анализ конкурентов: что пишут на первых местах Яндекса. Для каждой статьи топ-10 —
// основной текст (top/N.txt), заголовки, объём, таблицы, FAQ → competitors.json / competitors.md.
// Медиана объёма и тексты нужны проверкам объёма и уникальности.
const DDG_REGION = { ru: 'ru-ru', en: 'us-en', es: 'es-es', de: 'de-de', fr: 'fr-fr' };

async function gatherSerp(query, workDir, d, { locale = 'ru' } = {}) {
  const { analyze, summary } = require('./competitors');
  const ddg = d.ddgTop || require('./serp').ddgTop;
  // Капча — не обходим: берём конкурентов из DuckDuckGo и помечаем источник.
  // Россия — Яндекс (API → браузер → DuckDuckGo при капче); другие рынки — DuckDuckGo своего региона.
  let yandex;
  if (locale === 'ru') {
    try {
      yandex = await d.serpTop(query, 'yandex');
    } catch (e) {
      if (!(e instanceof NeedHuman)) throw e;
      yandex = { ...(await ddg(query, DDG_REGION[locale] || 'ru-ru')), source: 'ddg', note: `Яндекс требует капчу (${e.reason}) — конкуренты из DuckDuckGo` };
    }
  } else {
    yandex = { ...(await ddg(query, DDG_REGION[locale] || 'us-en')), source: 'ddg', note: `рынок ${locale}: адреса топа из DuckDuckGo (${DDG_REGION[locale]}), Google прячет ссылки` };
  }
  let google;
  try {
    google = await d.serpTop(query, 'google', { locale });
  } catch (e) {
    if (!(e instanceof NeedHuman)) throw e;
    google = { results: [], questions: [], skipped: e.reason };
  }
  const topDir = path.join(workDir, 'top');
  fs.mkdirSync(topDir, { recursive: true });
  const pages = [];
  for (const [i, r] of (yandex.results || []).slice(0, 10).entries()) {
    try {
      const c = analyze(await d.fetchText(r.url), r.url);
      if (c.words < 40) continue; // заглушка, капча или пустая страница
      pages.push(c);
      const outline = c.headings.map((h) => `${h.level === 3 ? '  ' : ''}- ${h.text}`).join('\n');
      fs.writeFileSync(path.join(topDir, `${i + 1}.txt`), `${r.url}\n${c.h1 || c.title}\n\nЗаголовки:\n${outline}\n\nТекст:\n${c.text.slice(0, 60000)}`);
    } catch {
      /* страница не открылась — исследователь возьмёт её сам или обойдётся */
    }
  }
  const sum = summary(pages);
  const googleMd = ['', '## Google: заголовки топа', ...(google.results || []).map((r) => `- ${r.title} (${r.site})`), '', '## Google: «Похожие вопросы»', ...(google.questions || []).map((q) => `- ${q}`)];
  fs.writeFileSync(path.join(workDir, 'competitors.json'), JSON.stringify({ query, medianWords: sum.medianWords, pages: pages.map(({ text, ...rest }) => rest) }, null, 2));
  const srcNote = yandex.source === 'ddg' ? `\n> Источник выдачи: DuckDuckGo (${yandex.kl}) — ${yandex.note}.\n` : '';
  const gNote = google.skipped ? `\n> Google пропущен: ${google.skipped}.\n` : '';
  fs.writeFileSync(path.join(workDir, 'competitors.md'), `${sum.markdown}\n${srcNote}${gNote}${googleMd.join('\n')}\n`);
  const serp = { query, yandex, google, medianWords: sum.medianWords };
  fs.writeFileSync(path.join(workDir, 'serp.json'), JSON.stringify(serp, null, 2));
  return { ...serp, texts: pages.map((p) => p.text) };
}

// Проверки кода по текущему page.json: общие + приложения + серверная проверка без публикации.
async function codeReport(app, workDir, base, serp, d) {
  const checks = [...(app.coreChecks || require('./checks/all')), ...(app.checks || [])];
  const brief = readJson(workDir, 'brief.json', {});
  const ledger = readJson(workDir, 'ledger.json', []);
  const sources = await verifyLedger(ledger, d.fetchText);
  const llmsFile = path.join(workDir, 'llms.txt');
  const llms = fs.existsSync(llmsFile) ? fs.readFileSync(llmsFile, 'utf8') : '';
  const ctx = { ...base, app, workDir, brief, ledger, sources, serp, llms, topic: readJson(workDir, 'topic.json', {}), ledgerAtResearch: readJson(workDir, 'ledger.research.json', []), input: readJson(workDir, 'input.json', null), page: readJson(workDir, 'page.json', {}) };
  const broken = parseError(workDir, 'page.json');
  let article = null;
  try {
    article = broken ? null : app.toArticle(workDir);
  } catch {
    article = null;
  }
  if (!article) return { total: checks.length, passed: 0, blocks: [{ id: 'page-json', severity: 'block', where: 'page.json', message: broken || 'страницу не удалось разобрать' }], warns: [], ok: false };
  const report = runChecks(article, ctx, checks);
  const server = await app.validate(workDir);
  if (!server.ok) {
    report.blocks.push(...server.errors.map((e) => ({ id: 'server', severity: 'block', where: 'сервер', message: e })));
    report.ok = false;
    report.passed = Math.max(0, report.passed - 1);
  }
  return report;
}

// Вариант заголовка и вступления, выбранный судьёй, переносится в page.json.
function applyVariant(workDir) {
  const variants = readJson(workDir, 'variants.json', null);
  const choice = readJson(workDir, 'variant-choice.json', null);
  if (!Array.isArray(variants) || !choice || variants[choice.index] == null) return null;
  const page = readJson(workDir, 'page.json', null);
  if (!page) return null;
  const v = variants[choice.index];
  for (const k of ['title', 'seoTitle', 'seoDescription', 'lead']) if (v[k]) page[k] = v[k];
  fs.writeFileSync(path.join(workDir, 'page.json'), JSON.stringify(page, null, 2));
  return { index: choice.index, why: choice.why || '' };
}

// Отдел агентов: цепочка до письма → автор → судья вариантов → визуал → панель с кругами правок.
async function agentFlow({ app, topic, workDir, base, serp, vars, d, query, resume = false }) {
  const { loadAgents, runAgents, parseReview } = require('./agents');
  const panelLib = require('./panel');
  const P = app.pipeline;
  const agents = new Map(loadAgents(app.agentsDir).map((a) => [a.id, a]));
  const get = (id) => {
    if (!agents.has(id)) throw new Error(`нет агента ${id} в ${app.agentsDir}`);
    return agents.get(id);
  };
  const disallowedTools = app.disallowedTools ? app.disallowedTools() : [];
  const budget = P.maxSessions || 30;
  let sessions = 0;
  const notes = [];
  const run = async (ids, extra = {}) => {
    sessions += ids.length;
    if (sessions > budget) throw Object.assign(new Error(`бюджет: больше ${budget} сессий ИИ на статью`), { budget: true });
    const res = await runAgents(ids.map(get), { workDir, vars, runRole: d.runRole, concurrency: P.concurrency || 3, disallowedTools, extraVars: () => extra });
    // Лимит Claude: дальше круги впустую — ставим статью на паузу, продолжим через --resume.
    if (res.some((r) => r.reason === 'claude-limit')) throw Object.assign(new Error('лимит Claude'), { claudeLimit: true });
    return res;
  };
  const reject = async (reason, extra = {}) => {
    await d.notify(`❌ ${app.name}: «${query}» — ${reason}`);
    return { status: 'rejected', reason, rounds: 0, ...extra };
  };

  try {
    // Продолжение прогона: агент, чей вывод уже есть, не запускается заново.
    const done = (id) => resume && get(id).output && fs.existsSync(path.join(workDir, get(id).output));
    const analyzeCompetitors = P.competitorAnalysis !== false;
    const pre = analyzeCompetitors ? P.pre : P.pre.filter(id => !['serp-analyst', 'competition-analyst', 'gap-analyst'].includes(id));
    if (analyzeCompetitors && P.topicDecision && !P.pre.includes('competition-analyst')) return reject('нет этапа решения по конкурентам');
    for (const id of pre) {
      if (done(id)) {
        if (P.topicDecision && id === 'competition-analyst') {
          const decision = require('./topic-planning').writingDecision(workDir);
          if (!decision.ok) return reject(decision.reason);
        }
        continue;
      }
      const [r] = await run([id]);
      if (!r.ok) {
        if (get(id).required) return reject(`${id}: ${r.reason}`);
        notes.push(`${id} не справился: ${r.reason}`);
      }
      if (P.topicDecision && id === 'competition-analyst') {
        if (!r.ok) return reject(`анализ конкурентов: ${r.reason}`);
        const decision = require('./topic-planning').writingDecision(workDir);
        if (!decision.ok) return reject(decision.reason);
      }
    }
    if (fs.existsSync(path.join(workDir, 'ledger.json'))) fs.copyFileSync(path.join(workDir, 'ledger.json'), path.join(workDir, 'ledger.research.json'));

    const writerId = agents.has(`${P.writer}-${topic.kind}`) ? `${P.writer}-${topic.kind}` : P.writer;
    if (!(resume && fs.existsSync(path.join(workDir, 'page.json')))) {
      const [w] = await run([writerId]);
      if (!w.ok) return reject(`автор: ${w.reason}`);
    }
    // Иллюстратор: картинки по плану автора (images.json) — отдельной короткой сессией с Higgsfield,
    // чтобы описания его инструментов (~180 тыс. токенов) не ехали в каждом ходе автора.
    const illDone = path.join(workDir, '.illustrator-done');
    if (P.illustrator && agents.has(P.illustrator) && fs.existsSync(path.join(workDir, 'images.json')) && !(resume && fs.existsSync(illDone))) {
      const [il] = await run([P.illustrator]);
      if (!il.ok) notes.push(`иллюстратор: ${il.reason}`);
      else fs.writeFileSync(illDone, '');
    }
    let variant = null;
    if (P.judge && agents.has(P.judge) && fs.existsSync(path.join(workDir, 'variants.json')) && !(resume && fs.existsSync(path.join(workDir, 'variant-choice.json')))) {
      const [j] = await run([P.judge]);
      if (j.ok) variant = applyVariant(workDir);
    }
    const visualDone = path.join(workDir, '.visual-done');
    if (P.visual && agents.has(P.visual) && !(resume && (fs.existsSync(visualDone) || fs.existsSync(path.join(workDir, `${P.visual}.log`))))) {
      const [v] = await run([P.visual]);
      if (!v.ok) notes.push(`visual не справился: ${v.reason}`);
      fs.writeFileSync(visualDone, '');
    }

    // Продолжение: прошлые отзывы панели — в сторону, круги начинаются заново по текущим правилам.
    if (resume && fs.existsSync(path.join(workDir, 'reviews'))) fs.renameSync(path.join(workDir, 'reviews'), path.join(workDir, `reviews.prev-${Date.now()}`));
    fs.mkdirSync(path.join(workDir, 'reviews'), { recursive: true });
    const reviews = new Map();
    let responses = {};
    let rounds = 0;
    let report;
    let gate;
    for (let round = 1; ; round += 1) {
      report = await codeReport(app, workDir, base, serp, d);
      fs.writeFileSync(path.join(workDir, 'report.md'), formatReport(report));
      const ids = round === 1
        ? P.panel
        : P.panel.filter((id) => id === 'critic' || id === 'auditor' || !reviews.has(id) || reviews.get(id).verdict === 'error' || reviews.get(id).issues.some((i) => i.status !== 'resolved'));
      if (round > 1) fs.writeFileSync(path.join(workDir, 'reviews', `all.r${round - 1}.json`), JSON.stringify([...reviews.values()], null, 2));
      await run(ids, { ROUND: String(round) });
      for (const id of ids) {
        const f = path.join(workDir, 'reviews', `${id}.r${round}.json`);
        reviews.set(id, parseReview(fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '{нет ответа', id));
      }
      const all = [...reviews.values()];
      gate = panelLib.gate(all, report, P.thresholds, P.rubric);
      const merged = panelLib.merge(all);
      const md = [formatReport(report), '', panelLib.formatPanel(all, responses, merged.conflicts), '', gate.pass ? '**Ворота: пройдено.**' : `**Ворота не пройдены:**\n${gate.reasons.map((r) => `- ${r}`).join('\n')}`, notes.length ? `\nЗаметки оркестратора:\n${notes.map((n) => `- ${n}`).join('\n')}` : ''].join('\n');
      fs.writeFileSync(path.join(workDir, 'report.md'), md);
      fs.writeFileSync(path.join(workDir, 'panel.json'), JSON.stringify({ round, gate, contentHash: require('./readiness').contentHash(workDir), reviews: all, conflicts: merged.conflicts, variant }, null, 2));
      if (gate.pass) break;
      // Не прошла ворота за maxRounds правок — черновик человеку, не отбраковка. Кругов мало намеренно (seo-machine:
      // «две правки, потом стоп»): бесконечные правки раздувают текст, а слабую статью не спасают.
      if (rounds >= (P.maxRounds || 2)) return { status: 'needs-human', report, rounds, gate, reviews: [...reviews.values()], variant, sessions };
      rounds += 1;
      // Снимок до правки — для «было / стало» в превью.
      fs.mkdirSync(path.join(workDir, 'history'), { recursive: true });
      if (fs.existsSync(path.join(workDir, 'page.json'))) fs.copyFileSync(path.join(workDir, 'page.json'), path.join(workDir, 'history', `page.r${round}.before.json`));
      // Застряли (те же замечания круг за кругом) — редактор переписывает проблемные разделы целиком.
      const mode = rounds > (P.escalateAfter ?? 1) ? 'переписать разделы' : 'точечно';
      const [e] = await run([P.editor], { ROUND: String(round), MODE: mode });
      if (!e.ok) notes.push(`редактор, круг ${rounds}: ${e.reason}`);
      responses = { ...responses, ...readJson(workDir, 'responses.json', {}) };
      // Правка сломала проверки кода (например, подпись длиннее лимита сервера) — редактор чинит сразу, панель не тратит на это круг.
      for (let fix = 0; fix < (P.codeFixPasses ?? 2); fix += 1) {
        const r = await codeReport(app, workDir, base, serp, d);
        if (r.ok) break;
        fs.writeFileSync(path.join(workDir, 'report.md'), formatReport(r));
        const [f] = await run([P.editor], { ROUND: String(round), MODE: 'только проверки кода' });
        if (!f.ok) notes.push(`редактор, починка проверок: ${f.reason}`);
      }
    }
    return { status: 'ok', report, rounds, gate, reviews: [...reviews.values()], variant, sessions };
  } catch (e) {
    if (e.budget) return reject(e.message);
    if (e.claudeLimit) return { status: 'paused', reason: 'claude-limit', rounds: 0 };
    throw e;
  }
}

async function runArticle(app, topic, { dry = false, deps = {}, resume = null } = {}) {
  const d = { ...defaultDeps(), ...deps };
  const unlock = lock(app.name);
  if (!unlock) {
    console.log(`${app.name}: уже идёт другой запуск`);
    return { status: 'busy' };
  }
  const id = `${state.today()}-${topic.id}`;
  const workDir = path.join(state.dir('work', app.name), id);
  if (resume) {
    // Продолжаем существующую папку (из work/ или rejected/): ничего не стираем.
    if (path.resolve(resume) !== workDir) {
      fs.rmSync(workDir, { recursive: true, force: true });
      fs.renameSync(resume, workDir);
    }
  } else {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
  fs.mkdirSync(path.join(workDir, 'img'), { recursive: true });
  const finish = async (status, extra = {}) => {
    let dir = workDir;
    if (status === 'rejected') {
      dir = path.join(state.dir('rejected', app.name), id);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.renameSync(workDir, dir);
    }
    return { status, id, dir, ...extra };
  };
  try {
    const query = topic.mainQuery || topic.query || topic.topic || topic.id;
    fs.writeFileSync(path.join(workDir, 'topic.json'), JSON.stringify(topic, null, 2));
    const base = await app.prepare(topic, workDir);
    // Карта проекта: при первом запуске (и раз в 14 дней) завод разбирает сайт и знает, с чем связывать тему.
    const project = await (d.ensureProject || ((a, w) => require('./project').ensure(a, w)))(app, workDir);
    if (project) {
      base.project = project;
      base.existingUrls = new Set([...(base.existingUrls || []), ...project.allPaths]);
    }
    // Карта болей читателя (если построена): слова читателей и цифры, которых на странице быть не должно.
    base.painMap = require('./painmap').attach(app.name, base.locale || 'ru', workDir);
    // Арт-директор: своё направление обложки и картинок у каждой статьи (на продолжении — то же, что было).
    const artFile = path.join(workDir, 'art-brief.json');
    const art = resume && fs.existsSync(artFile) ? readJson(workDir, 'art-brief.json', null) : require('./artdirection').pick(app, topic, { record: !dry });
    fs.writeFileSync(artFile, JSON.stringify(art, null, 2));
    const customerPlan = require('./customer-strategy');
    const customerProblems = customerPlan.planProblems(topic, project);
    if (customerProblems.length) return finish('needs-human', { reason: `путь клиента: ${customerProblems.join('; ')}` });
    customerPlan.attach(topic, project, workDir);
    const serp = app.pipeline?.competitorAnalysis === false
      ? require('./topic-planning').skipCompetitors(workDir, query)
      : resume && fs.existsSync(path.join(workDir, 'serp.json'))
      ? { ...readJson(workDir, 'serp.json', {}), texts: fs.existsSync(path.join(workDir, 'top')) ? fs.readdirSync(path.join(workDir, 'top')).map((f) => fs.readFileSync(path.join(workDir, 'top', f), 'utf8').split('Текст:\n')[1] || '') : [] }
      : await gatherSerp(query, workDir, d, { locale: base.locale || 'ru' });
    const cap = require('./checks/seo').wordCap(base.limits || app.limits, serp.medianWords);
    const vars = { TODAY: state.today(), WORK: workDir, TOPIC: JSON.stringify(topic, null, 2), MAIN_QUERY: query, KIND: topic.kind || '', MAX_WORDS: cap ? String(cap) : 'без потолка', ART_BRIEF: require('./artdirection').format(art), FACTORY: `node ${path.join(__dirname, '..', 'bin', 'factory.js')}`, ...(base.vars || {}) };

    let report;
    let rounds = 0;
    let panelSummary = '';
    // Каждая статья проходит через отдел агентов приложения (apps/<app>/agents) — другого пути нет.
    if (!app.pipeline || !app.agentsDir) throw new Error(`${app.name}: нет отдела агентов (app.pipeline / app.agentsDir)`);
    const res = await agentFlow({ app, topic, workDir, base, serp, vars, d, query, resume: !!resume });
    if (res.status === 'rejected') return finish('rejected', res);
    if (res.status === 'paused') {
      await d.notify(`⏸ ${app.name}: «${query}» — упёрлись в лимит Claude, статья на паузе. Продолжить: factory article ${app.name} --topic ${topic.id} --resume ${workDir}`);
      return finish('paused', res);
    }
    if (res.status === 'needs-human') {
      fs.writeFileSync(path.join(workDir, 'report.json'), JSON.stringify(res.report, null, 2));
      let draftId = null;
      if (!dry) {
        try {
          draftId = await app.saveDraft(workDir, res.report, topic, { needsHuman: true });
          const cf = path.join(workDir, 'img', 'cover.webp');
          if (fs.existsSync(cf)) require('./artdirection').recordCover(app, topic.id, cf);
        } catch (err) {
          // Сервер не принял даже черновик — оставляем черновик в заводе (rejected/ с отчётом).
          console.error(`черновик на сайт не лёг: ${err.message}`);
          await d.notify(`✋ ${app.name}: «${query}» не готова за ${res.rounds} кругов, а сайт не принял черновик (${err.message.slice(0, 200)}) — лежит в заводе`);
          return finish('rejected', { ...res, reason: err.message });
        }
      }
      await d.notify(`✋ ${app.name}: «${query}» не дошла до готовности за ${res.rounds} кругов правки — черновик ждёт тебя\nОсталось: ${res.gate.reasons.slice(0, 4).join('; ')}\nПосмотреть: /review`);
      return finish('needs-human', { ...res, draftId });
    }
    ({ report, rounds } = res);
    panelSummary = `\nПанель: ${res.reviews.map((r) => `${r.agent} ${r.score ?? '—'}`).join(', ') || '—'}${res.variant ? `\nЗаголовок: вариант ${res.variant.index + 1} — ${res.variant.why}` : ''}`;
    fs.writeFileSync(path.join(workDir, 'report.json'), JSON.stringify(report, null, 2));

    if (dry) return finish('dry', { report, rounds });
    const draftId = await app.saveDraft(workDir, report, topic);
    // Отпечаток принятой обложки — в историю: следующие статьи не повторят её.
    const coverFile = ['cover.webp', 'cover.png', 'cover.jpg'].map((n) => path.join(workDir, 'img', n)).find((f) => fs.existsSync(f));
    if (coverFile) require('./artdirection').recordCover(app, topic.id, coverFile);
    const page = readJson(workDir, 'page.json', {});
    await d.notify(`📝 ${app.name}: черновик готов — «${page.title || query}»\nЗапрос: ${query}\nПроверки: ${report.passed}/${report.total}, кругов правки: ${rounds}, замечаний: ${report.warns.length}${panelSummary}\nПосмотреть: /review, опубликовать: /approve ${draftId}`);
    return finish('draft', { report, rounds, draftId });
  } catch (e) {
    if (e instanceof NeedHuman) {
      await d.notify(`✋ ${app.name}: нужен человек — ${e.reason === 'login' ? 'войти в Яндекс в Chrome завода' : e.reason === 'captcha' ? 'Яндекс/Google показал капчу, пройти её в Chrome завода' : e.message}`);
      return finish('needs-human', { reason: e.reason });
    }
    await d.notify(`❌ ${app.name}: «${topic.id}» упал — ${e.message}`);
    throw e;
  } finally {
    unlock();
  }
}

module.exports = { runArticle, gatherSerp, codeReport, applyVariant, MAX_ROUNDS };
