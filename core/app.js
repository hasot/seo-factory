'use strict';
// Каждое приложение — свой завод в apps/<name>/app.js.
const fs = require('fs');
const path = require('path');

const APPS = path.join(__dirname, '..', 'apps');

function listApps() {
  return fs.readdirSync(APPS).filter((n) => fs.existsSync(path.join(APPS, n, 'app.js')));
}

function loadApp(name) {
  if (!listApps().includes(name)) throw new Error(`unknown app "${name}" (есть: ${listApps().join(', ')})`);
  const app = require(path.join(APPS, name, 'app.js'));
  // CLI агентов проекта (claude, codex, gemini) — из app.runner, если CF_RUNNER не задан явно.
  require('./runners').applyApp(app);
  return app;
}

module.exports = { loadApp, listApps };
