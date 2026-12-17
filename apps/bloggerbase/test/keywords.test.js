// node --test autopublish/*.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalize, slugify, stems, intent, coveredBy, cluster, dropOneWord, related, onTopic, angle, pageAudience, FOREIGN, withWordstat, wordstatLine } = require('../keywords.js');

const page = (url) => ({ url, audience: pageAudience(url), stems: stems(url.replace(/[/-]/g, ' ')) });
const PAGES = [
  '/reklama-u-blogerov',
  '/reklama-u-blogerov/vk',
  '/reklama-u-blogerov/telegram',
  '/tseny-na-reklamu-u-blogerov',
  '/blog/posevy-v-telegram-servisy',
  '/blog/top-blogerov-fitnes',
  '/blog/kak-blogeru-nayti-reklamodatelya',
  '/poisk-blogerov-dlya-reklamy',
  '/blogers/marketing-i-reklama',
  '/blogers/prodazhi',
  '/blog/gde-prodat-reklamu-v-telegram-kanale',
  '/blog/reklama-v-telegram-kanalah-ili-telegram-ads',
].map(page);

test('normalize склеивает варианты написания', () => {
  assert.equal(normalize('  Реклама у  БЛОГГЕРОВ ёлки '), 'реклама у блогеров елки');
});

test('slugify — в стиле адресов сайта', () => {
  assert.equal(slugify('Цены на рекламу у блогеров'), 'tseny-na-reklamu-u-blogerov');
  assert.equal(slugify('реклама у блогеров для wildberries 2026'), 'reklama-u-blogerov-dlya-wildberries-2026');
});

test('stems: падежи, синонимы и год не делают разных запросов', () => {
  assert.deepEqual([...stems('цена рекламы у блогеров 2026')].sort(), [...stems('tseny-na-reklamu-u-blogerov')].sort());
  assert.ok(stems('реклама в тг').has('tele'));
  assert.ok(stems('реклама вк').has('vkon') && stems('/reklama-u-blogerov/vk').has('vkon'));
  assert.ok(stems('для вб').has('vayl') && stems('для wildberries').has('vayl'));
});

test('intent: кто ищет', () => {
  assert.equal(intent('реклама у блогеров цена'), 'advertiser');
  assert.equal(intent('найти блогера для рекламы'), 'advertiser');
  assert.equal(intent('бартер с блогерами'), 'advertiser');
  assert.equal(intent('как блогеру найти рекламодателя'), 'blogger');
  assert.equal(intent('сколько брать за рекламу в телеграм канале'), 'blogger');
  assert.equal(intent('топ блогеров для рекламы'), 'advertiser');
  assert.equal(intent('самые популярные блогеры'), 'viewer');
  assert.equal(intent('сколько зарабатывает блогер'), 'viewer'); // любопытство, а не «как заработать»
  assert.equal(intent('блогеры для детей'), 'other');
});

test('FOREIGN: чужой рынок отбрасывается', () => {
  assert.ok(FOREIGN.test('реклама у блогеров украина цены'));
  assert.ok(FOREIGN.test('блогеры казахстана для рекламы'));
  assert.ok(!FOREIGN.test('реклама у блогеров москва'));
});

test('coveredBy: запрос привязывается к самой точной существующей странице', () => {
  assert.equal(coveredBy('реклама у блогеров цена', PAGES), '/tseny-na-reklamu-u-blogerov');
  assert.equal(coveredBy('реклама у блогеров вк', PAGES), '/reklama-u-blogerov/vk');
  assert.equal(coveredBy('реклама у блогеров', PAGES), '/reklama-u-blogerov');
  assert.equal(coveredBy('фитнес блогеры', PAGES), '/blog/top-blogerov-fitnes');
  assert.equal(coveredBy('реклама у блогеров по бартеру', PAGES), null);
  assert.equal(coveredBy('бартер с блогерами', [page('/blogers'), ...PAGES], 0.5), null); // каталог без темы — не «рядом»
  assert.equal(coveredBy('реклама у блогеров для wildberries', PAGES), null);
});

test('cluster: похожие запросы — одна тема, разные площадки — разные', () => {
  const rows = [
    { phrase: 'реклама у блогеров по бартеру', intent: 'advertiser', score: 5, engines: ['yandex'] },
    { phrase: 'бартер с блогерами', intent: 'advertiser', score: 3, engines: ['google'] },
    { phrase: 'реклама у блогеров для wildberries', intent: 'advertiser', score: 4, engines: ['yandex', 'google'] },
    { phrase: 'реклама у блогеров для озон', intent: 'advertiser', score: 2, engines: ['yandex'] },
  ];
  const c = cluster(rows);
  assert.equal(c.length, 3);
  assert.equal(c[0].main, 'реклама у блогеров по бартеру');
  assert.deepEqual(c[0].queries, ['реклама у блогеров по бартеру', 'бартер с блогерами']);
  assert.deepEqual(c[0].engines, ['google', 'yandex']);
  assert.equal(c[0].score, 8);
});

test('dropOneWord: выкидываем только слово-обёртку, без висячих предлогов', () => {
  assert.deepEqual(dropOneWord('сервис поиска блогеров'), ['поиска блогеров']);
  assert.deepEqual(dropOneWord('платформы для поиска блогеров'), ['поиска блогеров']);
  assert.deepEqual(dropOneWord('маркировка рекламы у блогеров'), []); // нет обёртки — нечего выкидывать
  assert.deepEqual(dropOneWord('поиск блогеров'), []);
});

test('related: расширение не меняет предмет и площадку', () => {
  assert.ok(related('поиск блогеров для рекламы', 'сервис поиска блогеров'));
  assert.ok(related('yoloco поиск блоггеров', 'сервис поиска блогеров'));
  assert.ok(!related('сервис доставки', 'сервис поиска блогеров'));
  assert.ok(!related('реклама у подъезда', 'реклама у блогеров'));
  assert.ok(related('реклама у блоггеров цена', 'реклама у блогеров'));
  assert.ok(!related('поиск блогеров в инстаграм', 'поиск блогеров вк'));
  assert.ok(!related('блогеры для рекламы в инстаграм', 'ютуб блогеры для рекламы'));
  assert.ok(!related('реклама у блогеров цена', 'маркировка рекламы у блогеров'));
  assert.ok(!related('реклама у блогеров по бартеру', 'агентство рекламы у блогеров'));
  assert.ok(!related('православные блогеры', 'блогеры правильное питание'));
});

test('intent: ищут конкретного человека или работу — не наш клиент', () => {
  assert.equal(intent('найти блогера по фото'), 'viewer');
  assert.equal(intent('найти блогера на хуторе у ларисы'), 'viewer');
  assert.equal(intent('как найти блогера на бусти'), 'viewer');
  assert.equal(intent('найти блогера для рекламы'), 'advertiser');
  assert.equal(intent('поиск блогеров в вк'), 'advertiser');
  assert.equal(intent('как найти блогера в телеграмме'), 'advertiser');
  assert.equal(intent('найти блогера по видео'), 'viewer');
  assert.equal(intent('инфлюенс маркетинг вакансии'), 'other');
  assert.equal(intent('инфлюенс маркетинг как пишется'), 'other');
  assert.equal(intent('реклама в своем телеграм канале'), 'blogger');
});

test('coveredBy: похожие начала слов не склеивают разные темы', () => {
  assert.equal(coveredBy('найти блогера для рекламы', PAGES), '/poisk-blogerov-dlya-reklamy');
  assert.equal(coveredBy('маркировка рекламы у блогеров', PAGES), null);
  assert.equal(coveredBy('продвижение через блогеров', PAGES), null);
  assert.equal(coveredBy('сколько стоит реклама у блогера', PAGES), '/tseny-na-reklamu-u-blogerov');
  assert.equal(coveredBy('стоимость рекламы у блогеров', PAGES), '/tseny-na-reklamu-u-blogerov');
});

test('cluster: половинное совпадение — разные статьи', () => {
  const c = cluster([
    { phrase: 'инфлюенс маркетинг агентство', intent: 'advertiser', score: 5, engines: ['yandex'] },
    { phrase: 'инфлюенс маркетинг примеры', intent: 'advertiser', score: 3, engines: ['yandex'] },
    { phrase: 'таргетированная реклама в телеграмме', intent: 'advertiser', score: 3, engines: ['yandex'] },
    { phrase: 'поиск блогеров для рекламы телеграм', intent: 'advertiser', score: 2, engines: ['yandex'] },
  ]);
  assert.equal(c.length, 4);
});

test('coveredBy: запрос блогера не закрывается страницей для рекламодателя', () => {
  assert.equal(pageAudience('/blog/kak-blogeru-nayti-reklamodatelya'), 'blogger');
  assert.equal(pageAudience('/poisk-blogerov-dlya-reklamy'), 'advertiser');
  assert.equal(intent('как блогеру найти рекламу'), 'blogger');
  assert.equal(intent('как найти рекламу для блогера'), 'blogger');
  assert.equal(intent('блогеры для рекламы'), 'advertiser');
  assert.equal(coveredBy('как блогеру найти рекламу', PAGES, 0.75, 'blogger'), null);
  assert.equal(coveredBy('реклама в своем телеграм канале', PAGES, 0.75, 'blogger'), '/blog/gde-prodat-reklamu-v-telegram-kanale');
  assert.equal(coveredBy('реклама в телеграм каналах', PAGES, 0.75, 'advertiser'), '/blog/reklama-v-telegram-kanalah-ili-telegram-ads');
});

test('angle: у темы есть свой угол из наших данных или честное «нет»', () => {
  assert.match(angle('сколько стоит реклама у блогера с миллионом подписчиков'), /медиан/);
  assert.match(angle('реклама у блогеров для вайлдберриз'), /wildberries/i);
  assert.match(angle('монетизация канала на ютубе'), /рекламн/);
  assert.doesNotMatch(angle('монетизация канала на ютубе'), /начинают продавать/);
  assert.match(angle('реклама у блогеров для озон'), /ручной проверки/);
  assert.doesNotMatch(angle('реклама у блогеров для озон'), /уже покупают/);
  assert.equal(angle('инфлюенс маркетинг агентство'), null);
});

test('onTopic: бриф не уходит с площадки и предмета', () => {
  assert.ok(onTopic('биржа рекламы вконтакте и биржи для групп', 'биржа рекламы вконтакте'));
  assert.ok(onTopic('реклама вконтакте как настроить', 'биржа рекламы вконтакте'));
  assert.ok(!onTopic('биржа рекламы в телеграм', 'биржа рекламы вконтакте'));
  assert.ok(onTopic('тревел блогеры по россии', 'тревел блогеры'));
  assert.ok(!onTopic('блогеры путешественники', 'тревел блогеры')); // другая фраза ниши — у неё своя запись
  assert.ok(onTopic('платформы для поиска блогеров', 'сервис поиска блогеров'));
  assert.ok(!onTopic('интеграция рекламы в вк', 'интеграция рекламы на рутубе')); // 3 основы: держит только правило площадки
});

test('Wordstat: частичный сбой не выдаётся за «ключа нет», оговорка о дате — при любом числе', async () => {
  class Unavailable extends Error {}
  let calls = 0;
  const ws = {
    Unavailable,
    STALE_NOTE: 'данные Wordstat API — до 2026-10-07',
    top: async () => {
      if (++calls > 1) throw new Unavailable('квота');
      return { totalCount: 123 };
    },
  };
  const topics = [{ main: 'тема 1' }, { main: 'тема 2' }];
  const r = await withWordstat(topics, 10, ws);
  assert.equal(r.status, 'partial');
  assert.equal(r.note, ws.STALE_NOTE);
  assert.equal(topics[0].wordstat, 123);
  assert.equal(topics[1].wordstat, undefined);
  const line = wordstatLine(r);
  assert.match(line, /частично/);
  assert.match(line, /2026-10-07/);
  assert.doesNotMatch(line, /Ключа Wordstat нет/);
});

test('Wordstat: полный ответ несёт оговорку, отказ с первого запроса — «нет чисел»', async () => {
  class Unavailable extends Error {}
  const ok = { Unavailable, STALE_NOTE: 'до 2026-10-07', top: async () => ({ totalCount: 5 }) };
  const full = await withWordstat([{ main: 'а' }], 10, ok);
  assert.deepEqual(full, { status: 'full', note: 'до 2026-10-07', error: null });
  assert.match(wordstatLine(full), /2026-10-07/);

  const no = { Unavailable, STALE_NOTE: 'до 2026-10-07', top: async () => { throw new Unavailable('нет ключа'); } };
  const none = await withWordstat([{ main: 'а' }], 10, no);
  assert.equal(none.status, 'none');
  assert.equal(none.note, null);
  assert.match(wordstatLine(none), /Чисел Wordstat нет/);
});
