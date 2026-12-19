'use strict';
// Черновики завода: ~/.content-factory/drafts/<app>/<id>/. Публикация — только командой approve.
const fs = require('fs');
const path = require('path');
const state = require('./state');
const topics = require('./topics');

const dirOf = (app, id) => path.join(state.dir('drafts', app), id);
const readJson = (f, fb) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : fb);

function list(app) {
  const base = state.dir('drafts', app);
  return fs.readdirSync(base).filter((d) => fs.existsSync(path.join(base, d, 'page.json'))).sort().map((id) => {
    const d = path.join(base, id);
    const page = readJson(path.join(d, 'page.json'), {});
    const report = readJson(path.join(d, 'report.json'), {});
    return { id, dir: d, title: page.title, passed: report.passed, total: report.total, warns: (report.warns || []).length };
  });
}

function topicsFileOf(app) {
  return app.topicsFile || path.join(__dirname, '..', 'apps', app.name, 'topics.json');
}

async function approve(app, id) {
  const d = dirOf(app.name, id);
  if (!fs.existsSync(path.join(d, 'page.json'))) throw new Error(`нет черновика ${id}`);
  const report = readJson(path.join(d, 'report.json'), null);
  const panel = readJson(path.join(d, 'panel.json'), null);
  if (!report || report.ok !== true || (report.blocks || []).length || !panel || panel.gate?.pass !== true) {
    throw new Error('Публикация заблокирована: черновик не прошёл проверки кода и панель');
  }
  if (!panel.contentHash || panel.contentHash !== require('./readiness').contentHash(d)) {
    throw new Error('Публикация заблокирована: после проверки текст изменился или проверка устарела; повторите ревью');
  }
  const validation = await app.validate(d);
  if (!validation.ok) throw new Error(`Публикация заблокирована: ${validation.errors.join('; ')}`);
  const url = await app.publish(d);
  const topic = readJson(path.join(d, 'topic.json'), null);
  if (topic && topic.id) {
    try {
      topics.setStatus(topicsFileOf(app), topic.id, 'published');
    } catch (e) {
      console.error(`темы: ${e.message}`);
    }
  }
  const done = path.join(state.dir('published', app.name), id);
  fs.rmSync(done, { recursive: true, force: true });
  fs.renameSync(d, done);
  return url;
}

async function reject(app, id, why) {
  const d = dirOf(app.name, id);
  if (!fs.existsSync(d)) throw new Error(`нет черновика ${id}`);
  if (app.discard) await app.discard(d);
  const topic = readJson(path.join(d, 'topic.json'), null);
  if (topic && topic.id) {
    try {
      topics.setStatus(topicsFileOf(app), topic.id, 'approved'); // тему можно написать заново
    } catch (e) {
      console.error(`темы: ${e.message}`);
    }
  }
  const to = path.join(state.dir('rejected', app.name), id);
  fs.rmSync(to, { recursive: true, force: true });
  fs.renameSync(d, to);
  fs.writeFileSync(path.join(to, 'why.txt'), `${why || ''}\n`);
  return to;
}

module.exports = { list, approve, reject, dirOf };
