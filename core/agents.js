'use strict';
// Агенты приложения: apps/<app>/agents/<id>.md — frontmatter (id, title, stage, output, tools, gate, model) + промпт.
// model — модель Claude Code для этого агента (sonnet, haiku…): оценщики работают не на той модели, что пишет,
// иначе панель разделяет слепые зоны автора. Без поля — модель по умолчанию (CF_MODEL или настройка claude).
// Запуск — через runRole (отдельная сессия claude -p), панель — параллельно с ограничением.
const fs = require('fs');
const os = require('os');
const path = require('path');

function parseFrontmatter(src) {
  const m = src.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: src };
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([a-zA-Z_]+):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].trim();
  }
  return { meta, body: m[2] };
}

function loadAgents(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => {
    const file = path.join(dir, f);
    const { meta, body } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
    return {
      id: meta.id || f.replace(/\.md$/, ''),
      title: meta.title || meta.id || f,
      stage: meta.stage || 'panel',
      output: meta.output || null,
      tools: (meta.tools || 'Read, Write').split(',').map((t) => t.trim()).filter(Boolean),
      gate: meta.gate === 'true',
      required: meta.required === 'true',
      order: Number(meta.order || 0),
      model: meta.model || null,
      file,
      body,
    };
  });
}

// Промпт агента пишется во временный файл (runRole читает промпт из файла).
function promptFile(agent, workDir) {
  const dir = path.join(workDir || os.tmpdir(), '.prompts');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${agent.id}.md`);
  const guidance = require('./customer-guidance').forAgent(agent.id);
  fs.writeFileSync(f, agent.body + guidance);
  return f;
}

async function runAgents(list, { workDir, vars, runRole, concurrency = 3, disallowedTools = [], extraVars = () => ({}) }) {
  const results = new Array(list.length);
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const i = next;
      next += 1;
      const a = list[i];
      const v = { ...vars, ...extraVars(a) };
      const tools = a.tools.map((t) => t.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in v ? v[k] : m)));
      const r = await runRole({ role: a.id, promptPath: promptFile(a, workDir), vars: v, workDir, allowedTools: tools, disallowedTools, ...(a.model ? { model: a.model } : {}) });
      results[i] = { agent: a.id, ...r };
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  return results;
}

const VERDICTS = new Set(['pass', 'revise', 'block']);
const RUBRIC = ['task', 'gain', 'sources', 'product'];
const clamp = (n) => Math.max(1, Math.min(10, Math.round(Number(n) || 0)));

// Ответ агента панели → нормальный отзыв. Мусор — отзыв с verdict 'error' (оркестратор решит, что делать).
function parseReview(raw, agent) {
  let j;
  try {
    j = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return { agent, score: null, verdict: 'error', scores: {}, issues: [], summary: 'ответ агента не JSON' };
  }
  const issues = (Array.isArray(j.issues) ? j.issues : []).map((x, i) => ({
    id: x.id && String(x.id).startsWith(agent) ? String(x.id) : `${agent}-${i + 1}`,
    where: String(x.where || ''),
    problem: String(x.problem || ''),
    fix: String(x.fix || ''),
    severity: x.severity === 'block' ? 'block' : 'warn',
    status: ['resolved', 'insist', 'new'].includes(x.status) ? x.status : 'new',
  }));
  const scores = {};
  for (const [k, v] of Object.entries(j.scores || {})) scores[k] = clamp(v);
  // Рубрика полезности seo-machine: 4 оси по 0–2 (task, gain, sources, product).
  let rubric = null;
  if (j.rubric && typeof j.rubric === 'object') {
    rubric = {};
    for (const k of RUBRIC) rubric[k] = Math.max(0, Math.min(2, Math.round(Number(j.rubric[k]) || 0)));
  }
  return {
    agent,
    score: j.score == null ? null : clamp(j.score),
    rubric,
    verdict: VERDICTS.has(j.verdict) ? j.verdict : 'revise',
    scores,
    issues,
    summary: String(j.summary || ''),
  };
}

module.exports = { loadAgents, runAgents, parseReview, parseFrontmatter, promptFile, RUBRIC };
