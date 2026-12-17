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

// Выдача + тексты топ-5 Яндекса: для исследователя (файлы top/*.txt) и для проверок объёма и уникальности.
async function gatherSerp(query, workDir, d) {
  const yandex = await d.serpTop(query, 'yandex');
  const google = await d.serpTop(query, 'google');
  const topDir = path.join(workDir, 'top');
  fs.mkdirSync(topDir, { recursive: true });
  const texts = [];
  for (const [i, r] of (yandex.results || []).slice(0, 5).entries()) {
    try {
      const { norm } = require('./ledger');
      const t = norm(await d.fetchText(r.url));
      if (words(t).length > 150) {
        texts.push(t);
        fs.writeFileSync(path.join(topDir, `${i + 1}.txt`), `${r.url}\n\n${t.slice(0, 60000)}`);
      }
    } catch {
      /* страница не открылась — исследователь возьмёт её сам или обойдётся */
    }
  }
  const counts = texts.map((t) => words(t).length).sort((a, b) => a - b);
  const medianWords = counts.length ? Math.round(counts[Math.floor(counts.length / 2)] * 0.6) : 0;
  const serp = { query, yandex, google, medianWords };
  fs.writeFileSync(path.join(workDir, 'serp.json'), JSON.stringify(serp, null, 2));
  return { ...serp, texts };
}

async function runArticle(app, topic, { dry = false, deps = {} } = {}) {
  const d = { ...defaultDeps(), ...deps };
  const unlock = lock(app.name);
  if (!unlock) {
    console.log(`${app.name}: уже идёт другой запуск`);
    return { status: 'busy' };
  }
  const id = `${state.today()}-${topic.id}`;
  const workDir = path.join(state.dir('work', app.name), id);
  fs.rmSync(workDir, { recursive: true, force: true });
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
    const base = await app.prepare(topic, workDir);
    const serp = await gatherSerp(query, workDir, d);
    const vars = { TODAY: state.today(), WORK: workDir, TOPIC: JSON.stringify(topic, null, 2), MAIN_QUERY: query, KIND: topic.kind || '', FACTORY: `node ${path.join(__dirname, '..', 'bin', 'factory.js')}`, ...(base.vars || {}) };
    const role = (name, promptPath) => d.runRole({ role: name, promptPath, vars, workDir, allowedTools: app.allowedTools(name), disallowedTools: app.disallowedTools ? app.disallowedTools() : [] });

    const research = await role('researcher', app.prompts.researcher);
    if (!research.ok) {
      await d.notify(`❌ ${app.name}: «${query}» — исследователь: ${research.reason}`);
      return finish('rejected', { reason: `исследователь: ${research.reason}`, rounds: 0 });
    }
    // Снимок реестра после исследователя: факты, которые потом добавили автор или редактор, помечаются.
    fs.copyFileSync(path.join(workDir, 'ledger.json'), path.join(workDir, 'ledger.research.json'));
    const writer = await role('writer', app.prompts.writer(topic.kind));
    if (!writer.ok) {
      await d.notify(`❌ ${app.name}: «${query}» — автор: ${writer.reason}`);
      return finish('rejected', { reason: `автор: ${writer.reason}`, rounds: 0 });
    }

    const checks = [...(app.coreChecks || require('./checks/all')), ...(app.checks || [])];
    let report;
    let rounds = 0;
    for (;;) {
      const brief = readJson(workDir, 'brief.json', {});
      const ledger = readJson(workDir, 'ledger.json', []);
      const sources = await verifyLedger(ledger, d.fetchText);
      const ctx = { ...base, app, brief, ledger, sources, serp, ledgerAtResearch: readJson(workDir, 'ledger.research.json', []), input: readJson(workDir, 'input.json', null), page: readJson(workDir, 'page.json', {}) };
      const broken = parseError(workDir, 'page.json');
      let article = null;
      try {
        article = broken ? null : app.toArticle(workDir);
      } catch (e) {
        article = null;
      }
      if (!article) {
        report = { total: checks.length, passed: 0, blocks: [{ id: 'page-json', severity: 'block', where: 'page.json', message: broken || 'страницу не удалось разобрать' }], warns: [], ok: false };
      } else {
        report = runChecks(article, ctx, checks);
        const server = await app.validate(workDir);
        if (!server.ok) {
          report.blocks.push(...server.errors.map((e) => ({ id: 'server', severity: 'block', where: 'сервер', message: e })));
          report.ok = false;
          report.passed = Math.max(0, report.passed - 1);
        }
      }
      fs.writeFileSync(path.join(workDir, 'report.md'), formatReport(report));
      fs.writeFileSync(path.join(workDir, 'report.json'), JSON.stringify(report, null, 2));
      if (report.ok) break;
      if (rounds >= MAX_ROUNDS) {
        await d.notify(`❌ ${app.name}: «${query}» не прошла проверки за ${MAX_ROUNDS} круга правок\n\n${formatReport(report).slice(0, 1500)}`);
        return finish('rejected', { report, rounds });
      }
      rounds += 1;
      const edit = await role('editor', app.prompts.editor);
      if (!edit.ok) console.error(`редактор, круг ${rounds}: ${edit.reason}`);
    }

    if (dry) return finish('dry', { report, rounds });
    const draftId = await app.saveDraft(workDir, report, topic);
    const page = readJson(workDir, 'page.json', {});
    await d.notify(`📝 ${app.name}: черновик готов — «${page.title || query}»\nЗапрос: ${query}\nПроверки: ${report.passed}/${report.total}, кругов правки: ${rounds}, замечаний: ${report.warns.length}\nПосмотреть: /review, опубликовать: /approve ${draftId}`);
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

module.exports = { runArticle, gatherSerp, MAX_ROUNDS };
