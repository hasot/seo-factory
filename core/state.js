'use strict';
// Состояние завода живёт вне репо: ~/.content-factory (или CF_STATE в тестах).
const fs = require('fs');
const os = require('os');
const path = require('path');

function base() {
  return process.env.CF_STATE || path.join(os.homedir(), '.content-factory');
}

function dir(...parts) {
  const d = path.join(base(), ...parts);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(new Date());
}

module.exports = { base, dir, today };
