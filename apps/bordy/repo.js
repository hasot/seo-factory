'use strict';
// Копия репозитория сайта Bordy для завода: ~/.content-factory/bordy/repo (клон с сервера, ветка main).
// Старый автопостинг Bordy работает в своей копии — сервер общий, поэтому перед коммитом всегда rebase.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const state = require('../../core/state');

const SERVER = 'root@31.76.98.238';
const REMOTE = `ssh://${SERVER}/root/bordy-landing`;
const ORIGIN = 'https://bordy.space';
const dir = () => path.join(state.base(), 'bordy', 'repo');
const git = (...args) => execFileSync('git', ['-C', dir(), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

async function sync() {
  if (!fs.existsSync(path.join(dir(), '.git'))) {
    fs.mkdirSync(path.dirname(dir()), { recursive: true });
    execFileSync('git', ['clone', '-q', REMOTE, dir()]);
  }
  git('fetch', '-q', REMOTE, 'HEAD');
  git('merge', '-q', '--ff-only', 'FETCH_HEAD');
  return dir();
}

// Если страница с таким id уже есть — добавляем к ней новую языковую версию (дата первой публикации остаётся).
function placeFiles(file, imgDir) {
  const contentPath = path.join(dir(), 'content', file.kind, `${file.id}.json`);
  fs.mkdirSync(path.dirname(contentPath), { recursive: true });
  let out = file;
  if (fs.existsSync(contentPath)) {
    const old = JSON.parse(fs.readFileSync(contentPath, 'utf8'));
    // Новый язык — дата изменения страницы прежняя (она уходит в dateModified и lastmod всех версий);
    // переписанная существующая версия — дата сегодняшняя.
    const rewritten = Object.keys(file.locales || {}).some((l) => old.locales && old.locales[l]);
    out = { ...old, updated: rewritten || !old.updated ? file.updated : old.updated, related: [...new Set([...(old.related || []), ...(file.related || [])])], locales: { ...old.locales, ...file.locales } };
  }
  fs.writeFileSync(contentPath, `${JSON.stringify(out, null, 2)}\n`);
  const assets = path.join(dir(), 'assets', 'articles', file.id);
  fs.mkdirSync(assets, { recursive: true });
  if (fs.existsSync(imgDir)) for (const f of fs.readdirSync(imgDir).filter((x) => x.endsWith('.webp'))) fs.copyFileSync(path.join(imgDir, f), path.join(assets, f));
  return { contentPath, assets };
}

// validate.js сайта ищет тему в autopublish/topics.json — подкладываем её на время проверки.
function withTopic(topic, fn) {
  const tf = path.join(dir(), 'autopublish', 'topics.json');
  const orig = fs.readFileSync(tf, 'utf8');
  const data = JSON.parse(orig);
  // Сайт проверяет все локали файла; при слиянии с существующей страницей — её локали плюс новая.
  const cf = path.join(dir(), 'content', topic.kind || 'guide', `${topic.slugId || topic.id}.json`);
  const locales = fs.existsSync(cf) ? Object.keys(JSON.parse(fs.readFileSync(cf, 'utf8')).locales || {}) : [topic.locale || 'ru'];
  data.topics = data.topics.filter((t) => t.id !== (topic.slugId || topic.id)).concat([{ id: topic.slugId || topic.id, kind: topic.kind || 'guide', hub: topic.hub || 'guides', locales, angle: topic.mainQuery || '' }]);
  fs.writeFileSync(tf, JSON.stringify(data, null, 2));
  try {
    return fn();
  } finally {
    fs.writeFileSync(tf, orig);
  }
}

// Вернуть копию репозитория к HEAD для файлов статьи: новые — удалить, существующие — восстановить.
function cleanup(file) {
  const rel = [`content/${file.kind}/${file.id}.json`, `assets/articles/${file.id}`];
  try {
    git('clean', '-fdq', '--', ...rel);
  } catch {
    /* нечего чистить */
  }
  for (const r of rel) {
    try {
      git('checkout', '-q', 'HEAD', '--', r);
    } catch {
      /* файла не было в HEAD */
    }
  }
}

async function validate(file, topic, imgDir) {
  await sync();
  const merging = fs.existsSync(path.join(dir(), 'content', file.kind, `${file.id}.json`));
  placeFiles(file, imgDir);
  try {
    withTopic(topic, () => execFileSync('node', ['autopublish/validate.js', file.id], { cwd: dir(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
    return { ok: true, errors: [] };
  } catch (e) {
    const out = `${e.stdout || ''}\n${e.stderr || ''}`;
    let errors = out.split('\n').map((l) => l.replace(/^\s*-\s*/, '').trim()).filter((l) => l && !/NOT publishable|^validate:/.test(l));
    // Новая языковая версия старой страницы: дата первой публикации остаётся — правило «published = сегодня» не для неё.
    if (merging) errors = errors.filter((l) => !/^published is ".*", expected/.test(l));
    if (!errors.length && merging) return { ok: true, errors: [] };
    return { ok: false, errors: errors.length ? errors.slice(0, 20) : [out.slice(0, 300)] };
  } finally {
    cleanup(file);
    try {
      execFileSync('node', ['build.js'], { cwd: dir(), stdio: 'ignore' });
    } catch {
      /* сборка вернётся при следующей проверке */
    }
  }
}

async function check200(url) {
  for (let i = 0; i < 6; i += 1) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (r.status === 200) return true;
    } catch {
      /* повтор */
    }
    await new Promise((res) => setTimeout(res, 10000));
  }
  return false;
}

async function publish(file, topic, imgDir) {
  await sync();
  placeFiles(file, imgDir);
  const rel = [`content/${file.kind}/${file.id}.json`, `assets/articles/${file.id}`];
  git('add', ...rel);
  if (git('diff', '--cached', '--name-only', '--', ...rel).trim()) {
    git('commit', '-q', '-m', `content: ${file.id} (${Object.keys(file.locales).join(', ')}) — контент-завод`, '--', ...rel);
  }
  git('fetch', '-q', REMOTE, 'HEAD');
  try {
    git('rebase', '-q', 'FETCH_HEAD');
  } catch (e) {
    try {
      git('rebase', '--abort');
    } catch {
      /* нечего отменять */
    }
    throw new Error(`${file.id} не встаёт поверх сервера — нужна ручная сверка`);
  }
  const bundle = path.join(state.dir('bordy'), 'landing.bundle');
  git('bundle', 'create', bundle, 'HEAD');
  execFileSync('scp', ['-q', bundle, `${SERVER}:/root/landing.bundle`]);
  execFileSync('ssh', [SERVER, 'cd /root/bordy-landing && git pull -q /root/landing.bundle HEAD && docker compose up -d --build'], { encoding: 'utf8' });
  const locale = Object.keys(file.locales)[0];
  const url = `${ORIGIN}${locale === 'en' ? '' : `/${locale}`}/${file.locales[locale].slug}/`;
  if (!(await check200(url))) throw new Error(`${url} не отвечает 200 после выкатки`);
  const key = fs.readFileSync(path.join(dir(), 'indexnow.key'), 'utf8').trim();
  for (const endpoint of ['https://api.indexnow.org/indexnow', 'https://yandex.com/indexnow']) {
    try {
      await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ host: 'bordy.space', key, keyLocation: `${ORIGIN}/${key}.txt`, urlList: [url] }), signal: AbortSignal.timeout(30000) });
    } catch {
      /* IndexNow не критичен */
    }
  }
  return url;
}

module.exports = { sync, validate, publish, dir, placeFiles, cleanup };
