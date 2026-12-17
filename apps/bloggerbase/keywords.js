#!/usr/bin/env node
// Темы /blog по тому, что люди реально набирают в поиске, — без ключа Wordstat.
//
//   node autopublish/keywords.js discover [--quick] [--limit 30]
//       Раскрывает стартовые фразы (keyword-seeds.json) поисковыми подсказками
//       Яндекса и Google: фраза, затем фраза + каждая буква. Подсказки — это
//       продолжения того, что люди реально начинают печатать, — формулировки,
//       а не объём: чисел нет, вес темы — эвристика. Если заведён ключ
//       Wordstat, к главным запросам тем добавляется число запросов в месяц.
//       Дальше: убирает чужую географию, делит по намерению (рекламодатель /
//       блогер / зритель), сверяет с картой сайта и группирует в темы.
//       Отчёт — Markdown в stdout, полные данные —
//       ~/.bloggerbase-autopublish/keywords/<дата>.json (у каждой темы черновик
//       записи для topics.json). В topics.json сам ничего не пишет: тему
//       утверждает человек, иначе это опять поток однотипных страниц.
//
//   node autopublish/keywords.js brief <work-dir> --niche "<ниша>" | --topic <slug>
//       Запасной бриф для писателя, когда Wordstat недоступен: тот же формат
//       queries.json, но count: null — формулировки без частоты.
//
// Подсказки кэшируются на 14 дней в ~/.bloggerbase-autopublish/suggest/.
// Коды выхода: 0 — ок, 4 — подсказки недоступны (сеть).
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const STATE = require('../../core/state').dir('bloggerbase');
const CACHE = path.join(STATE, 'suggest');
const CACHE_TTL_MS = 14 * 24 * 3600 * 1000;
const SITE = 'https://blogger-base.ru';
const ALPHABET = 'абвгдежзийклмнопрстуфхцчшщэюя'.split('');

class Unavailable extends Error {}

// ─── Текст ───────────────────────────────────────────────────────────────────

/** Регистр, ё, «блоггер» и лишние пробелы не должны плодить разные запросы. */
function normalize(s) {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/блогг/g, 'блог')
    .replace(/[«»"“”„]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh',
  щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};
const translit = (s) => [...s].map((c) => TRANSLIT[c] ?? c).join('');

/** Slug в стиле сайта (tseny-na-reklamu-u-blogerov). */
function slugify(s) {
  return translit(normalize(s))
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70)
    .replace(/-+$/, '');
}

// Служебные слова в латинице: и запросы, и slug'и сравниваются после транслита.
const STOP = new Set(['u', 'v', 'na', 'dlya', 'i', 's', 'so', 'po', 'o', 'ob', 'ot', 'kak', 'gde', 'chto', 'eto', 'li',
  'ili', 'k', 'iz', 'za', 'pri', 'bez', 'do', 'mne', 'svoem', 'svoy', 'svoey', 'cherez', 'top', 'blog', 'skolko']);
// Одно и то же разными словами. Ключ — первые 4 буквы после транслита.
const ALIAS = {
  tg: 'tele', vk: 'vkon', yout: 'yutu', wb: 'vayl', vb: 'vayl', wild: 'vayl', rils: 'reel',
  nayt: 'pois', // найти блогера = поиск блогеров
  stoi: 'tsen', // сколько стоит, стоимость = цена
};
// Разные слова с одинаковым началом: без этого «маркировка» = «маркетинг»,
// «продвижение» = «продажи», «рекламодатель» = «реклама».
const PREFIX = [['reklamodat', 'rdat'], ['markir', 'mrkr'], ['prodvi', 'prdv']];

/**
 * Содержательные основы запроса или slug'а: транслит, без служебных слов и
 * чисел (год не делает отдельной страницы), первые 4 буквы. Грубо, но этого
 * хватает, чтобы «реклама у блогеров цена» совпала с /tseny-na-reklamu-u-blogerov.
 */
function stems(text) {
  const words = translit(normalize(text)).split(/[^a-z0-9]+/).filter(Boolean);
  const out = new Set();
  for (const w of words) {
    if (STOP.has(w) || /^\d+$/.test(w)) continue;
    const k = PREFIX.find(([p]) => w.startsWith(p))?.[1] ?? ALIAS[w] ?? ALIAS[w.slice(0, 4)] ?? w.slice(0, 4);
    // «блогеров» → «blog»: слово есть почти в каждом запросе и адресе, тему не различает.
    if (k.length >= 2 && !STOP.has(k)) out.add(k);
  }
  return out;
}

const jaccard = (a, b) => {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter || 1);
};

// ─── Отбор ───────────────────────────────────────────────────────────────────

// Сайт продаёт доступ к русскоязычным блогерам рекламодателям из России;
// «реклама у блогеров украина цены» — чужой рынок, страница под него не нужна.
const FOREIGN = /украин|беларус|белорус|казахстан|узбекистан|кыргыз|киргиз|армени|грузи[ия]|молдов|азербайдж|минск|киев|алмат|астан[аеы]|ташкент|бишкек/;

/**
 * Кто это ищет. Порядок важен: «как блогеру найти рекламодателя» — блогер,
 * хотя в нём есть «реклам»; «топ блогеров для рекламы» — рекламодатель,
 * хотя в нём есть «топ».
 */
function intent(q) {
  // Ищут работу или правописание — не страница для покупателя рекламы.
  if (/ваканси|резюме|как пишется|курсы|обучение|зарплат/.test(q)) return 'other';
  // «найти блогера по фото / на хуторе у ларисы / на бусти» — ищут конкретного
  // человека, которого видели, а не канал для рекламы.
  if (!/реклам|бартер|сотрудн|интеграц/.test(q)) {
    if (/блогер\S* по (фото|видео|описанию|нику|имени|голосу|ссылке|лицу)/.test(q)) return 'viewer';
    if (/(найти|найд\S*) блогер\S* (на|в|из) /.test(q) && !/ (вк|вконтакте|ютуб\S*|youtube|телеграм\S*|тг|инст\S*|тик ?ток\S*|дзен\S*|rutube|рутуб\S*|макс\S*|max)( |$)/.test(q)) {
      return 'viewer';
    }
  }
  if (/монетизац|заработ|продать рекламу|продавать рекламу|сколько брать|стать блогер|медиакит|рекламодател|как блогеру|для блогер(а|ов)( |$)|в своем (\S+ )?(канале|блоге)|прайс блогер/.test(q)) {
    return 'blogger';
  }
  if (/реклам|интеграц|посев|бартер|закуп|инфлюенс|influenc|амбассадор|(найти|поиск|подбор|база|каталог|контакты|сотрудничеств\S*) блогер|биржа|биржи|агентств|маркировк|erid|ерид|договор|тз |охват|cpm|коллаборац|продвижени/.test(q)) {
    return 'advertiser';
  }
  if (/смотреть|лучш|топ |популярн|рейтинг|самы[ей]|известн|подписчик|сколько зарабатыва|биограф|возраст|жена|муж |девушк|парень|умер|скандал/.test(q)) {
    return 'viewer';
  }
  return 'other';
}

/**
 * Вес подсказки — эвристика отбора, НЕ частота запроса: позиция в выдаче плюс
 * двойной вес для голой стартовой фразы. Подсказки — не список самых частых
 * запросов (так прямо пишет Google), а вес ещё и растёт от того, сколько
 * стартовых фраз мы выбрали рядом с темой. Сравнивать темы по весу можно
 * только грубо; объём даёт Wordstat (withWordstat).
 */
function score(position, isBareSeed) {
  return ((10 - Math.min(position, 9)) / 10) * (isBareSeed ? 2 : 1);
}

let topicAudience = null;
/** Для кого страница: у статей /blog — audience из topics.json, остальное сайта продаёт рекламодателям. */
function pageAudience(url) {
  const m = url.match(/^\/blog\/([^/ ]+)/);
  if (m) {
    topicAudience ??= new Map(require('./topics.json').topics.map((t) => [t.slug, t.audience]));
    if (topicAudience.get(m[1])) return topicAudience.get(m[1]);
  }
  return 'advertiser';
}

/**
 * Кандидат «эта страница уже про этот запрос»: основы запроса почти целиком
 * есть в её адресе, и страница для той же аудитории (запрос блогера «как найти
 * рекламу» — не про страницу рекламодателя «как найти блогера»). Совпадение
 * адреса — повод проверить страницу, а не доказательство, что она отвечает.
 */
function coveredBy(q, pages, min = 0.75, who = null) {
  const s = stems(q);
  if (s.size === 0) return null;
  let best = null;
  for (const p of pages) {
    if (who && p.audience && p.audience !== who) continue;
    let inter = 0;
    for (const x of s) if (p.stems.has(x)) inter++;
    const containment = inter / s.size;
    if (containment < min) continue;
    const extra = p.stems.size - inter;
    if (!best || containment > best.containment || (containment === best.containment && extra < best.extra)) {
      best = { url: p.url, containment, extra };
    }
  }
  return best?.url ?? null;
}

/**
 * Тот же вопрос: основы почти совпадают (Jaccard > 0.5) или короткий запрос
 * целиком входит в длинный и отличается на одно слово («бартер с блогерами» ⊂
 * «реклама у блогеров по бартеру»). Половинного совпадения мало: «инфлюенс
 * маркетинг агентство» и «… примеры» — разные статьи.
 */
function sameQuestion(a, b) {
  if (jaccard(a, b) > 0.5) return true;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  return small.size > 0 && big.size - small.size === 1 && [...small].every((x) => big.has(x));
}

/** Жадная группировка: запрос идёт в тему, чей главный запрос задаёт тот же вопрос. */
function cluster(rows) {
  const clusters = [];
  for (const r of [...rows].sort((a, b) => b.score - a.score)) {
    const s = stems(r.phrase);
    const c = clusters.find((x) => x.intent === r.intent && sameQuestion(s, x.stems));
    if (c) c.members.push(r);
    else clusters.push({ head: r, intent: r.intent, stems: s, members: [r] });
  }
  return clusters
    .map((c) => ({
      main: c.head.phrase,
      intent: c.intent,
      score: Math.round(c.members.reduce((a, m) => a + m.score, 0) * 10) / 10,
      engines: [...new Set(c.members.flatMap((m) => m.engines))].sort(),
      queries: c.members.map((m) => m.phrase),
    }))
    .sort((a, b) => b.score - a.score);
}

// ─── Свой угол ───────────────────────────────────────────────────────────────

// Чем статья на эту тему будет отличаться от десятка таких же в выдаче: что из
// нашей базы можно посчитать под этот запрос. Только то, что в базе реально
// есть: Blogger (followersCount, platform, categories, avgViews) и
// BloggerContent (последние ролики YouTube: viewCount, format long/short/live,
// hasAd, publishedAt, title/text). Выборка — последние 20 обычных / 10 shorts /
// 5 эфиров канала, при новом сборе заменяется: это срез на дату сбора, не
// история. Угол описывает то, что видно в срезе, без выводов о причинах и
// динамике; методику писать на странице. Нет подходящего — null: тема без
// своего угла, её место в конце очереди.
const ANGLES = [
  [/сколько стоит|цен[аыуе]|стоимост|прайс|сколько брать/, 'медиана просмотров обычных роликов в сохранённой выборке по текущему числу подписчиков (до 10 тыс., 10–100 тыс., 100 тыс.–1 млн, 1 млн+) и площадке; доля каналов, у которых в выборке есть рекламная пометка. Цены за интеграцию — только из внешних источников со ссылкой: своих цен в базе нет'],
  [/вайлдберриз|wildberries|вб\b|озон|ozon|маркетплейс|товар/, 'ролики с рекламной пометкой, где в названии или описании упомянуты wildberries / ozon, — кандидаты для ручной проверки: кто рекламодатель, видно только в самом ролике; пометка и упоминание вместе не доказывают, что интеграцию купил продавец маркетплейса'],
  [/монетизац|заработ|продать рекламу|найти рекламу|рекламодател/, 'доля каналов с рекламной пометкой в сохранённой выборке по текущему числу подписчиков и нишам — срез на дату сбора; истории размера канала и начала продаж в базе нет, «с какого размера начинают» из этого не следует'],
  [/бартер|микроблог|нано|маленьк/, 'каналы до 10 тыс. подписчиков сейчас: медиана просмотров в сохранённой выборке рядом с числом подписчиков и доля тех, у кого в выборке есть рекламная пометка, по нишам'],
  [/маркировк|erid|ерид|орд\b/, 'доля роликов с рекламной пометкой по нишам и по месяцам выхода'],
  [/shorts|шортс|reels|рилс|клип/, 'просмотры shorts против обычных роликов у одних и тех же каналов; где рекламные пометки встречаются чаще'],
  [/накрут|провер|оценит|охват|просмотр|вовлеч|er\b/, 'медиана просмотров против подписчиков по нишам: где разрыв больше всего, с методикой расчёта'],
  [/поиск|найти|подбор|подобрать|выбрать|выбор/, 'как отбирать каналы по нашим полям (просмотры к подписчикам, частота выхода, рекламные пометки) — на разборе реальных каналов из базы'],
];

/** Свой угол темы или null. */
function angle(q) {
  q = normalize(q);
  return ANGLES.find(([re]) => re.test(q))?.[1] ?? null;
}

// ─── Сеть ────────────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';

const ENGINES = {
  // lr=225 — Россия.
  yandex: (q) => `https://suggest.yandex.ru/suggest-ff.cgi?uil=ru&lr=225&part=${encodeURIComponent(q)}`,
  google: (q) => `https://suggestqueries.google.com/complete/search?client=firefox&hl=ru&gl=ru&q=${encodeURIComponent(q)}`,
};

let networkFailures = 0;

/** Подсказки одного поисковика с кэшем. Формат ответа у обоих — OpenSearch: [запрос, [подсказки…]]. */
async function suggest(engine, q) {
  q = normalize(q) + (q.endsWith(' ') ? ' ' : '');
  const key = crypto.createHash('sha1').update(`${engine}|${q}`).digest('hex');
  const file = path.join(CACHE, `${key}.json`);
  if (fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < CACHE_TTL_MS) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  let list = null;
  for (let attempt = 1; attempt <= 3 && list === null; attempt++) {
    try {
      const res = await fetch(ENGINES[engine](q), { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) });
      if (res.ok) {
        const body = await res.json();
        list = Array.isArray(body?.[1]) ? body[1].map((x) => (Array.isArray(x) ? x[0] : x)).filter((x) => typeof x === 'string') : [];
      } else if (res.status !== 429 && res.status < 500) {
        list = [];
      }
    } catch {
      /* повторим */
    }
    if (list === null) await sleep(1500 * attempt);
  }
  if (list === null) {
    if (++networkFailures >= 5) throw new Unavailable(`подсказки ${engine} не отвечают`);
    return [];
  }
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(list));
  await sleep(250); // не долбить: раскрытие — сотни запросов подряд
  return list;
}

/** Раскрыть фразу: голая фраза и фраза + буква, оба поисковика. → Map(phrase → {score, engines}) */
async function expand(seed, { quick = false, engines = ['yandex', 'google'] } = {}) {
  const found = new Map();
  const queries = [seed, ...(quick ? [] : ALPHABET.map((l) => `${seed} ${l}`))];
  for (const engine of engines) {
    for (const q of queries) {
      const list = await suggest(engine, q);
      list.forEach((raw, i) => {
        const phrase = normalize(raw);
        if (!phrase.includes(' ')) return; // одно слово — не тема
        const cur = found.get(phrase) ?? { score: 0, engines: new Set() };
        cur.score += score(i, q === seed);
        cur.engines.add(engine);
        found.set(phrase, cur);
      });
    }
  }
  return found;
}

/** Все страницы сайта из живой карты сайта (кэш на сутки) + темы из очереди topics.json. */
async function sitePages() {
  const file = path.join(STATE, 'sitemap-cache.xml');
  let xml = '';
  if (fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < 24 * 3600 * 1000) {
    xml = fs.readFileSync(file, 'utf8');
  } else {
    try {
      const res = await fetch(`${SITE}/sitemap.xml`, { signal: AbortSignal.timeout(30_000) });
      if (res.ok) {
        xml = await res.text();
        fs.mkdirSync(STATE, { recursive: true });
        fs.writeFileSync(file, xml);
      }
    } catch {
      /* без карты сайта сверка слабее, но отчёт всё равно нужен */
    }
  }
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(SITE, '') || '/');
  const live = new Set(urls);
  const queued = require('./topics.json')
    .topics.filter((t) => !live.has(`/blog/${t.slug}`))
    .map((t) => `/blog/${t.slug} (в очереди topics.json)`);
  if (urls.length === 0) console.error('keywords: карта сайта не скачалась — сверка только с topics.json');
  return [...new Set([...urls, ...queued])]
    .filter((u) => u !== '/')
    .map((url) => {
      const clean = url.replace(/ \(.*\)$/, '');
      return { url, audience: pageAudience(clean), stems: stems(clean.replace(/[/-]/g, ' ')) };
    })
    .filter((p) => p.stems.size > 0);
}

/**
 * Числа Wordstat к главным запросам, если ключ заведён.
 * status: 'none' — ни одного числа (нет ключа или отказ с первого запроса);
 * 'partial' — часть тем с числами, дальше Wordstat отказал; 'full' — все темы в пределах limit.
 * note — оговорка о дате данных (STALE_NOTE), есть всегда, когда есть хоть одно число.
 */
async function withWordstat(clusters, limit, ws) {
  if (!ws) {
    try {
      ws = require('./wordstat.js');
    } catch {
      return { status: 'none', note: null, error: null };
    }
  }
  let got = 0;
  try {
    for (const c of clusters.slice(0, limit)) {
      c.wordstat = (await ws.top(c.main, 10)).totalCount;
      got++;
    }
    return { status: 'full', note: ws.STALE_NOTE || null, error: null };
  } catch (e) {
    if (!(e instanceof ws.Unavailable)) throw e;
    if (got === 0) return { status: 'none', note: null, error: e.message };
    return { status: 'partial', note: ws.STALE_NOTE || null, error: e.message };
  }
}

/** Строка отчёта о том, откуда числа и насколько им верить. */
function wordstatLine(r) {
  const note = r.note ? ` (${r.note})` : '';
  if (r.status === 'full') return `Числа — Wordstat, запросов в месяц${note}.`;
  if (r.status === 'partial') {
    return `Числа Wordstat получены частично${note}: дальше Wordstat отказал (${r.error}). У тем без числа «вес» — эвристика по подсказкам, не частота.`;
  }
  return `Чисел Wordstat нет${r.error ? ` (${r.error})` : ''}: «вес» — эвристика по подсказкам (позиция и сколько стартовых фраз её дали), не частота и не рейтинг спроса. Объём — только после ключа Wordstat.`;
}

// ─── Команды ─────────────────────────────────────────────────────────────────

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? (process.argv[i + 1] ?? '') : '';
}

const SECTION = { advertiser: 'Сервисы для рекламы', blogger: 'Блогерам' };

function draftTopic(c) {
  const topic = c.main[0].toUpperCase() + c.main.slice(1);
  return {
    slug: slugify(c.main),
    topic,
    query: c.main,
    extraQueries: c.queries.filter((q) => q !== c.main).slice(0, 6),
    section: SECTION[c.intent],
    audience: c.intent,
    notes: `ЧЕРНОВИК из keywords.js: переписать topic в заголовок, проверить выдачу Яндекса по query (что там — статьи, сервисы или каталоги?). Свой угол: ${angle(c.main) ?? 'не найден — чем статья будет лучше выдачи?'}`,
  };
}

async function discover() {
  const quick = process.argv.includes('--quick');
  const limit = Number(arg('--limit')) || 30;
  const { seeds } = require('./seeds.json');

  const all = new Map();
  for (const [i, s] of seeds.entries()) {
    console.error(`keywords: ${i + 1}/${seeds.length} «${s.phrase}»`);
    for (const [phrase, v] of await expand(s.phrase, { quick })) {
      const cur = all.get(phrase) ?? { score: 0, engines: new Set() };
      cur.score += v.score;
      for (const e of v.engines) cur.engines.add(e);
      all.set(phrase, cur);
    }
  }

  const pages = await sitePages();
  const dropped = { foreign: 0, viewer: 0, other: 0 };
  const fresh = [];
  const strengthen = new Map(); // url → запросы, на которые страница уже должна отвечать
  for (const [phrase, v] of all) {
    if (FOREIGN.test(phrase)) {
      dropped.foreign++;
      continue;
    }
    const who = intent(phrase);
    if (who === 'viewer' || who === 'other') {
      dropped[who]++;
      continue;
    }
    // Есть в подсказках обоих поисковиков — формулировка устойчивая, а не причуда одного алгоритма.
    const row = { phrase, intent: who, score: v.score * (v.engines.size > 1 ? 1.5 : 1), engines: [...v.engines] };
    const url = coveredBy(phrase, pages, 0.75, who);
    if (url) {
      if (!strengthen.has(url)) strengthen.set(url, []);
      strengthen.get(url).push(row);
    } else {
      fresh.push(row);
    }
  }

  const topics = cluster(fresh);
  const ws = await withWordstat(topics, limit);
  for (const t of topics) {
    t.draft = draftTopic(t);
    // Наполовину совпадает с существующей страницей — возможно, это её раздел, а не новая статья.
    t.near = coveredBy(t.main, pages, 0.5, t.intent);
    t.angle = angle(t.main);
  }

  const report = {
    date: new Date().toISOString().slice(0, 10),
    source: `подсказки Яндекса и Google по ${seeds.length} стартовым фразам${quick ? ' (без раскрытия по алфавиту)' : ''}`,
    wordstat: ws.status,
    wordstatNote: ws.note,
    wordstatError: ws.error,
    totals: { phrases: all.size, newTopics: topics.length, coveredPages: strengthen.size, dropped },
    topics,
    strengthen: [...strengthen].map(([url, rows]) => ({
      url,
      score: Math.round(rows.reduce((a, r) => a + r.score, 0) * 10) / 10,
      queries: rows.sort((a, b) => b.score - a.score).map((r) => r.phrase),
    })).sort((a, b) => b.score - a.score),
  };
  const dir = path.join(STATE, 'keywords');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `${report.date}.json`);
  fs.writeFileSync(out, JSON.stringify(report, null, 2));

  const L = [];
  L.push(`# Что ищут по нашим темам — ${report.date}`, '');
  L.push(`Источник: ${report.source}. ${wordstatLine(ws)}`);
  L.push(`Собрано ${all.size} запросов; отброшено: чужая география ${dropped.foreign}, зрительские ${dropped.viewer}, без понятного намерения ${dropped.other}.`, '');
  for (const who of ['advertiser', 'blogger']) {
    const list = topics.filter((t) => t.intent === who).slice(0, limit);
    L.push(`## Новые темы — ${who === 'advertiser' ? 'рекламодатели (наш клиент)' : 'блогеры'}`, '');
    if (list.length === 0) L.push('Нет.', '');
    for (const t of list) {
      const n = t.wordstat != null ? `${t.wordstat}/мес` : `вес ${t.score}`;
      L.push(`- **${t.main}** — ${n}, ${t.engines.join('+')} → \`${t.draft.slug}\`${t.near ? ` (рядом \`${t.near}\` — может, раздел там)` : ''}`);
      const rest = t.queries.filter((q) => q !== t.main).slice(0, 6);
      if (rest.length) L.push(`  ${rest.join(' · ')}`);
      L.push(`  свой угол: ${t.angle ?? '—нет: чем статья будет лучше выдачи?'}`);
    }
    L.push('');
  }
  L.push('## Похоже, уже есть страница — проверить, отвечает ли она на эти запросы', '');
  for (const s of report.strengthen.slice(0, 20)) {
    L.push(`- \`${s.url}\` (вес ${s.score}): ${s.queries.slice(0, 8).join(' · ')}`);
  }
  L.push('', `Полные данные и черновики записей для topics.json: ${out}`);
  console.log(L.join('\n'));
}

const MIN_BRIEF = 10; // меньше — расширяем фразу
const MIN_USEFUL = 5; // меньше — брифа нет

// Слова-обёртки: «сервис», «платформа», «список» не задают предмет темы, их
// можно выкинуть при расширении. Предмет («маркировка», «питание») и площадку
// («вк», «ютуб») — нельзя: иначе бриф про VK уедет в Instagram.
const WRAPPER = new Set(['serv', 'plat', 'plos', 'spis', 'reyt', 'sayt', 'luch', 'prog']);

const PLATFORM = new Set(['vkon', 'yutu', 'tele', 'inst', 'tikt', 'dzen', 'rutu', 'maks', 'max', 'vayl', 'ozon']);

/**
 * Последний фильтр брифа: подсказка не теряет площадку фразы и теряет не
 * больше одной содержательной основы («биржа рекламы вконтакте» → «реклама
 * вконтакте как настроить» ещё рядом, «реклама в инстаграм» — уже нет).
 */
function onTopic(q, phrase) {
  const want = stems(phrase);
  const got = stems(q);
  if (/блог/.test(normalize(phrase)) && !/блог/.test(normalize(q))) return false;
  const missing = [...want].filter((x) => !got.has(x) && !WRAPPER.has(x));
  return missing.length <= (want.size >= 3 ? 1 : 0) && !missing.some((x) => PLATFORM.has(x));
}

/** Варианты фразы без одного слова-обёртки; служебные слова на краях отрезаются. */
function dropOneWord(phrase) {
  const words = normalize(phrase).split(' ');
  if (words.length < 3) return [];
  const isStop = (w) => STOP.has(translit(w));
  const out = [];
  words.forEach((w, i) => {
    if (![...stems(w)].some((k) => WRAPPER.has(k))) return;
    const rest = words.filter((_, j) => j !== i);
    while (rest.length && isStop(rest[0])) rest.shift();
    while (rest.length && isStop(rest[rest.length - 1])) rest.pop();
    const v = rest.join(' ');
    if (rest.length >= 2 && stems(v).size > 0 && !out.includes(v)) out.push(v);
  });
  return out;
}

/** Запрос про то же самое: в нём есть все основы исходной фразы, кроме слов-обёрток. */
function related(q, phrase) {
  const want = stems(phrase);
  const got = stems(q);
  // «блог» — стоп-слово для сверки со slug'ами (он есть почти в каждом), но тут
  // без него «реклама у блогеров» расползлась бы в «реклама у подъезда».
  if (/блог/.test(normalize(phrase)) && !/блог/.test(normalize(q))) return false;
  const missing = [...want].filter((x) => !got.has(x));
  return want.size > 0 && missing.length < want.size && missing.every((x) => WRAPPER.has(x));
}

/** queries.json для писателя из подсказок. Формат как у wordstat.js brief, count: null. */
async function brief() {
  const work = process.argv[3];
  let phrases = [];
  const ws = require('./wordstat.js');
  if (arg('--niche')) phrases = ws.nichePhrases()(arg('--niche'));
  if (arg('--topic')) {
    const t = ws.listTopics().find((x) => x.slug === arg('--topic'));
    phrases = t ? [t.query, ...(t.extraQueries ?? [])].filter(Boolean) : [];
  }
  if (!work || work.startsWith('--') || phrases.length === 0) {
    throw new Error('usage: keywords.js brief <work-dir> --niche "<ниша>" | --topic <slug>');
  }
  const out = [];
  for (const p of phrases) {
    // Для брифа хватает Яндекса: Google-подсказки по нишам почти те же, а день и так длинный.
    const found = await expand(p, { engines: ['yandex'] });
    // Длинную фразу почти не допечатывают («сервис поиска блогеров» — 2 подсказки).
    // Тогда раскрываем её без одного слова и берём только близкие по смыслу запросы.
    if (found.size < MIN_BRIEF) {
      for (const shorter of dropOneWord(p)) {
        for (const [q, v] of await expand(shorter, { engines: ['yandex'] })) {
          if (!found.has(q) && related(q, p)) found.set(q, { ...v, score: v.score / 2 });
        }
      }
    }
    const kept = [...found].filter(([q]) => !FOREIGN.test(q) && onTopic(q, p)).sort((a, b) => b[1].score - a[1].score);
    out.push({
      phrase: normalize(p),
      totalCount: null,
      results: kept.slice(0, 60).map(([q]) => ({ phrase: q, count: null })),
      associations: [],
      weight: kept.reduce((a, [, v]) => a + v.score, 0),
    });
  }
  // main — фраза, у которой больше всего подсказок, а не первая в списке
  // (у первой их может не быть вовсе). Как в wordstat.js brief, только без чисел.
  out.sort((a, b) => b.weight - a.weight);
  for (const o of out) delete o.weight;
  // Пара случайных подсказок («луномосик экстремальные испытания для блогеров»)
  // уведёт писателя хуже, чем отсутствие брифа: тогда он пишет от названия темы.
  const total = out.reduce((a, p) => a + p.results.length, 0);
  if (total < MIN_USEFUL) {
    console.log(`подсказок мало (${total}) — брифа из них не выйдет, queries.json не пишу (о спросе это ничего не говорит)`);
    return;
  }
  fs.writeFileSync(
    path.join(work, 'queries.json'),
    JSON.stringify(
      {
        source: 'Подсказки Яндекса (Wordstat недоступен): формулировки без частоты, count: null; порядок — эвристика, не популярность',
        main: out[0].phrase,
        phrases: out,
      },
      null,
      2,
    ),
  );
  console.log(`queries.json из подсказок: главный запрос «${out[0].phrase}», ${out.reduce((a, p) => a + p.results.length, 0)} запросов`);
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'discover') return discover();
  if (cmd === 'brief') return brief();
  console.error('usage: keywords.js discover [--quick] [--limit 30] | brief <work-dir> --niche "<ниша>" | --topic <slug>');
  process.exit(2);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`keywords: ${e.message}`);
    process.exit(e instanceof Unavailable ? 4 : 1);
  });
}

module.exports = { expand, suggest, normalize, slugify, stems, intent, score, coveredBy, pageAudience, cluster, dropOneWord, related, onTopic, angle, withWordstat, wordstatLine, FOREIGN };
