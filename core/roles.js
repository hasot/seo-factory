'use strict';
// Роль = отдельная сессия CLI агента (claude -p, codex exec, gemini -p — core/runners.js) с узким промптом и узким набором инструментов.
// Итог роли — последняя строка вывода: «RESULT: OK» или «RESULT: FAIL <почему>».
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const runners = require('./runners');

function fill(template, vars) {
  const out = template.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  const left = out.match(/\{\{[A-Z_]+\}\}/g);
  if (left) throw new Error(`в промпте не подставлены: ${[...new Set(left)].join(', ')}`);
  return out;
}

const LIMIT = /you've hit your (session|usage|weekly) limit|usage limit reached|rate limit exceeded/i;

function verdict(output) {
  if (LIMIT.test(output) && !/RESULT: OK/.test(output)) return { ok: false, reason: 'claude-limit' };
  const last = output.trim().split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
  if (/^RESULT: OK\b/.test(last)) return { ok: true, reason: null };
  const m = last.match(/^RESULT: FAIL\s*(.*)$/);
  if (m) return { ok: false, reason: m[1] || 'FAIL' };
  return { ok: false, reason: 'no RESULT line' };
}

async function runRole({ role, promptPath, vars, workDir, allowedTools, disallowedTools = [], timeoutMin = 40, model = process.env.CF_MODEL, echoArgs = false }) {
  const prompt = fill(fs.readFileSync(promptPath, 'utf8'), vars);
  const transcriptPath = path.join(workDir, `${role}.log`);
  // CLI агента — Claude Code, Codex или Gemini (core/runners.js); у всех итог в последней строке RESULT.
  const { bin, args, lastFile } = runners.command({ prompt, allowedTools, disallowedTools, model, workDir, role });
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd: workDir,
      env: { ...process.env, CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    let timedOut = false;
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => (err += `\n${e.message}`));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMin * 60000);
    child.on('close', () => {
      clearTimeout(timer);
      fs.writeFileSync(transcriptPath, err ? `${out}\n--- stderr ---\n${err}` : out);
      const final = lastFile ? runners.readLast(lastFile) || out : out;
      resolve({ ...(timedOut ? { ok: false, reason: 'timeout' } : verdict(final)), transcriptPath, ...(echoArgs ? { args } : {}) });
    });
  });
}

module.exports = { runRole, fill, verdict };
