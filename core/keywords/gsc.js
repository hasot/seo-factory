'use strict';
// Search Console через сервисный аккаунт (JWT RS256; по умолчанию только чтение, отправка карты сайта — полный scope).
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const KEY = process.env.GSC_KEY_FILE || path.join(os.homedir(), '.bloggerbase-autopublish', 'gsc-key.json');

async function token(scope = 'https://www.googleapis.com/auth/webmasters.readonly') {
  if (!fs.existsSync(KEY)) throw new Error(`нет ключа GSC: ${KEY}`);
  const k = JSON.parse(fs.readFileSync(KEY, 'utf8'));
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: k.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), k.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error(`GSC: токен не выдан (${j.error || r.status})`);
  return j.access_token;
}

function rowsFromApi(body) {
  return (body.rows || []).map((r) => ({
    query: r.keys[0],
    page: String(r.keys[1] || '').replace(/^https?:\/\/[^/]+/, '') || '/',
    clicks: r.clicks,
    impressions: r.impressions,
    position: Math.round(r.position * 10) / 10,
  }));
}

// Запрос → страница за последние days дней (конец — 3 дня назад: свежие данные неокончательные).
async function queries({ site, days = 42 }) {
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const tok = await token();
  const r = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
    body: JSON.stringify({ startDate: day(days + 3), endDate: day(3), dimensions: ['query', 'page'], rowLimit: 5000, type: 'web' }),
  });
  if (!r.ok) throw new Error(`GSC ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return rowsFromApi(await r.json());
}

// Страницы сайта за период: клики, показы, позиция.
async function pages({ site, start, end }) {
  const tok = await token();
  const r = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
    body: JSON.stringify({ startDate: start, endDate: end, dimensions: ['page'], rowLimit: 5000, type: 'web' }),
  });
  if (!r.ok) throw new Error(`GSC ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()).rows || []).map((x) => ({ page: String(x.keys[0]).replace(/^https?:\/\/[^/]+/, '') || '/', clicks: x.clicks, impressions: x.impressions, position: x.position }));
}

module.exports = { queries, pages, rowsFromApi, token };
