'use strict';
// IndexNow: сообщить Яндексу и Bing, что страница вышла. Отправлено — ещё не в индексе (seo-machine):
// это лишь просьба обойти страницу, проверка индекса — отдельно (Search Console / Вебмастер).
async function ping({ host, key, urls, fetchImpl = fetch }) {
  const out = [];
  for (const endpoint of ['https://api.indexnow.org/indexnow', 'https://yandex.com/indexnow']) {
    try {
      const r = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host, key, keyLocation: `https://${host}/${key}.txt`, urlList: urls }),
        signal: AbortSignal.timeout(30000),
      });
      out.push({ endpoint, status: r.status });
    } catch (e) {
      out.push({ endpoint, status: null, error: e.message }); // сбой пинга публикацию не отменяет
    }
  }
  return out;
}

module.exports = { ping };
