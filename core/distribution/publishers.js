'use strict';
// Публикация версии на площадку. API — Telegram (Bot API) и ВКонтакте (wall.post); ручные площадки получают
// пакет (текст + заголовок + ссылка), публикует человек и отдаёт адрес командой `distribution <app> done`.
// Секреты — из env-файла приложения (app.distribution.envFile), не из репо.
const fs = require('fs');
const path = require('path');

function readEnv(file) {
  const out = {};
  if (!file || !fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

function secrets(app) {
  return { ...readEnv(app.distribution && app.distribution.envFile), ...process.env };
}

// Не хватает ключей площадки — она пропускается с причиной в отчёте.
function missingSecrets(platform, env) {
  return (platform.secrets || []).filter((k) => !env[k]);
}

function splitTitle(text) {
  const m = String(text).match(/^#\s+(.+)\n+/);
  return m ? { title: m[1].trim(), body: String(text).slice(m[0].length).trim() } : { title: '', body: String(text).trim() };
}

async function telegram({ text, env, fetchImpl = fetch }) {
  const r = await fetchImpl(`https://api.telegram.org/bot${env.TG_CHANNEL_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TG_CHANNEL, text: splitTitle(text).body }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error(`Telegram: ${j.description || `HTTP ${r.status}`}`);
  const ch = String(env.TG_CHANNEL).replace(/^@/, '');
  return /^-?\d+$/.test(ch) ? null : `https://t.me/${ch}/${j.result.message_id}`;
}

async function vk({ text, link, env, fetchImpl = fetch }) {
  const group = String(env.VK_GROUP_ID).replace(/^-/, '');
  const q = new URLSearchParams({ owner_id: `-${group}`, from_group: '1', message: splitTitle(text).body, attachments: link, access_token: env.VK_TOKEN, v: '5.199' });
  const r = await fetchImpl('https://api.vk.com/method/wall.post', { method: 'POST', body: q, signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`VK: ${(j.error && j.error.error_msg) || `HTTP ${r.status}`}`);
  return `https://vk.com/wall-${group}_${j.response.post_id}`;
}

// Пакет для ручной публикации: файл с заголовком, текстом и памяткой площадки.
function pack({ dir, entry, platform, text }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${entry.id}.md`);
  const { title, body } = splitTitle(text);
  fs.writeFileSync(file, [`# ${platform.name}: ${title || entry.article}`, '', `Площадка: ${platform.rulesUrl || platform.domain}`, platform.notes ? `Памятка: ${platform.notes}` : '', `После публикации: factory distribution ${entry.app} done ${entry.id} <адрес страницы>`, '', '---', '', title ? `## ${title}` : '', '', body, ''].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n'));
  return file;
}

const API = { telegram, vk };

// Живая страница на площадке: отвечает, есть ссылка на оригинал, не закрыта noindex.
async function verify(publicUrl, originalUrl, { fetchImpl = fetch } = {}) {
  const errors = [];
  let status = null;
  try {
    const r = await fetchImpl(publicUrl, { redirect: 'follow', signal: AbortSignal.timeout(30000), headers: { 'user-agent': 'Mozilla/5.0 (content-factory verify)' } });
    status = r.status;
    const html = await r.text();
    if (!r.ok) errors.push(`HTTP ${r.status}`);
    const slug = new URL(originalUrl).pathname.replace(/\/+$/, '');
    if (slug && !html.includes(slug)) errors.push('нет ссылки на оригинал');
    if (/<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(html)) errors.push('страница закрыта noindex');
  } catch (e) {
    errors.push(e.message);
  }
  return { ok: !errors.length, status, errors };
}

module.exports = { API, pack, verify, secrets, missingSecrets, readEnv, splitTitle };
