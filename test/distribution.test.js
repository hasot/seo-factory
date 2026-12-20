'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CF_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-dist-'));
process.env.CF_NO_TG = '1';
const dist = require('../core/distribution');
const { check, overlap, foreignNumbers } = require('../core/distribution/checks');
const pub = require('../core/distribution/publishers');
const state = require('../core/state');

const ORIGINAL = 'Средняя цена рекламы у блогера в Telegram — 1 500 рублей за тысячу просмотров. Микроблогеры дают вовлечённость 4% против 1% у крупных каналов. Перед покупкой проверьте охваты за 30 дней и долю ботов в подписчиках. '.repeat(3);
const LINK = 'https://blogger-base.ru/blog/a?utm_source=telegram&utm_medium=distribution&utm_campaign=a';
const TG = { id: 'telegram', name: 'Telegram-канал', format: 'summary', minChars: 50, maxChars: 1000, utm: true, method: 'api', perWeek: 7, secrets: ['TG_CHANNEL_TOKEN', 'TG_CHANNEL'] };

test('check: length limit, link, UTM ban, duplicate and invented numbers', () => {
  const good = `# Цена рекламы\n\nСколько платить блогеру в Telegram: в среднем 1 500 рублей за тысячу просмотров, а у маленьких каналов вовлечённость выше — 4%. Смотрите охваты, а не подписчиков.\n${LINK}`;
  assert.equal(check(good, { platform: TG, originalText: ORIGINAL, link: LINK }).ok, true);
  const long = good.replace('Смотрите', 'х'.repeat(1100));
  assert.match(check(long, { platform: TG, originalText: ORIGINAL, link: LINK }).errors.join(' '), /лимит/);
  assert.match(check(good.replace(LINK, ''), { platform: TG, originalText: ORIGINAL, link: LINK }).errors.join(' '), /ссылки/);
  const sostav = { ...TG, name: 'Sostav', utm: false };
  assert.match(check(good, { platform: sostav, originalText: ORIGINAL, link: LINK }).errors.join(' '), /UTM/);
  assert.match(check(`${ORIGINAL.slice(0, 600)}\n${LINK}`, { platform: TG, originalText: ORIGINAL, link: LINK }).errors.join(' '), /дубль/);
  assert.match(check(good.replace('4%', '17%'), { platform: TG, originalText: ORIGINAL, link: LINK }).errors.join(' '), /17%/);
});

test('overlap and foreignNumbers ignore links and count only real numbers', () => {
  assert.equal(overlap('совсем другой текст про иное', ORIGINAL), 0);
  assert.deepEqual(foreignNumbers('1 500 рублей и 4% — https://x.ru/blog/2026-12', ORIGINAL), []);
  assert.deepEqual(foreignNumbers('В 2025 году', ORIGINAL), ['2025']);
});

test('withUtm marks the link unless the platform forbids UTM', () => {
  assert.equal(dist.withUtm('https://s.ru/blog/a', { id: 'vk', utm: true }, 'a'), 'https://s.ru/blog/a?utm_source=vk&utm_medium=distribution&utm_campaign=a');
  assert.equal(dist.withUtm('https://s.ru/blog/a', { id: 'sostav', utm: false }, 'a'), 'https://s.ru/blog/a');
});

test('paceOk: perWeek and perMonth windows per platform', () => {
  const e = (date, platform = 'sostav') => ({ platform, status: 'manual', createdAt: date });
  assert.equal(dist.paceOk([e('2026-12-01'), e('2026-12-10'), e('2026-12-15')], { id: 'sostav', perMonth: 4 }, '2026-12-20'), true);
  assert.equal(dist.paceOk([e('2026-12-01'), e('2026-12-10'), e('2026-12-15'), e('2026-12-19')], { id: 'sostav', perMonth: 4 }, '2026-12-20'), false);
  assert.equal(dist.paceOk([e('2026-12-19', 'telegram')], { id: 'telegram', perWeek: 1 }, '2026-12-20'), false);
  assert.equal(dist.paceOk([e('2026-12-12', 'telegram')], { id: 'telegram', perWeek: 1 }, '2026-12-20'), true);
});

test('dueArticles waits for waitDays and the index (Google or Yandex), at most maxWaitDays', () => {
  const app = { name: 'due-app', gscSite: 'sc-domain:x', distribution: { enabled: true, waitDays: 7, platforms: {} } };
  fs.writeFileSync(path.join(state.dir(app.name), 'pace.json'), JSON.stringify({ published: [
    { id: 'old-indexed', date: '2026-12-10', url: 'https://x.ru/blog/a', inspection: { indexed: true } },
    { id: 'old-not-indexed', date: '2026-12-10', url: 'https://x.ru/blog/b', inspection: { indexed: false } },
    { id: 'yandex-only', date: '2026-12-10', url: 'https://x.ru/blog/y', inspection: { indexed: false }, yandex: { indexed: true } },
    { id: 'stale', date: '2026-12-01', url: 'https://x.ru/blog/s', inspection: { indexed: false } },
    { id: 'fresh', date: '2026-12-18', url: 'https://x.ru/blog/c', inspection: { indexed: true } },
  ] }));
  assert.deepEqual(dist.dueArticles(app, '2026-12-20').map((x) => x.id), ['old-indexed', 'yandex-only', 'stale']);
  assert.deepEqual(dist.dueArticles({ ...app, gscSite: null }, '2026-12-20').map((x) => x.id), ['old-indexed', 'old-not-indexed', 'yandex-only', 'stale']);
});

test('registry: every platform has id, format and method; research ones are skipped', () => {
  for (const p of dist.REGISTRY.platforms) {
    assert.ok(p.id && p.name && p.format && p.method && p.status, p.id);
    if (['summary', 'adapted'].includes(p.format) && p.method !== 'mirror') assert.ok(p.maxChars, `${p.id}: нужен maxChars`);
  }
  assert.ok(!dist.REGISTRY.platforms.some((p) => ['vc', 'habr', 'medium', 'livejournal'].includes(p.id)), 'площадки из чёрного списка не в реестре');
});

function makeApp(name, extra = {}) {
  return { name, distribution: { enabled: true, waitDays: 0, approveFirst: 1, maxPerRun: 5, platforms: { telegram: {}, teletype: { account: true }, sostav: { account: false }, spark: {}, dzen: {} } }, ...extra };
}

const writer = (texts) => async ({ vars }) => {
  fs.writeFileSync(vars.OUT, texts(vars));
  return { ok: true };
};
const summaryText = (v) => `# Цена\n\nВ Telegram реклама у блогера стоит в среднем 1 500 рублей за тысячу просмотров, а маленькие каналы вовлекают сильнее — 4% против 1%. Главное перед покупкой — охваты за последний месяц и доля ботов среди подписчиков: подписчиков можно накрутить, а живые просмотры — нет. Поэтому сравнивайте каналы по цене просмотров.\n${v.LINK}`;
const adaptedText = (v) => `# Как не переплатить блогеру\n\n${'Маркетологу важно смотреть не на подписчиков, а на реальные просмотры и вовлечённость аудитории. '.repeat(40)}\n\nПолная версия: ${v.LINK}`;

test('run: API platform waits for approval first, manual platform gets a pack, no account / research / mirror are skipped', async () => {
  const app = makeApp('run-app');
  const sent = [];
  const api = { telegram: async ({ text, env }) => { sent.push({ text, env }); return 'https://t.me/bb/1'; } };
  const r = await dist.run(app, {
    today: '2026-12-20', urls: ['https://blogger-base.ru/blog/a'], fetchText: async () => `<h1>Цена</h1><article><p>${ORIGINAL}</p></article>`,
    runWriter: writer((v) => (v.FORMAT === 'summary' ? summaryText(v) : adaptedText(v))), env: { TG_CHANNEL_TOKEN: 't', TG_CHANNEL: '@bb' }, api,
  });
  const text = r.report.join('\n');
  assert.match(text, /Sostav.*аккаунт не отмечен/);
  assert.doesNotMatch(text, /Spark|Дзен/);
  assert.match(text, /Telegram-канал: версия ждёт «да»/);
  assert.match(text, /Teletype: пакет/);
  assert.equal(sent.length, 0, 'первая публикация на площадке — только после одобрения');
  const lines = dist.summary(app, { env: { TG_CHANNEL_TOKEN: 't', TG_CHANNEL: '@bb' } }).join('\n');
  assert.match(lines, /a--telegram — одобрить/);
  assert.match(lines, /Дзен \[summary, mirror\] — копирует telegram/);
  const url = await dist.approve(app, 'a--telegram', { env: { TG_CHANNEL_TOKEN: 't', TG_CHANNEL: '@bb' }, api });
  assert.equal(url, 'https://t.me/bb/1');
  assert.equal(sent.length, 1);
});

test('telegram publisher sends the body without the title and returns the post link', async () => {
  let body;
  const url = await pub.API.telegram({ text: '# Заголовок\n\nтекст поста', env: { TG_CHANNEL_TOKEN: 't', TG_CHANNEL: '@bb' }, fetchImpl: async (u, o) => { body = JSON.parse(o.body); return { ok: true, json: async () => ({ ok: true, result: { message_id: 5 } }) }; } });
  assert.equal(url, 'https://t.me/bb/5');
  assert.equal(body.text, 'текст поста');
  assert.equal(body.chat_id, '@bb');
});

test('run: after approveFirst approvals the API platform publishes by itself', async () => {
  const app = makeApp('auto-app');
  const api = { telegram: async () => 'https://t.me/bb/2' };
  const deps = { today: '2026-12-20', fetchText: async () => `<article><p>${ORIGINAL}</p></article>`, runWriter: writer((v) => (v.FORMAT === 'summary' ? summaryText(v) : adaptedText(v))), env: { TG_CHANNEL_TOKEN: 't', TG_CHANNEL: '@bb' }, api };
  await dist.run(app, { ...deps, urls: ['https://blogger-base.ru/blog/a'] });
  await dist.approve(app, 'a--telegram', deps);
  const r = await dist.run(app, { ...deps, urls: ['https://blogger-base.ru/blog/b'] });
  assert.match(r.report.join('\n'), /✅ b → Telegram-канал: https:\/\/t\.me\/bb\/2/);
});

test('run: a version that fails checks twice is recorded as failed, nothing is published', async () => {
  const app = makeApp('fail-app', { distribution: { enabled: true, waitDays: 0, platforms: { telegram: { auto: true } } } });
  let calls = 0;
  const r = await dist.run(app, {
    today: '2026-12-20', urls: ['https://blogger-base.ru/blog/a'], fetchText: async () => `<article><p>${ORIGINAL}</p></article>`,
    runWriter: writer(() => { calls += 1; return '# x\n\nбез ссылки'; }), env: { TG_CHANNEL_TOKEN: 't', TG_CHANNEL: '@bb' }, api: { telegram: async () => assert.fail('не публикуем') },
  });
  assert.equal(calls, 2, 'одна попытка исправить по замечаниям');
  assert.match(r.report.join('\n'), /❌ a → Telegram-канал: .*ссылки/);
});

test('run: disabled distribution does nothing without explicit --url', async () => {
  const r = await dist.run({ name: 'off-app' }, { today: '2026-12-20' });
  assert.match(r.report[0], /выключена/);
});

test('verify: status, link to the original and noindex', async () => {
  const ok = await pub.verify('https://teletype.in/@bb/x', 'https://blogger-base.ru/blog/a', { fetchImpl: async () => ({ ok: true, status: 200, text: async () => '<a href="https://blogger-base.ru/blog/a?utm_source=teletype">x</a>' }) });
  assert.equal(ok.ok, true);
  const bad = await pub.verify('https://teletype.in/@bb/x', 'https://blogger-base.ru/blog/a', { fetchImpl: async () => ({ ok: true, status: 200, text: async () => '<meta name="robots" content="noindex">' }) });
  assert.match(bad.errors.join(' '), /ссылки.*|noindex/);
  assert.equal(bad.errors.length, 2);
});

test('vk publisher posts from the group with the article link attached', async () => {
  let body;
  const url = await pub.API.vk({ text: '# t\n\nтекст', link: 'https://s.ru/blog/a', env: { VK_TOKEN: 'k', VK_GROUP_ID: '123' }, fetchImpl: async (u, o) => { body = o.body; return { ok: true, json: async () => ({ response: { post_id: 7 } }) }; } });
  assert.equal(url, 'https://vk.com/wall-123_7');
  assert.equal(body.get('owner_id'), '-123');
  assert.equal(body.get('from_group'), '1');
  assert.equal(body.get('message'), 'текст');
});
