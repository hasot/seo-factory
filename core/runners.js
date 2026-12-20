'use strict';
// Через какой CLI агенты завода работают: Claude Code, Codex или Gemini CLI. У каждого свои флаги
// инструментов и модели; промпт, переменные и итог роли («RESULT: OK/FAIL») — общие.
// Выбор: CF_RUNNER (env) → app.runner.cli (project.json) → claude. `factory init` находит установленные CLI.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const WEB = /^(WebFetch|WebSearch)\b/;
const SHELL = /^Bash\b/;

// Алиасы моделей из frontmatter агентов (sonnet, haiku…) понимает только Claude Code.
// Для других CLI они переводятся через runner.models ({ "sonnet": "gpt-5", "haiku": "gpt-5-mini" }); нет перевода — модель CLI по умолчанию.
function modelFor(runner, model, models = {}) {
  if (!model) return null;
  if (runner === 'claude') return model;
  return models[model] || null;
}

// Лёгкий запуск Claude Code (CF_LEAN=0 — выключить): по умолчанию каждая сессия тащит описания всех
// MCP-серверов пользователя, навыки и настройки — ~32 тыс. токенов на КАЖДЫЙ ход агента, а Higgsfield,
// если он подключён, ещё ~180 тыс. Агенту завода нужны только его инструменты: встроенные — через --tools,
// MCP — только те серверы, чьи инструменты есть в его списке (--strict-mcp-config + --mcp-config).
const BUILTIN = /^(Read|Write|Edit|MultiEdit|Glob|Grep|WebFetch|WebSearch|Bash|NotebookEdit|TodoWrite)\b/;
const MCP_SERVERS = { higgsfield: { type: 'http', url: 'https://mcp.higgsfield.ai/mcp' } };
function mcpServers() {
  try {
    return { ...MCP_SERVERS, ...JSON.parse(process.env.CF_MCP_SERVERS || '{}') };
  } catch {
    return MCP_SERVERS;
  }
}
function leanArgs(allowedTools) {
  const builtins = [...new Set(allowedTools.map((t) => (t.match(BUILTIN) || [])[1]).filter(Boolean))];
  const known = mcpServers();
  const servers = [...new Set(allowedTools.map((t) => (t.match(/^mcp__(.+?)__/) || [])[1]).filter(Boolean))].filter((s) => known[s]);
  const args = ['--tools', builtins.join(','), '--strict-mcp-config', '--setting-sources', 'project', '--disable-slash-commands'];
  if (servers.length) args.push('--mcp-config', JSON.stringify({ mcpServers: Object.fromEntries(servers.map((s) => [s, known[s]])) }));
  return args;
}

const RUNNERS = {
  claude: {
    bin: 'claude',
    args({ prompt, allowedTools, disallowedTools, model }) {
      const args = ['-p', prompt, '--allowedTools', allowedTools.join(','), '--output-format', 'text'];
      if (disallowedTools.length) args.push('--disallowedTools', disallowedTools.join(','));
      if (model) args.push('--model', model);
      if (process.env.CF_LEAN !== '0') args.push(...leanArgs(allowedTools));
      return args;
    },
  },
  // Codex: песочница вместо списка инструментов. Пишет только в рабочую папку; сеть — если роли нужен веб.
  // Итог — последнее сообщение агента (-o), в нём строка RESULT.
  codex: {
    bin: 'codex',
    args({ prompt, allowedTools, model, workDir, lastFile }) {
      const args = ['exec', '--skip-git-repo-check', '--color', 'never', '-C', workDir, '-s', 'workspace-write', '-o', lastFile];
      if (allowedTools.some((t) => WEB.test(t))) args.push('-c', 'sandbox_workspace_write.network_access=true');
      if (model) args.push('-m', model);
      args.push(prompt);
      return args;
    },
  },
  // Gemini CLI: auto_edit подтверждает только правку файлов; роли с Bash или вебом идут в yolo.
  gemini: {
    bin: 'gemini',
    args({ prompt, allowedTools, model }) {
      const yolo = allowedTools.some((t) => WEB.test(t) || SHELL.test(t));
      const args = ['-p', prompt, '-o', 'text', '--skip-trust', '--approval-mode', yolo ? 'yolo' : 'auto_edit'];
      if (model) args.push('-m', model);
      return args;
    },
  },
};

function current() {
  const name = process.env.CF_RUNNER || 'claude';
  if (!RUNNERS[name]) throw new Error(`неизвестный CF_RUNNER "${name}" (есть: ${Object.keys(RUNNERS).join(', ')})`);
  let models = {};
  try {
    models = JSON.parse(process.env.CF_RUNNER_MODELS || '{}');
  } catch {
    /* битый JSON — без перевода моделей */
  }
  return { name, models, ...RUNNERS[name] };
}

// Команда запуска роли: бинарь, аргументы и файл, где лежит итог (у codex — отдельный файл).
function command({ prompt, allowedTools, disallowedTools = [], model, workDir, role }) {
  const r = current();
  const lastFile = path.join(workDir, `${role}.last.txt`);
  const bin = (r.name === 'claude' && process.env.CLAUDE_BIN) || process.env[`CF_${r.name.toUpperCase()}_BIN`] || r.bin;
  const args = r.args({ prompt, allowedTools, disallowedTools, model: modelFor(r.name, model, r.models), workDir, lastFile });
  return { runner: r.name, bin, args, lastFile: r.name === 'codex' ? lastFile : null };
}

// Какие CLI агентов установлены (для `factory init`).
function detect({ which = whichDefault } = {}) {
  return Object.entries(RUNNERS).filter(([, r]) => which(r.bin)).map(([name]) => name);
}

function whichDefault(bin) {
  try {
    execFileSync('/bin/sh', ['-c', `command -v ${bin}`], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

// Приложение задаёт runner в project.json/app.js — переносим в окружение процесса, пока его не задали явно.
function applyApp(app) {
  if (!app || !app.runner) return;
  if (!process.env.CF_RUNNER && app.runner.cli) process.env.CF_RUNNER = app.runner.cli;
  if (!process.env.CF_RUNNER_MODELS && app.runner.models) process.env.CF_RUNNER_MODELS = JSON.stringify(app.runner.models);
}

const readLast = (file) => (file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

module.exports = { leanArgs, RUNNERS, command, detect, applyApp, modelFor, current, readLast };
