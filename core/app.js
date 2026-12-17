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
  return require(path.join(APPS, name, 'app.js'));
}

module.exports = { loadApp, listApps };
