'use strict';
// Позвать поисковики на новую статью сразу после публикации (IndexNow отправляет само приложение) и проверять,
// вошла ли она в индекс Яндекса:
// - Яндекс.Вебмастер — очередь переобхода и «страницы в поиске» (официальный API, токен YANDEX_WEBMASTER_TOKEN);
// - Google — повторная отправка карты сайта в Search Console (сервисному аккаунту нужен полный доступ к ресурсу).
// Кнопки «Запросить индексирование» для статей в API Google нет: Indexing API — только вакансии и трансляции.
// Нет токена или доступа — шаг пропускается с причиной, публикация от этого не падает.
const { readEnv } = require('./distribution/publishers');

const YA = 'https://api.webmaster.yandex.net/v4';

function config(app) {
  const c = app.crawl || {};
  const env = { ...readEnv(c.envFile), ...process.env };
  return { site: c.site || null, sitemap: c.sitemap || null, gscSite: app.gscSite || null, yandexToken: env.YANDEX_WEBMASTER_TOKEN || null };
}

async function yaFetch(token, url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { authorization: `OAuth ${token}`, 'content-type': 'application/json', ...(opts.headers || {}) }, signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Яндекс.Вебмастер: HTTP ${r.status} ${j.error_message || j.error_code || ''}`.trim());
  return j;
}

// host_id сайта в Вебмастере («https:blogger-base.ru:443»): ищем среди сайтов пользователя по адресу.
async function yandexHost(token, site, f = yaFetch) {
  const { user_id: uid } = await f(token, `${YA}/user`);
  const { hosts = [] } = await f(token, `${YA}/user/${uid}/hosts`);
  const want = new URL(site).host.replace(/^www\./, '');
  const h = hosts.find((x) => new URL(x.unicode_host_url || x.ascii_host_url).host.replace(/^www\./, '') === want);
  if (!h) throw new Error(`Яндекс.Вебмастер: сайта ${want} нет в аккаунте`);
  return { uid, hostId: h.host_id };
}

async function yandexRecrawl(token, site, url, f = yaFetch) {
  const { uid, hostId } = await yandexHost(token, site, f);
  await f(token, `${YA}/user/${uid}/hosts/${encodeURIComponent(hostId)}/recrawl/queue`, { method: 'POST', body: JSON.stringify({ url }) });
  return 'в очереди на обход';
}

// Адреса из «Страницы в поиске» Вебмастера (выборка до limit, свежие сначала).
async function yandexInSearch(token, site, { f = yaFetch, limit = 500 } = {}) {
  const { uid, hostId } = await yandexHost(token, site, f);
  const urls = new Set();
  for (let offset = 0; offset < limit; offset += 100) {
    const j = await f(token, `${YA}/user/${uid}/hosts/${encodeURIComponent(hostId)}/search-urls/in-search/samples?offset=${offset}&limit=100`);
    for (const s of j.samples || []) urls.add(norm(s.url));
    if (!j.samples || j.samples.length < 100) break;
  }
  return urls;
}

const norm = (u) => String(u).replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

async function gscSitemap(gscSite, sitemap, fetchImpl = fetch) {
  const tok = await require('./keywords/gsc').token('https://www.googleapis.com/auth/webmasters');
  const r = await fetchImpl(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(gscSite)}/sitemaps/${encodeURIComponent(sitemap)}`, { method: 'PUT', headers: { authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(30000) });
  if (r.status === 403) throw new Error('Search Console: у сервисного аккаунта нет полного доступа к ресурсу');
  if (!r.ok) throw new Error(`Search Console: HTTP ${r.status}`);
  return 'карта сайта отправлена';
}

// Вызывается после публикации. Возвращает строки для лога/уведомления.
async function request(app, url, { recrawl = yandexRecrawl, sitemap = gscSitemap } = {}) {
  const c = config(app);
  const out = [];
  if (!c.site) return out;
  if (c.yandexToken) out.push(`Яндекс: ${await recrawl(c.yandexToken, c.site, url).catch((e) => e.message)}`);
  else out.push('Яндекс.Вебмастер: нет YANDEX_WEBMASTER_TOKEN — пропуск');
  if (c.gscSite && c.sitemap) out.push(`Google: ${await sitemap(c.gscSite, c.sitemap).catch((e) => e.message)}`);
  return out;
}

module.exports = { request, config, yandexHost, yandexRecrawl, yandexInSearch, gscSitemap, norm };
