'use strict';
// Настоящий Chrome завода: отдельный профиль, порт 9223, Playwright по CDP.
// Капчу и вход не обходим — бросаем NeedHuman, человек решает сам.
const { execFileSync } = require('child_process');
const path = require('path');
const state = require('./state');

const PORT = Number(process.env.CF_CHROME_PORT || 9223);

class NeedHuman extends Error {
  constructor(reason, detail = '') {
    super(`нужен человек: ${reason}${detail ? ` (${detail})` : ''}`);
    this.reason = reason;
  }
}

// Чистая функция над document — работает и в браузере, и в тестах (linkedom).
function detectBlock(document, url) {
  const u = String(url || '');
  if (/showcaptcha|\/checkcaptcha|captcha\.(yandex|google)/.test(u)) return 'captcha';
  if (/passport\.yandex\.|accounts\.google\.com\/.*signin/.test(u)) return 'login';
  if (document.querySelector('.AdvancedCaptcha, .CheckboxCaptcha, form[action*="checkcaptcha"], #captcha-form, iframe[src*="recaptcha"]')) return 'captcha';
  return null;
}

// Выполнить fn(document, arg) в странице. fn должна быть самодостаточной (сериализуется).
function evalDoc(page, fn, arg) {
  return page.evaluate(([src, a]) => new Function('document', 'arg', `return (${src})(document, arg);`)(document, a), [fn.toString(), arg ?? null]);
}

async function alive() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

// Chrome на маке живёт и без окон, но тогда к нему не подключиться — открываем пустую вкладку.
async function ensureWindow() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  if (!list.some((t) => t.type === 'page')) await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' });
}

async function ensureChrome() {
  if (await alive()) return ensureWindow();
  const profile = path.join(state.base(), 'chrome-profile');
  execFileSync('open', ['-gna', 'Google Chrome', '--args', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank']);
  for (let i = 0; i < 30; i += 1) {
    if (await alive()) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Chrome завода не поднялся на порту ${PORT}`);
}

// Работаем в уже открытой вкладке Chrome завода (там вход в Яндекс), ничего не закрываем:
// Дмитрий видит одно окно, а не новые вкладки на каждый запрос.
async function withBrowser(fn) {
  await ensureChrome();
  const { chromium } = require('playwright-core');
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const ctx = browser.contexts()[0];
  // Вкладку входа (passport) не трогаем — там Дмитрий может как раз вводить код.
  const page = ctx.pages().find((p) => !p.url().startsWith('chrome') && !/passport\.yandex|accounts\.google/.test(p.url())) || (await ctx.newPage());
  try {
    return await fn(page);
  } finally {
    // Отключаемся от CDP, браузер и вкладка остаются.
    await browser.close().catch(() => {});
  }
}

const pause = (min, max) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));

async function guard(page) {
  const block = await evalDoc(page, detectBlock, page.url());
  if (block) throw new NeedHuman(block, page.url().slice(0, 80));
}

module.exports = { NeedHuman, detectBlock, evalDoc, withBrowser, ensureChrome, guard, pause, PORT };
