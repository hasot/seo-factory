'use strict';
// Завод Bordy (bordy.space — iPhone-трекер рейсов и журнал перелётов). Все языки сайта: en, ru, es, de, fr.
// Каждый день — одна статья на языке дня (по кругу с весами), полным циклом отдела агентов для своего рынка:
// ru — Вордстат и Яндекс, остальные — подсказки Google своей страны и выдача DuckDuckGo/Google.
const fs = require('fs');
const os = require('os');
const path = require('path');
const state = require('../../core/state');
const { fromBlocks } = require('../../core/article');
const { extractNumbers } = require('../../core/text');
const { keyStems, coverage } = require('../../core/checks/util');
const repo = require('./repo');

const SITE = 'https://bordy.space';
const APP_STORE = {
  ru: 'https://apps.apple.com/ru/app/flight-log-tracker-bordy/id6759792585',
  en: 'https://apps.apple.com/us/app/flight-log-tracker-bordy/id6759792585',
  es: 'https://apps.apple.com/es/app/flight-log-tracker-bordy/id6759792585',
  de: 'https://apps.apple.com/de/app/flight-log-tracker-bordy/id6759792585',
  fr: 'https://apps.apple.com/fr/app/flight-log-tracker-bordy/id6759792585',
};
const LANG = {
  ru: { name: 'русский', market: 'Россия и русскоязычные пассажиры (СНГ)', hub: ['instrukcii', 'sravnenie', 'aeroporty'] },
  en: { name: 'английский', market: 'США, Великобритания и англоязычные путешественники по миру', hub: ['guides', 'compare', 'airports'] },
  es: { name: 'испанский', market: 'Испания и Латинская Америка', hub: ['guias', 'comparativas', 'aeropuertos'] },
  de: { name: 'немецкий', market: 'Германия, Австрия, Швейцария', hub: ['anleitungen', 'vergleiche', 'flughaefen'] },
  fr: { name: 'французский', market: 'Франция, Бельгия, Швейцария, Канада (Квебек)', hub: ['guides', 'comparatifs', 'aeroports'] },
};
const readJson = (dir, n, fb = null) => (fs.existsSync(path.join(dir, n)) ? JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')) : fb);
const localeOf = (page) => Object.keys((page && page.locales) || {})[0] || 'ru';
const loc = (page, l) => (page && page.locales && page.locales[l || localeOf(page)]) || {};
const pageUrl = (locale, slug) => `${SITE}${locale === 'en' ? '' : `/${locale}`}/${slug}/`;

// Факты: числа из llms.txt; запреты — то, чего в приложении нет («Not in the app»), на языке статьи.
const FORBIDDEN = {
  ru: [
    /(пуш|уведомлени)[а-яё]*\s+(о|об|про)\s+(начал[а-яё]*\s+)?(посадк|приземлени)/i,
    /(android|андроид)/i,
    /синхрониз[а-яё]*\s+с\s+календар/i,
    /каждые\s+(две|2|пять|5|десять|10)\s+минут/i,
    /прогноз[а-яё]*\s+задерж/i,
    /apple\s*watch/i,
    /номер[а-яё]*\s+(вашего\s+)?мест[а-яё]*\s+в\s+bordy/i,
    /(текущ|живую|в реальном времени)[а-яё]*\s+высот/i,
    /(бесплатн[а-яё]*)\s+(без\s+ограничений|безлимит)/i,
    /bordy\s+(заменяет|вместо)\s+посадочн/i,
  ],
  en: [
    /(push|notif|alert)\w*\s+(\w+\s+){0,3}(boarding\s+(starts|begins|opens)|you\s+land|landing)/i,
    /\bandroid\b/i,
    /(sync|syncs|syncing)\s+(with|to)\s+(your\s+)?calendar/i,
    /every\s+(two|2|five|5|ten|10)\s+minutes/i,
    /predict\w*\s+(the\s+)?delays?|delay\s+predict/i,
    /apple\s*watch/i,
    /live\s+(altitude|ground\s*speed)/i,
    /free\s+(plan\s+)?(is\s+)?unlimited|unlimited\s+flights\s+for\s+free/i,
  ],
  es: [/\bandroid\b/i, /apple\s*watch/i, /predic\w*\s+(de\s+)?(los\s+)?retras/i, /cada\s+(dos|2|cinco|5)\s+minutos/i, /sincroniz\w*\s+con\s+(el\s+|tu\s+)?calendario/i],
  de: [/\bandroid\b/i, /apple\s*watch/i, /verspätungs?prognose|prognostiziert\s+verspätung/i, /alle\s+(zwei|2|fünf|5)\s+minuten/i, /kalender\s*(sync|synchronis)/i],
  fr: [/\bandroid\b/i, /apple\s*watch/i, /prédi\w*\s+(les\s+)?retards?/i, /toutes\s+les\s+(deux|2|cinq|5)\s+minutes/i, /synchronis\w*\s+avec\s+(votre\s+|le\s+)?calendrier/i],
};

function factsFrom(llms, locale = 'ru') {
  // llms.txt английский, но рублёвые цены в нём записаны по-русски («3 490 ₽»): разбор en видит только «490 ₽».
  // Поэтому числа берутся обоими разборами — иначе настоящие цены Bordy не считаются известными.
  const seen = new Set();
  const numbers = ['en', 'ru'].flatMap((locale) => extractNumbers(llms, { locale }))
    .filter((n) => n.unit && !seen.has(`${n.value}|${n.unit}`) && seen.add(`${n.value}|${n.unit}`))
    .map((n) => ({ value: n.value, unit: n.unit, about: 'llms.txt' }));
  // «5 new flights a month» — у «month» после числа стоит «new flights», парсер не видит единицы.
  numbers.push({ value: 5, unit: null, about: 'free: 5 new flights a month' });
  return { numbers, forbidden: FORBIDDEN[locale] || FORBIDDEN.en };
}

function toArticle(workDir) {
  const page = readJson(workDir, 'page.json', {});
  const l = loc(page);
  return fromBlocks({ title: l.title || '', seoTitle: l.title || '', seoDescription: l.description || '', h1: String(l.h1 || l.title || '').replace(/<br>/g, ' '), lead: l.lede || '', blocks: l.blocks || [], faq: l.faq || [] });
}

// Файл content/<kind>/<id>.json: одна локаль статьи, картинки в /assets/articles/<id>/.
function contentFile(page, topic, today) {
  const id = topic.slugId || topic.id;
  const locale = topic.locale || localeOf(page);
  // Картинки статьи всегда лежат в /assets/articles/<id>/ — писатель даёт только имя файла.
  const fix = (src) => (src ? `/assets/articles/${id}/${path.basename(src)}` : src);
  const l = { ...loc(page, locale) };
  l.blocks = (l.blocks || []).map((b) => (b.t === 'img' ? { ...b, src: fix(b.src) } : b));
  return {
    id,
    kind: topic.kind || page.kind || 'guide',
    hub: topic.hub || page.hub || 'guides',
    published: today,
    updated: today,
    related: page.related || [],
    cover: { src: fix((page.cover && page.cover.src) || 'cover.webp') },
    locales: { [locale]: l },
  };
}

// Новая языковая версия существующей страницы: локали складываются, дата первой публикации остаётся.
// Дата изменения тоже: новый язык не меняет содержание других версий, а `updated` уходит в dateModified и lastmod
// всех локалей (seo-machine: дата двигается только при существенной правке).
function mergeLocales(existing, add) {
  return { ...existing, updated: existing.updated || add.updated, related: [...new Set([...(existing.related || []), ...(add.related || [])])], locales: { ...existing.locales, ...add.locales } };
}

function existingPages(repoDir, locale = 'ru') {
  const out = [];
  for (const kind of fs.readdirSync(path.join(repoDir, 'content'))) {
    for (const f of fs.readdirSync(path.join(repoDir, 'content', kind)).filter((x) => x.endsWith('.json'))) {
      const p = JSON.parse(fs.readFileSync(path.join(repoDir, 'content', kind, f), 'utf8'));
      const l = (p.locales || {})[locale];
      out.push({ id: p.id, kind, hub: p.hub, locales: Object.keys(p.locales || {}), slug: l ? l.slug : null, title: l ? l.title : '', seoTitle: l ? l.title : '', url: l ? pageUrl(locale, l.slug).replace(SITE, '') : null });
    }
  }
  return out;
}

async function prepare(topic, workDir) {
  const dir = await repo.sync();
  const locale = topic.locale || 'ru';
  const L = LANG[locale] || LANG.en;
  const prefix = locale === 'en' ? '' : `/${locale}`;
  fs.copyFileSync(path.join(__dirname, 'services.md'), path.join(workDir, 'services.md'));
  const llms = fs.readFileSync(path.join(dir, 'llms.txt'), 'utf8');
  fs.writeFileSync(path.join(workDir, 'llms.txt'), llms);
  const existing = existingPages(dir, locale);
  fs.writeFileSync(path.join(workDir, 'existing.json'), JSON.stringify(existing, null, 2));
  const id = topic.slugId || topic.id;
  return {
    existing,
    existingUrls: new Set(existing.map((p) => p.url).filter(Boolean).flatMap((u) => [u, u.replace(/\/$/, '')])),
    allowedPaths: [new RegExp(`^${prefix}/(${L.hub.join('|')})/?$`), new RegExp(`^${prefix}/?$`)],
    facts: factsFrom(llms, locale),
    slug: id,
    locale,
    today: state.today(),
    flat: false,
    limits: { seoTitleMin: 30, seoTitle: 60, descMin: 100, descMax: 160, minWords: 450, maxWords: 2000, maxWordsFloor: 1200 },
    vars: { ID: id, HUB: topic.hub || 'guides', APP_STORE: APP_STORE[locale] || APP_STORE.en, REPO: dir, LOCALE: locale, LANG: L.name, MARKET: L.market },
  };
}

// Проверка сайта: кладём файл в копию репозитория, гоняем его validate.js, убираем.
async function validate(workDir) {
  const page = readJson(workDir, 'page.json', null);
  const topic = readJson(workDir, 'topic.json', null) || { id: page && page.id };
  if (!page || !topic.id) return { ok: false, errors: ['нет page.json или темы'] };
  return repo.validate(contentFile(page, topic, state.today()), { ...topic, locale: topic.locale || localeOf(page) }, path.join(workDir, 'img'));
}

async function saveDraft(workDir, report, topic, { needsHuman = false } = {}) {
  const id = path.basename(workDir);
  const dir = path.join(state.dir('drafts', 'bordy'), id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(workDir, dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'topic.json'), JSON.stringify(topic, null, 2));
  fs.writeFileSync(path.join(dir, 'site.json'), JSON.stringify({ needsHuman }, null, 2));
  return id;
}

// Публикация: коммит content + картинки, выкатка на сервер, проверка 200, IndexNow.
async function publish(draftDir) {
  const page = readJson(draftDir, 'page.json');
  const topic = readJson(draftDir, 'topic.json');
  return repo.publish(contentFile(page, topic, state.today()), { ...topic, locale: topic.locale || localeOf(page) }, path.join(draftDir, 'img'));
}

// Аналитика (core/performance.js): ключ страницы — её путь (/slug/ для en, /ru/slug/ и т. д.), все языки сразу.
const perfKey = (p) => {
  const m = String(p).match(/^\/(?:(ru|es|de|fr)\/)?([a-z0-9-]+)\/?(?:[?#].*)?$/);
  // Главные страниц языков (/de/) и хабы (/guides/, /ru/instrukcii/) — не статьи.
  if (!m || LANG[m[2]] || Object.values(LANG).some((L) => L.hub.includes(m[2]))) return null;
  return `/${m[1] ? `${m[1]}/` : ''}${m[2]}/`;
};
async function perfPages() {
  const dir = await repo.sync();
  const out = [];
  for (const kind of fs.readdirSync(path.join(dir, 'content'))) {
    for (const f of fs.readdirSync(path.join(dir, 'content', kind)).filter((x) => x.endsWith('.json'))) {
      const p = JSON.parse(fs.readFileSync(path.join(dir, 'content', kind, f), 'utf8'));
      for (const [l, v] of Object.entries(p.locales || {})) {
        if (v && v.slug) out.push({ slug: pageUrl(l, v.slug).replace(SITE, ''), publishedAt: p.published || null, title: v.title || '' });
      }
    }
  }
  return out;
}

async function existing(locale = 'ru') {
  return existingPages(await repo.sync(), locale);
}

// Темы: вопросы пассажиров на языке рынка; без продажи билетов, вакансий и игр.
const RELEVANT = {
  ru: /рейс|перел[её]т|самол[её]т|аэропорт|гейт|выход на посадк|посадк|багаж|задержк|отмен|компенсац|регистрац|пересадк|стыковк|налет|миль|авиа|бортов|турбулент|табло|вылет|прил[её]т|пассажир|ручн[аоу]я? клад/,
  en: /flight|plane|airport|gate|boarding|baggage|luggage|delay|cancel|compensation|check-in|layover|connection|miles flown|turbulence|airline|departure|arrival|passenger|carry-on|tracker/,
  es: /vuelo|avión|aeropuerto|puerta de embarque|embarque|equipaje|retraso|cancelad|indemnizaci|facturaci|escala|conexión|turbulencia|aerolínea|salida|llegada|pasajero/,
  de: /flug|flugzeug|flughafen|gate|boarding|gepäck|koffer|verspätung|annullier|ausfall|entschädigung|check-in|umstieg|anschluss|turbulenz|airline|fluggesellschaft|abflug|ankunft|passagier|handgepäck/,
  fr: /\bvols?\b|avion|aéroport|porte d'embarquement|embarquement|bagage|retard|annul|indemnisation|enregistrement|escale|correspondance|turbulence|compagnie aérienne|départ|arrivée|passager/,
};
const NOISE = /билет[а-яё]*\s+(дешев|купить|цен)|купить\s+билет|ваканси|работа\s|игр[аы]\s|симулятор|cheap\s+flights?|flights?\s+to\s|book\w*\s+(a\s+)?flight|vuelos?\s+baratos|billig\w*\s+fl[üu]|vols?\s+pas\s+cher|\bjobs?\b|empleo|simulator/;
const relevant = (q, locale = 'ru') => (RELEVANT[locale] || RELEVANT.en).test(q) && !NOISE.test(q);

function cluster(rows) {
  const out = [];
  for (const r of [...rows].sort((a, b) => (b.score || 0) - (a.score || 0))) {
    const c = out.find((x) => coverage(r.phrase, x.main) >= 0.75 || coverage(x.main, r.phrase) >= 0.75);
    if (c) {
      c.queries.push(r.phrase);
      c.score += r.score || 0;
    } else out.push({ main: r.phrase, queries: [r.phrase], score: r.score || 0, intent: 'traveler' });
  }
  return out.filter((c) => keyStems(c.main).length >= 2);
}

const keywords = {
  relevant,
  async expand(seed, locale = 'ru') {
    const rows = await require('../../core/keywords/suggest').expand(typeof seed === 'string' ? seed : seed.phrase, { locale, quick: true });
    return rows.filter((r) => relevant(r.phrase, locale));
  },
  cluster,
  tag: (r) => r,
};

const socialLangs = (locale) => (locale === 'ru' || locale === 'en' ? [locale] : []);

const TOOLS_DISALLOW = () => [
  `Read(/${os.homedir()}/.bloggerbase-autopublish/**)`,
  `Read(/${os.homedir()}/.bordy-autopublish/**)`,
  `Read(/${os.homedir()}/.content-factory/chrome-profile/**)`,
  'Bash(curl -X:*)', 'Bash(curl --request:*)', 'Bash(curl -d:*)', 'Bash(curl -F:*)', 'Bash(git:*)', 'Bash(ssh:*)', 'Bash(scp:*)',
];

module.exports = {
  name: 'bordy',
  site: SITE,
  locales: ['en', 'ru', 'es', 'de', 'fr'],
  // Неделя: en ×2, ru ×2, es/de/fr ×1 — одна статья в день на сайт.
  localeWeights: { en: 2, ru: 2, es: 1, de: 1, fr: 1 },
  // Сниппет (seo-machine): title 30–60, описание до 160; сайт пускает до 75/180, но поиск это обрезает.
  // Объём: не больше полутора медиан топа, в пределах 1 200–2 000 слов.
  limits: { seoTitleMin: 30, seoTitle: 60, descMin: 100, descMax: 160, minWords: 450, maxWords: 2000, maxWordsFloor: 1200 },
  mode: 'draft',
  // Одна статья в неделю (решение Дмитрия 2026-12-20); язык — по кругу от недели к неделе. Автопилот — как у BloggerBase.
  schedule: ['thu'],
  perDay: 1,
  autopilot: { until: '2026-12-24' },
  gscSite: 'sc-domain:bordy.space',
  // После публикации — переобход в Яндекс.Вебмастере (YANDEX_WEBMASTER_TOKEN) и карта сайта в Search Console.
  crawl: { site: SITE, sitemap: `${SITE}/sitemap.xml`, envFile: path.join(require('os').homedir(), '.content-factory', 'bordy', 'crawl.env') },
  seeds: (locale = 'ru') => require('./seeds.json').seeds[locale] || [],
  agentsDir: path.join(__dirname, 'agents'),
  pipeline: {
    competitorAnalysis: false,
    topicDecision: true,
    pre: ['serp-analyst', 'competition-analyst', 'gap-analyst', 'info-gain', 'researcher', 'architect'],
    writer: 'writer',
    illustrator: 'illustrator',
    judge: 'headline-judge',
    visual: 'visual',
    panel: ['domain-expert', 'semantic-seo', 'conversion', 'reader', 'auditor', 'critic'],
    editor: 'editor',
    // Аудитор проходит по рубрике полезности (4×0–2, ≥ 6 без нулей), читатель — по оценке.
    thresholds: { reader: 8 },
    rubric: { agent: 'auditor', min: 6 },
    concurrency: 3,
    // Две правки после панели (как в seo-machine): 1-я точечная, 2-я переписывает застрявшие разделы целиком.
    // Не прошла — черновик человеку. Длина и новые круги статью не спасают.
    maxRounds: 2,
    escalateAfter: 1,
    maxSessions: 40,
  },
  project: {
    customerStrategy: true,
    sitemap: `${SITE}/sitemap.xml`,
    llms: true,
    skip: [/^\/(privacy|terms|support)(\.html)?$/],
    groups: ['ru', 'es', 'de', 'fr'].map((l) => ({ prefix: `/${l}/`, label: `Страницы Bordy на языке ${l}` })),
    maxAgeDays: 14,
  },
  projectFiles: { 'services.md': path.join(__dirname, 'services.md') },
  social: { postsDir: path.join(os.homedir(), 'Library', 'Mobile Documents', 'iCloud~md~obsidian', 'Documents', 'posts'), langs: ['ru'] },
  socialLangs,
  allowedTools: () => [],
  disallowedTools: TOOLS_DISALLOW,
  // Сравнение с конкурентами — с раскрытием, что Bordy наш (core/checks/geo.js, publisher-named).
  disclosure: {
    label: 'Bordy',
    product: /\bbordy\b/i,
    competitors: /flighty|flightradar|flightaware|app in the air|tripit|tripsy|plane ?finder|flio\b|яндекс[\s.]*путешеств/i,
    disclosed: /(мы|я)\s+(делаем|сделали|разрабатываем|делаю|сделал)\s+bordy|bordy\s+(делаем|сделали|разрабатываем)\s+мы|наше\s+приложение|наш\s+трекер|we\s+(make|build|built|develop)\s+bordy|bordy\s+is\s+our|our\s+(own\s+)?app|(hacemos|creamos|desarrollamos)\s+bordy|nuestra\s+app|wir\s+(machen|entwickeln|bauen)\s+bordy|unsere\s+app|nous\s+(faisons|développons|créons)\s+bordy|notre\s+app/i,
    example: 'Bordy делаем мы, так что учитывайте это',
  },
  // Факты о продукте: цена рядом с «Bordy» должна быть в llms.txt (core/checks/facts.js, product-prices).
  productFacts: { name: /\bbordy\b/i, label: 'Bordy' },
  // Арт-директор (core/artdirection.js): места и ситуации пассажира для сцен обложек.
  // Обложки вышедших статей (для cover-variety): assets/articles/<id>/cover.* в копии репозитория сайта.
  async pastCovers() {
    const dir = path.join(await repo.sync(), 'assets', 'articles');
    return fs.readdirSync(dir).flatMap((id) => {
      const f = ['cover.webp', 'cover.jpg', 'cover.png'].map((n) => path.join(dir, id, n)).find((x) => fs.existsSync(x));
      return f ? [{ id, file: f }] : [];
    });
  },
  artDirection: {
    settings: [
      'табло вылетов в пустом терминале ночью', 'выход на посадку с очередью и рюкзаками', 'вид из иллюминатора на крыло на рассвете',
      'лента выдачи багажа с одним чемоданом', 'такси в аэропорт под дождём', 'пересадка: бег по длинному коридору терминала',
      'стол с паспортом, посадочным и кофе перед вылетом', 'самолёт на рулёжке в тумане', 'карта мира с отмеченными перелётами на стене',
      'семья с детьми в зале ожидания', 'стойка регистрации ранним утром',
    ],
  },
  factsFrom,
  prepare,
  toArticle,
  contentFile,
  mergeLocales,
  pageUrl,
  localeOf,
  checks: require('./checks'),
  validate,
  saveDraft,
  publish,
  existing,
  perfKey,
  perfPages,
  keywords,
  APP_STORE,
  LANG,
};
