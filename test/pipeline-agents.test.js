'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-pa-'));
const { runArticle } = require('../core/pipeline');

const PRE = ['serp-analyst', 'competition-analyst', 'gap-analyst', 'info-gain', 'researcher', 'architect'];
const PANEL = ['domain-expert', 'reader', 'auditor', 'critic'];
const OUT = { 'serp-analyst': 'serp-analysis.json', 'competition-analyst': 'competition.json', 'gap-analyst': 'gaps.json', 'info-gain': 'info-gain.json', researcher: 'brief.json', architect: 'architecture.json' };

function agentsDir(optional = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-ag-'));
  const write = (id, stage, extra = '') => fs.writeFileSync(path.join(dir, `${id}.md`), `---\nid: ${id}\nstage: ${stage}\noutput: ${OUT[id] || ''}\ntools: Read, Write\n${extra}---\nпромпт ${id}\n`);
  PRE.forEach((id) => write(id, 'pre', optional.includes(id) ? '' : 'required: true\n'));
  write('writer', 'write', 'required: true\n');
  write('headline-judge', 'write');
  write('visual', 'write');
  PANEL.forEach((id) => write(id, 'panel'));
  write('editor', 'edit');
  return dir;
}

const PAGE = { title: 'Исходный', seoTitle: 'Исходный', seoDescription: 'x'.repeat(120), lead: 'Исходное вступление.', blocks: [{ t: 'h2', text: 'Раздел' }, { t: 'p', text: 'Текст.' }], faq: [] };

function fakeApp(dir) {
  return {
    name: 'fakeagents',
    limits: { seoTitle: 60, descMin: 10, descMax: 300, minWords: 1 },
    agentsDir: dir,
    pipeline: { pre: PRE, writer: 'writer', judge: 'headline-judge', visual: 'visual', panel: PANEL, editor: 'editor', thresholds: { auditor: 8, reader: 8 }, maxSessions: 80, maxRounds: 6, escalateAfter: 3 },
    prepare: async () => ({ existing: [], existingUrls: new Set(), facts: { numbers: [], forbidden: [] } }),
    allowedTools: () => ['Read'],
    toArticle: (d) => require('../core/article').fromBlocks(JSON.parse(fs.readFileSync(path.join(d, 'page.json'), 'utf8'))),
    checks: [],
    coreChecks: [],
    validate: async () => ({ ok: true, errors: [] }),
    saveDraft: async (dir, report, topic, opts = {}) => ((dir && fs.writeFileSync(path.join(dir, 'saved-as.txt'), opts.needsHuman ? 'needs-human' : 'ready')), 'd1'),
  };
}

// Поведение агентов задаёт сценарий: role → функция (workDir, round) → пишет файлы.
function deps(log, scenario = {}) {
  let round = 0;
  return {
    serpTop: async () => ({ results: [], questions: [] }),
    fetchText: async () => '',
    notify: async (t) => log.push(`tg:${t.split('\n')[0]}`),
    runRole: async ({ role, workDir, vars }) => {
      log.push(role);
      const w = (n, v) => fs.writeFileSync(path.join(workDir, n), typeof v === 'string' ? v : JSON.stringify(v));
      if (scenario[role]) {
        const r = scenario[role]({ workDir, w, vars, log });
        if (r) return r;
      }
      if (PRE.includes(role)) {
        // Каждый следующий видит выводы предыдущих.
        const before = PRE.slice(0, PRE.indexOf(role)).map((id) => OUT[id]);
        const missing = before.filter((f) => !fs.existsSync(path.join(workDir, f)));
        w(OUT[role], { by: role, sawAll: missing.length === 0 });
        if (role === 'researcher') w('ledger.json', []);
      }
      if (role === 'writer') {
        w('page.json', PAGE);
        w('variants.json', [{ title: 'Вариант А', lead: 'Вступление А.' }, { title: 'Вариант Б', lead: 'Вступление Б.' }, { title: 'Вариант В', lead: 'Вступление В.' }]);
      }
      if (role === 'headline-judge') w('variant-choice.json', { index: 2, why: 'цепляет цифрой' });
      if (PANEL.includes(role)) {
        round = Number(vars.ROUND);
        fs.mkdirSync(path.join(workDir, 'reviews'), { recursive: true });
        w(`reviews/${role}.r${vars.ROUND}.json`, { score: 9, verdict: 'pass', issues: [] });
      }
      if (role === 'editor') w('responses.json', {});
      return { ok: true, reason: null };
    },
    round: () => round,
  };
}

const TOPIC = { id: 'a1', kind: 'list', mainQuery: 'реклама у блогеров' };

test('pre-writing agents run as a chain, each sees the outputs of the previous ones', async () => {
  const log = [];
  const r = await runArticle(fakeApp(agentsDir()), TOPIC, { deps: deps(log) });
  assert.equal(r.status, 'draft');
  assert.deepEqual(log.filter((x) => PRE.includes(x)), PRE);
  for (const id of PRE) assert.equal(JSON.parse(fs.readFileSync(path.join(r.dir, OUT[id]), 'utf8')).sawAll, true, id);
});

test('the judge picks a headline variant and it is applied to the page', async () => {
  const log = [];
  const r = await runArticle(fakeApp(agentsDir()), { ...TOPIC, id: 'a2' }, { deps: deps(log) });
  const page = JSON.parse(fs.readFileSync(path.join(r.dir, 'page.json'), 'utf8'));
  assert.equal(page.title, 'Вариант В');
  assert.equal(page.lead, 'Вступление В.');
});

test('panel blocks → editor answers → agent resolves → draft', async () => {
  const log = [];
  const scenario = {
    reader: ({ w, vars }) => {
      const n = Number(vars.ROUND);
      fs.mkdirSync(path.join(vars.WORK, 'reviews'), { recursive: true });
      if (n === 1) w('reviews/reader.r1.json', { score: 6, verdict: 'revise', issues: [{ where: 'вступление', problem: 'скучно', fix: 'начать с цифры', severity: 'block' }] });
      else {
        assert.ok(fs.existsSync(path.join(vars.WORK, 'responses.json')), 'reader sees the editor answers');
        w(`reviews/reader.r${n}.json`, { score: 9, verdict: 'pass', issues: [{ id: 'reader-1', where: 'вступление', problem: 'скучно', severity: 'block', status: 'resolved' }] });
      }
      return { ok: true, reason: null };
    },
    editor: ({ w }) => {
      w('responses.json', { 'reader-1': { action: 'fixed', note: 'первая фраза — цифра из базы' } });
      return { ok: true, reason: null };
    },
  };
  const r = await runArticle(fakeApp(agentsDir()), { ...TOPIC, id: 'a3' }, { deps: deps(log, scenario) });
  assert.equal(r.status, 'draft');
  assert.equal(r.rounds, 1);
  assert.match(fs.readFileSync(path.join(r.dir, 'report.md'), 'utf8'), /reader/);
});

test('the article keeps being fixed until it passes: critic resolves on round 5 → draft', async () => {
  const log = [];
  const scenario = {
    critic: ({ w, vars }) => {
      fs.mkdirSync(path.join(vars.WORK, 'reviews'), { recursive: true });
      const n = Number(vars.ROUND);
      w(`reviews/critic.r${n}.json`, n < 5 ? { score: 4, verdict: 'block', summary: 'вода', issues: [{ id: 'critic-1', where: 'всё', problem: 'нет пользы', severity: 'block', status: n > 1 ? 'insist' : 'new' }] } : { score: 8, verdict: 'pass', issues: [{ id: 'critic-1', where: 'всё', problem: 'нет пользы', severity: 'block', status: 'resolved' }] });
      return { ok: true, reason: null };
    },
  };
  const r = await runArticle(fakeApp(agentsDir()), { ...TOPIC, id: 'a4' }, { deps: deps(log, scenario) });
  assert.equal(r.status, 'draft');
  assert.equal(r.rounds, 4);
  assert.equal(log.filter((x) => x === 'editor').length, 4);
});

test('after `escalateAfter` stuck rounds the editor switches to rewriting whole sections', async () => {
  const log = [];
  const modes = [];
  const scenario = {
    critic: ({ w, vars }) => {
      fs.mkdirSync(path.join(vars.WORK, 'reviews'), { recursive: true });
      w(`reviews/critic.r${vars.ROUND}.json`, { score: 4, verdict: 'block', issues: [{ id: 'critic-1', where: 'всё', problem: 'нет пользы', severity: 'block', status: Number(vars.ROUND) > 1 ? 'insist' : 'new' }] });
      return { ok: true, reason: null };
    },
    editor: ({ w, vars }) => {
      modes.push(vars.MODE);
      w('responses.json', {});
      return { ok: true, reason: null };
    },
  };
  const r = await runArticle(fakeApp(agentsDir()), { ...TOPIC, id: 'a4b' }, { deps: deps(log, scenario) });
  assert.deepEqual(modes, ['точечно', 'точечно', 'точечно', 'переписать разделы', 'переписать разделы', 'переписать разделы']);
  assert.equal(r.status, 'needs-human', 'never passed → draft for a human, not rejected, not published');
  assert.equal(fs.readFileSync(path.join(r.dir, 'saved-as.txt'), 'utf8'), 'needs-human');
  assert.match(fs.readFileSync(path.join(r.dir, 'report.md'), 'utf8'), /критик блокирует/);
});

test('in later rounds only agents with open issues, the auditor and the critic run again', async () => {
  const log = [];
  const scenario = {
    'domain-expert': ({ w, vars }) => {
      fs.mkdirSync(path.join(vars.WORK, 'reviews'), { recursive: true });
      const n = Number(vars.ROUND);
      w(`reviews/domain-expert.r${n}.json`, n === 1 ? { score: 7, verdict: 'revise', issues: [{ where: 'термин', problem: 'ошибка', fix: 'исправить', severity: 'block' }] } : { score: 9, verdict: 'pass', issues: [{ id: 'domain-expert-1', where: 'термин', problem: 'ошибка', severity: 'block', status: 'resolved' }] });
      return { ok: true, reason: null };
    },
  };
  await runArticle(fakeApp(agentsDir()), { ...TOPIC, id: 'a5' }, { deps: deps(log, scenario) });
  assert.equal(log.filter((x) => x === 'reader').length, 1, 'reader passed in round 1 and is not re-run');
  assert.equal(log.filter((x) => x === 'domain-expert').length, 2);
  assert.equal(log.filter((x) => x === 'critic').length, 2);
});

test('an optional pre agent may fail; a required one rejects the article', async () => {
  const log = [];
  const r1 = await runArticle(fakeApp(agentsDir(['competition-analyst'])), { ...TOPIC, id: 'a6' }, { deps: deps(log, { 'competition-analyst': () => ({ ok: false, reason: 'нет данных' }) }) });
  assert.equal(r1.status, 'draft');
  const log2 = [];
  const r2 = await runArticle(fakeApp(agentsDir()), { ...TOPIC, id: 'a7' }, { deps: deps(log2, { architect: () => ({ ok: false, reason: 'противоречия' }) }) });
  assert.equal(r2.status, 'rejected');
  assert.ok(!log2.includes('writer'));
});

test('resume continues an existing work folder: no analysts, no writer, fresh panel rounds', async () => {
  const log = [];
  const first = await runArticle(fakeApp(agentsDir()), { ...TOPIC, id: 'r1' }, { deps: deps(log) });
  assert.equal(first.status, 'draft');
  const log2 = [];
  const r = await runArticle(fakeApp(agentsDir()), { ...TOPIC, id: 'r1' }, { deps: deps(log2), resume: first.dir });
  assert.equal(r.status, 'draft');
  assert.ok(!log2.some((x) => PRE.includes(x) || x === 'writer' || x === 'headline-judge' || x === 'visual'), log2.join(','));
  assert.ok(log2.includes('critic'), 'panel runs again');
});

test('Claude limit pauses the article: no wasted rounds, work folder kept for --resume', async () => {
  const log = [];
  const scenario = { critic: () => ({ ok: false, reason: 'claude-limit' }) };
  const r = await runArticle(fakeApp(agentsDir()), { ...TOPIC, id: 'lim1' }, { deps: deps(log, scenario) });
  assert.equal(r.status, 'paused');
  assert.ok(!log.includes('editor'), 'no editor rounds after the limit');
  assert.match(r.dir, /work/);
  assert.ok(log.some((x) => /лимит/.test(x)));
});

test('a code-check error the editor introduced is fixed by the editor before the panel sees it', async () => {
  const log = [];
  const modes = [];
  const app = fakeApp(agentsDir());
  // Сервер не принимает страницу с длинной подписью — как blocks[52].caption > 200 у BloggerBase.
  app.validate = async (dir) => (JSON.parse(fs.readFileSync(path.join(dir, 'page.json'), 'utf8')).title.includes('ДЛИННО') ? { ok: false, errors: ['caption: длиннее 200 символов'] } : { ok: true, errors: [] });
  const seenByCritic = [];
  const scenario = {
    critic: ({ w, vars }) => {
      seenByCritic.push(fs.readFileSync(path.join(vars.WORK, 'report.md'), 'utf8'));
      fs.mkdirSync(path.join(vars.WORK, 'reviews'), { recursive: true });
      const n = Number(vars.ROUND);
      w(`reviews/critic.r${n}.json`, n === 1 ? { score: 6, verdict: 'block', issues: [{ where: 'всё', problem: 'скучно', severity: 'block' }] } : { score: 9, verdict: 'pass', issues: [{ id: 'critic-1', severity: 'block', status: 'resolved' }] });
      return { ok: true, reason: null };
    },
    editor: ({ w, vars }) => {
      modes.push(vars.MODE);
      const page = JSON.parse(fs.readFileSync(path.join(vars.WORK, 'page.json'), 'utf8'));
      // Обычная правка ломает проверку сервера, правка «только проверки кода» её чинит.
      page.title = vars.MODE === 'только проверки кода' ? 'Короткий' : 'ДЛИННО';
      w('page.json', page);
      w('responses.json', {});
      return { ok: true, reason: null };
    },
  };
  const r = await runArticle(app, { ...TOPIC, id: 'a-fix' }, { deps: deps(log, scenario) });
  assert.deepEqual(modes, ['точечно', 'только проверки кода']);
  assert.doesNotMatch(seenByCritic[1], /длиннее 200/, 'panel round 2 sees a clean code report');
  assert.equal(r.status, 'draft');
});
