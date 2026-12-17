'use strict';
// API BloggerBase (/admin/blog/*). Доступ — из ~/.bloggerbase-autopublish/env (BB_API, BB_ADMIN_SECRET), не из репо.
const fs = require('fs');
const os = require('os');
const path = require('path');

function env() {
  const file = path.join(os.homedir(), '.bloggerbase-autopublish', 'env');
  const out = { ...process.env };
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)=(.*)$/);
      if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  }
  if (!out.BB_API || !out.BB_ADMIN_SECRET) throw new Error(`нет BB_API / BB_ADMIN_SECRET в ${file}`);
  return { api: out.BB_API.replace(/\/+$/, ''), secret: out.BB_ADMIN_SECRET };
}

async function get(p) {
  const { api, secret } = env();
  const r = await fetch(`${api}${p}`, { headers: { 'x-admin-secret': secret }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`BloggerBase ${p}: HTTP ${r.status}`);
  return r.json();
}

async function text(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.text();
}

function imageNames(page) {
  const names = new Set();
  if (page.cover) names.add(page.cover);
  for (const f of page.figures ?? []) if (f && f.src) names.add(f.src);
  for (const b of page.blocks ?? []) if (b && b.t === 'img' && b.src) names.add(b.src);
  return [...names];
}

// Серверная проверка (dryRun) или публикация. → { ok, errors, url, slug }
async function publish(dir, { dryRun, status = 'published' }) {
  const { api, secret } = env();
  const raw = fs.readFileSync(path.join(dir, 'page.json'), 'utf8');
  const page = JSON.parse(raw);
  const form = new FormData();
  form.append('page', raw);
  const missing = [];
  for (const name of imageNames(page)) {
    const f = path.join(dir, 'img', name);
    if (!fs.existsSync(f)) missing.push(name);
    else form.append('images', new Blob([fs.readFileSync(f)], { type: 'image/webp' }), name);
  }
  if (missing.length) return { ok: false, errors: [`нет картинок в img/: ${missing.join(', ')}`] };
  const q = new URLSearchParams();
  if (dryRun) q.set('dryRun', '1');
  if (status !== 'published') q.set('status', status);
  const r = await fetch(`${api}/admin/blog/publish${q.toString() ? `?${q}` : ''}`, { method: 'POST', headers: { 'x-admin-secret': secret }, body: form, signal: AbortSignal.timeout(120000) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = Array.isArray(body.message) ? body.message : [body.message || `HTTP ${r.status}`];
    return { ok: false, errors: msg.map(String) };
  }
  return { ok: true, errors: [], id: body.id, url: body.url, slug: body.slug };
}

// Черновик на сайте → опубликовано (или обратно). POST /admin/blog/:id/status?status=
async function setStatus(id, status) {
  const { api, secret } = env();
  const r = await fetch(`${api}/admin/blog/${encodeURIComponent(id)}/status?status=${status}`, { method: 'POST', headers: { 'x-admin-secret': secret }, signal: AbortSignal.timeout(60000) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`BloggerBase status ${id}: HTTP ${r.status} ${body.message || ''}`);
  return body;
}

module.exports = { get, text, publish, setStatus, env };
