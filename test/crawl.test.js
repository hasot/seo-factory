'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crawl = require('../core/crawl');

test('yandexRecrawl finds the host and queues the url', async () => {
  const calls = [];
  const f = async (token, url, opts = {}) => {
    calls.push([url.replace('https://api.webmaster.yandex.net/v4', ''), opts.method || 'GET', opts.body || '']);
    if (url.endsWith('/user')) return { user_id: 7 };
    if (url.endsWith('/hosts')) return { hosts: [{ host_id: 'https:other.ru:443', unicode_host_url: 'https://other.ru' }, { host_id: 'https:blogger-base.ru:443', unicode_host_url: 'https://blogger-base.ru' }] };
    return {};
  };
  assert.equal(await crawl.yandexRecrawl('t', 'https://blogger-base.ru', 'https://blogger-base.ru/blog/a', f), 'в очереди на обход');
  assert.deepEqual(calls[2], ['/user/7/hosts/https%3Ablogger-base.ru%3A443/recrawl/queue', 'POST', JSON.stringify({ url: 'https://blogger-base.ru/blog/a' })]);
});

test('yandexRecrawl fails clearly when the site is not in the account', async () => {
  const f = async (t, url) => (url.endsWith('/user') ? { user_id: 1 } : { hosts: [] });
  await assert.rejects(crawl.yandexRecrawl('t', 'https://blogger-base.ru', 'https://blogger-base.ru/a', f), /нет в аккаунте/);
});

test('request: no token → skipped with a reason; errors do not throw', async () => {
  const prev = process.env.YANDEX_WEBMASTER_TOKEN;
  delete process.env.YANDEX_WEBMASTER_TOKEN;
  try {
    const app = { gscSite: 'sc-domain:x.ru', crawl: { site: 'https://x.ru', sitemap: 'https://x.ru/sitemap.xml' } };
    const out = await crawl.request(app, 'https://x.ru/a', { sitemap: async () => { throw new Error('Search Console: нет полного доступа'); } });
    assert.deepEqual(out, ['Яндекс.Вебмастер: нет YANDEX_WEBMASTER_TOKEN — пропуск', 'Google: Search Console: нет полного доступа']);
    process.env.YANDEX_WEBMASTER_TOKEN = 'tok';
    const out2 = await crawl.request(app, 'https://x.ru/a', { recrawl: async (t, site, url) => `${t} ${site} ${url}`, sitemap: async () => 'ok' });
    assert.deepEqual(out2, ['Яндекс: tok https://x.ru https://x.ru/a', 'Google: ok']);
    assert.deepEqual(await crawl.request({}, 'https://x.ru/a'), [], 'apps without crawl config do nothing');
  } finally {
    if (prev === undefined) delete process.env.YANDEX_WEBMASTER_TOKEN;
    else process.env.YANDEX_WEBMASTER_TOKEN = prev;
  }
});
