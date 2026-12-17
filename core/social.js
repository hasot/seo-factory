'use strict';
// Связка с автопостингом (~/Documents/Project/social-poster): вышла статья → пост-анонс в Obsidian posts/.
// Пост пишет агент social-writer голосом Дмитрия (скилл yunkovv-posts) со статусом draft;
// ready ставит только одобрение Дмитрия (announce), публикует poster.py broadcast-file.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const state = require('./state');

const POSTER_DIR = path.join(os.homedir(), 'Documents', 'Project', 'social-poster');

function ogImage(html) {
  const m = String(html).match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) || String(html).match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  return m ? m[1] : null;
}

function sections(text) {
  const body = String(text).replace(/^---[\s\S]*?\n---\n?/, '');
  const out = {};
  let cur = null;
  for (const line of body.split('\n')) {
    const h = line.match(/^##\s+(\S+)/);
    if (h) {
      cur = h[1].toLowerCase();
      out[cur] = [];
    } else if (cur) out[cur].push(line);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n').trim()]));
}

// Правила постера: только draft (ready ставит Дмитрий), нужные языки, ≤ 500 символов, ссылка на статью.
function validatePost(text, { url, langs }) {
  const errors = [];
  const fm = (String(text).match(/^---\n([\s\S]*?)\n---/) || [])[1] || '';
  if (!/^status:\s*draft\s*$/m.test(fm)) errors.push('статус поста должен быть draft — ready ставит только Дмитрий');
  const secs = sections(text);
  for (const l of langs) {
    const block = secs[l];
    if (!block) {
      errors.push(`нет блока ## ${l.toUpperCase()}`);
      continue;
    }
    const visible = block.replace(/^(img|vid):\s*\S+\s*$/m, '').trim();
    if (visible.length > 500) errors.push(`блок ${l.toUpperCase()}: ${visible.length} символов, лимит Threads 500`);
    if (!block.includes(url)) errors.push(`блок ${l.toUpperCase()}: нет ссылки на статью ${url}`);
  }
  return errors;
}

async function defaultWriter(app, workDir, vars) {
  const { loadAgents, runAgents } = require('./agents');
  const agent = loadAgents(app.agentsDir).find((a) => a.id === 'social-writer');
  if (!agent) return { ok: false, reason: 'нет агента social-writer' };
  const [r] = await runAgents([agent], { workDir, vars, runRole: require('./roles').runRole, concurrency: 1, disallowedTools: app.disallowedTools ? app.disallowedTools() : [] });
  return r;
}

async function createAnnouncement(app, draftDir, url, { runWriter, fetchText, langs } = {}) {
  const cfg = { ...app.social, langs: langs || app.social.langs };
  const slug = (url.match(/\/blog\/([^/?#]+)/) || [])[1] || path.basename(draftDir);
  const file = path.join(cfg.postsDir, `${state.today()}-blog-${slug}.md`);
  let cover = '';
  try {
    cover = ogImage(await (fetchText || require('./ledger').defaultFetchText)(url)) || '';
  } catch {
    /* без обложки — пост текстом */
  }
  const vars = { TODAY: state.today(), WORK: draftDir, ARTICLE_URL: url, COVER_URL: cover, POST_FILE: file, LANGS: cfg.langs.join(', ') };
  const r = await (runWriter ? runWriter({ vars, app }) : defaultWriter(app, draftDir, vars));
  if (!r.ok) throw new Error(`пост-анонс не написан: ${r.reason}`);
  if (!fs.existsSync(file)) throw new Error(`агент не создал ${file}`);
  const errors = validatePost(fs.readFileSync(file, 'utf8'), { url, langs: cfg.langs });
  if (errors.length) {
    fs.renameSync(file, `${file}.rejected`);
    throw new Error(`пост-анонс не прошёл правила постера: ${errors.join('; ')}`);
  }
  return file;
}

function runPosterDefault(args) {
  return new Promise((resolve, reject) => {
    execFile('python3', ['poster.py', ...args], { cwd: POSTER_DIR, timeout: 300000 }, (err, stdout, stderr) => (err ? reject(new Error(`${stderr || err.message}`.slice(0, 500))) : resolve(stdout)));
  });
}

// Одобрение Дмитрия: draft → ready и публикация этого файла постером.
async function announce(file, { runPoster = runPosterDefault } = {}) {
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, text.replace(/^status:\s*\w+\s*$/m, 'status: ready'));
  return runPoster(['broadcast-file', file]);
}

module.exports = { ogImage, validatePost, createAnnouncement, announce, sections, POSTER_DIR };
