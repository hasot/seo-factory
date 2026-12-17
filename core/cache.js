'use strict';
// Кэш JSON-ответов на диске: state/<kind>/<sha1(key)>.json, со сроком годности.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const state = require('./state');

function file(kind, key) {
  return path.join(state.dir(kind), `${crypto.createHash('sha1').update(key).digest('hex')}.json`);
}

function get(kind, key, ttlDays) {
  const f = file(kind, key);
  if (!fs.existsSync(f)) return null;
  if (Date.now() - fs.statSync(f).mtimeMs > ttlDays * 864e5) return null;
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

function put(kind, key, value) {
  fs.writeFileSync(file(kind, key), JSON.stringify(value, null, 2));
  return value;
}

module.exports = { get, put };
