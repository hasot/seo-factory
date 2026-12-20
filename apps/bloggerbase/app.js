'use strict';
// Завод BloggerBase: подборки блогеров по нишам (данные своей базы) и сравнения сервисов.
const fs = require('fs');
const path = require('path');
const state = require('../../core/state');
const { fromBlocks } = require('../../core/article');
const { extractNumbers } = require('../../core/text');
const kw = require('./keywords');

const SITE = 'https://blogger-base.ru';
const ROOT = path.join(__dirname, '..', '..');
const P = (n) => path.join(__dirname, 'prompts', n);
const FACTORY = `node ${path.join(ROOT, 'bin', 'factory.js')}`;
const apiDefault = () => require('./api');

const readJson = (dir, n, fb = null) => (fs.existsSync(path.join(dir, n)) ? JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')) : fb);

// Факты, которые странице можно утверждать: числа из llms.txt и числа каналов из базы.
function factsFrom(llms, input) {
  const numbers = extractNumbers(llms)
    .filter((n) => n.unit)
    .map((n) => ({ value: n.value, unit: n.unit, about: 'llms.txt' }));
  for (const c of (input && input.candidates) || []) {
    extractNumbers(`${c.name || ''}. ${c.description || ''}`)
      .filter((n) => n.unit)
      .forEach((n) => numbers.push({ value: n.value, unit: n.unit, about: c.name }));
    numbers.push({ value: c.followers, unit: 'subscribers', about: c.name, tolerance: 0.05 });
    const act = c.activity || {};
    if (act.medianViews != null) numbers.push({ value: act.medianViews, unit: 'views', about: c.name, tolerance: 0.05 });
  }
  const forbidden = [
    /\d[\d\s ]*\s*(блогер|канал|автор)[а-яё]*\s+в\s+(нашей\s+)?базе/i,
    /в\s+(нашей\s+)?базе\s+(уже\s+)?(более|больше|свыше|около|почти)\s+\d/i,
    'рассылает письма автоматически',
    'отправляет письма блогерам автоматически',
    'автоматически отправляет письма',
  ];
  return { numbers: numbers.filter((n) => Number.isFinite(n.value)), forbidden };
}

function toArticle(workDir) {
  const page = readJson(workDir, 'page.json', {});
  if (page.kind === 'niche' || page.items) {
    const blocks = (page.items || []).map((it) => ({ t: 'p', text: it.text }));
    (page.figures || []).forEach((f) => blocks.push({ t: 'img', src: f.src, alt: f.alt }));
    return fromBlocks({ ...page, blocks: [{ t: 'h2', text: page.category || 'Подборка' }, ...blocks] });
  }
  return fromBlocks(page);
}

async function prepare(topic, workDir, { api = apiDefault() } = {}) {
  fs.copyFileSync(path.join(__dirname, 'services.md'), path.join(workDir, 'services.md'));
  const llms = await api.text(`${SITE}/llms.txt`);
  fs.writeFileSync(path.join(workDir, 'llms.txt'), llms);
  const allExisting = await api.get('/admin/blog/existing');
  // Возобновление собственного серверного черновика не создаёт вторую страницу.
  const draftRoot = state.dir('drafts', 'bloggerbase');
  const ownDraft = fs.readdirSync(draftRoot).some(id => {
    const savedTopic = readJson(path.join(draftRoot, id), 'topic.json', {});
    const site = readJson(path.join(draftRoot, id), 'site.json', {});
    return savedTopic.id === topic.id && site.id && site.slug === (topic.slug || topic.id);
  });
  const existing = allExisting.filter(p => !(ownDraft && p.status === 'draft' && p.slug === (topic.slug || topic.id)));
  fs.writeFileSync(path.join(workDir, 'existing.json'), JSON.stringify(existing, null, 2));
  let input = null;
  if (topic.kind === 'niche') {
    const q = new URLSearchParams();
    if (topic.category) q.set('category', topic.category);
    input = await api.get(`/admin/blog/niche-input?${q}`);
    fs.writeFileSync(path.join(workDir, 'input.json'), JSON.stringify(input, null, 2));
  }
  const existingUrls = new Set([
    ...existing.map((p) => `/blog/${p.slug}`),
    '/reklama-u-blogerov', '/tseny-na-reklamu-u-blogerov', '/skolko-stoit-bloger', '/blogers', '/offer', '/blog',
  ]);
  return {
    existing,
    existingUrls,
    allowedPaths: [/^\/reklama-u-blogerov(\/[a-z-]+)?$/, /^\/blogers(\/[a-z-]+)?$/, /^\/blogger\/[a-z0-9]+$/],
    facts: factsFrom(llms, input),
    slug: topic.kind === 'niche' ? (input && input.slug) : (topic.slug || topic.id),
    today: state.today(),
    flat: topic.kind === 'niche',
    limits: { seoTitleMin: 30, seoTitle: 60, descMin: 100, descMax: 160, minWords: topic.kind === 'niche' ? 450 : 900, maxWords: topic.kind === 'niche' ? 2000 : 3000, maxWordsFloor: topic.kind === 'niche' ? 1200 : 1500 },
    vars: {
      SLUG: topic.kind === 'niche' ? (input && input.slug) || '' : topic.slug || topic.id,
      CATEGORY: (input && input.category) || topic.category || '',
      CATEGORY_SLUG: ((input && input.slug) || '').replace(/^top-blogerov-/, ''),
    },
  };
}

const TOOLS = {
  researcher: ['Read', 'Write', 'Glob', 'Grep', 'WebFetch', 'WebSearch', `Bash(${FACTORY} serp:*)`],
  writer: ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebFetch', 'Bash(curl -s -o /tmp/bb-:*)', 'Bash(cwebp:*)', 'Bash(mkdir:*)', 'Bash(ls:*)', 'mcp__higgsfield__generate_image_batch', 'mcp__higgsfield__generate_image', 'mcp__higgsfield__jobs_wait'],
  editor: ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebFetch', `Bash(${FACTORY} check:*)`],
};

// Секреты BloggerBase и любые запросы curl, кроме скачивания картинок, ролям недоступны:
// страница из выдачи может попытаться уговорить роль опубликовать что-то в обход approve.
const disallowedTools = () => [
  `Read(/${require('os').homedir()}/.bloggerbase-autopublish/**)`,
  `Read(/${require('os').homedir()}/.content-factory/chrome-profile/**)`,
  'Bash(curl -X:*)', 'Bash(curl --request:*)', 'Bash(curl -d:*)', 'Bash(curl -F:*)',
];

async function validate(workDir, { api = apiDefault() } = {}) {
  return api.publish(workDir, { dryRun: true });
}

// Черновик кладётся на сайт BloggerBase со статусом draft (видно в админке, не видно читателям)
// и копией в заводе: ~/.content-factory/drafts/bloggerbase/<id>/ (site.json — id страницы на сайте).
async function saveDraft(workDir, report, topic, { api = apiDefault(), needsHuman = false } = {}) {
  const r = await api.publish(workDir, { dryRun: false, status: 'draft' });
  if (!r.ok) throw new Error(`черновик на сайт не лёг: ${r.errors.join('; ')}`);
  const id = path.basename(workDir);
  const dir = path.join(state.dir('drafts', 'bloggerbase'), id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(workDir, dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'topic.json'), JSON.stringify(topic, null, 2));
  fs.writeFileSync(path.join(dir, 'site.json'), JSON.stringify({ id: r.id, slug: r.slug, url: r.url || `${SITE}/blog/${r.slug}`, needsHuman }, null, 2));
  return id;
}

// Ключ IndexNow сайта (файл <ключ>.txt лежит в корне blogger-base.ru): секреты завода, затем старый автопостинг.
function indexNowKey() {
  const home = require('os').homedir();
  for (const f of [path.join(home, '.bloggerbase-autopublish', 'indexnow.key'), path.join(home, 'bloggerbase-autopublish', 'autopublish', 'indexnow.key')]) {
    if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  }
  return null;
}

// Вышла статья → IndexNow (Яндекс подхватит за часы, а не недели) и пометка «отправлено» в site.json.
async function submit(draftDir, url, { ping = require('../../core/indexnow').ping, key = indexNowKey() } = {}) {
  if (!key) return null;
  const res = await ping({ host: 'blogger-base.ru', key, urls: [url, `${SITE}/blog`] });
  const f = path.join(draftDir, 'site.json');
  if (fs.existsSync(f)) {
    const site = JSON.parse(fs.readFileSync(f, 'utf8'));
    fs.writeFileSync(f, JSON.stringify({ ...site, submitted: { at: new Date().toISOString(), indexnow: res } }, null, 2));
  }
  return res;
}

// Публикация = перевод черновика на сайте в published. Повторно статью не загружаем.
async function publish(draftDir, { api = apiDefault(), ping } = {}) {
  const f = path.join(draftDir, 'site.json');
  let url;
  if (!fs.existsSync(f)) {
    const r = await api.publish(draftDir, { dryRun: false });
    if (!r.ok) throw new Error(`публикация не прошла: ${r.errors.join('; ')}`);
    url = r.url || `${SITE}/blog/${r.slug}`;
  } else {
    const site = JSON.parse(fs.readFileSync(f, 'utf8'));
    await api.setStatus(site.id, 'published');
    url = site.url;
  }
  await submit(draftDir, url, ping ? { ping } : {}).catch(() => null);
  return url;
}

// Отклонённый черновик прячем с сайта (hidden), чтобы не висел в админке как готовый.
async function discard(draftDir, { api = apiDefault() } = {}) {
  const f = path.join(draftDir, 'site.json');
  if (!fs.existsSync(f)) return;
  await api.setStatus(JSON.parse(fs.readFileSync(f, 'utf8')).id, 'hidden');
}

async function existing({ api = apiDefault() } = {}) {
  return api.get('/admin/blog/existing');
}

// Тема для статьи — про рекламу у блогеров, цены, поиск и подбор, или ниша во множественном числе.
// Запросы с именем одного блогера закрывают карточки /blogger/<id>, статья им не нужна.
const BUSINESS = /реклам|интеграц|посев|инфлюенс|маркир|монетиз|продвиж|подбор|подобрат|найти|поиск|ищу|цен[аыуе]|стоимост|сколько стоит|купить|покупк|заказ|баз[аеуы]|каталог|бирж|сервис|платформ|сотрудничеств|бартер|агентств|автора блога|для бизнеса/;
const NICHE = /(^|\s)(блогеры|блоггеры|блогеров|блоггеров|блогерам)(\s|$)/;
const relevant = (q) => BUSINESS.test(q) || (NICHE.test(q) && !/\sи\s/.test(q));

const keywords = {
  relevant,
  async expand(seed) {
    const found = await kw.expand(typeof seed === 'string' ? seed : seed.phrase, { quick: true });
    return [...found].map(([phrase, v]) => ({ phrase, score: v.score, engines: [...v.engines], intent: kw.intent(phrase) }));
  },
  cluster: (rows) => kw.cluster(rows),
  tag: (r) => ({ ...r, intent: kw.intent(r.phrase) }),
};

module.exports = {
  name: 'bloggerbase',
  site: SITE,
  locales: ['ru'],
  // Сниппет (seo-machine): title 30–60 символов, описание 70–160 (у нас строже — от 100).
  // Объём: не больше полутора медиан топа, в пределах 1 500–3 000 слов (core/checks/seo.js, wordCap).
  limits: { seoTitleMin: 30, seoTitle: 60, descMin: 100, descMax: 160, minWords: 900, maxWords: 3000, maxWordsFloor: 1500 },
  mode: 'draft',
  // Одна статья в неделю (решение Дмитрия 2026-12-20: каждый день — перебор). Неделя статья живёт на нашем сайте,
  // дальше её версии уходят на площадки (distribution); индекс, выпуск очереди и раздача проверяются ежедневно.
  schedule: ['tue'],
  perDay: 1,
  // Автопилот (решение Дмитрия 2026-12-17): неделю публикуем прошедшие ворота статьи без одобрения, по одной в день.
  // После даты — снова черновики и /approve.
  autopilot: { until: '2026-12-24' },
  gscSite: 'sc-domain:blogger-base.ru',
  // После публикации — переобход в Яндекс.Вебмастере (YANDEX_WEBMASTER_TOKEN в envFile) и карта сайта в Search Console.
  crawl: { site: SITE, sitemap: `${SITE}/sitemap.xml`, envFile: path.join(require('os').homedir(), '.bloggerbase-autopublish', 'distribution.env') },
  // Анализ проекта: карта сайта → какая страница какую задачу закрывает (core/project.js, агент project-analyst).
  project: {
    customerStrategy: true,
    sitemap: `${SITE}/sitemap.xml`,
    llms: true,
    skip: [/^\/blogger\//, /^\/(privacy|terms|refunds|contacts|redaktsiya)$/],
    groups: [
      { prefix: '/blogers/', label: 'Каталог блогеров по нишам: /blogers/<ниша> — список каналов ниши с контактами (по подписке)' },
      { prefix: '/blog/', label: 'Статьи блога: подборки топ-блогеров по нишам (/blog/top-blogerov-*) и сравнения сервисов' },
    ],
    maxAgeDays: 14,
  },
  projectFiles: { 'services.md': path.join(__dirname, 'services.md') },
  // Автопостинг: вышла статья → пост-анонс в Obsidian posts/ (draft) → по «да» Дмитрия — в Threads @yunkovv.
  social: {
    postsDir: path.join(require('os').homedir(), 'Library', 'Mobile Documents', 'iCloud~md~obsidian', 'Documents', 'posts'),
    langs: ['ru'],
  },
  // Раздача вышедших статей на внешние площадки (core/distribution). Площадки и правила — core/distribution/platforms.json.
  // API-площадки включаются ключами в envFile (TG_CHANNEL_TOKEN, TG_CHANNEL, VK_TOKEN, VK_GROUP_ID), ручные — account: true,
  // когда аккаунт заведён. Первые approveFirst публикаций на площадке — после «да» Дмитрия, дальше — сами.
  distribution: {
    enabled: true,
    envFile: path.join(require('os').homedir(), '.bloggerbase-autopublish', 'distribution.env'),
    waitDays: 7,
    approveFirst: 3,
    author: 'BloggerBase (от чьего имени — уточнить у Дмитрия)',
    notes: 'Аудитория — рекламодатели и маркетологи рунета. Если речь о цене рекламы у блогера, упомяни бесплатную оценку цены: https://blogger-base.ru/skolko-stoit-bloger',
    platforms: { telegram: {}, dzen: {}, vk: {}, teletype: { account: false }, sostav: { account: false }, spark: {}, tenchat: {}, 'tbank-secrets': {}, timeweb: {}, catalogs: {} },
  },
  seeds: () => require('./seeds.json').seeds,
  // Отдел агентов: прогоняется для каждой статьи (см. docs/design.md, «Отдел агентов»).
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
  allowedTools: (role) => TOOLS[role],
  disallowedTools,
  // Сравнение сервисов — с раскрытием, что BloggerBase наш (core/checks/geo.js, publisher-named).
  disclosure: {
    label: 'BloggerBase',
    product: /bloggerbase/i,
    competitors: /telega\.?in|epicstars|perfluence|getblogger|labelup|adblogger|blogger\.ru|socialjet|trendhero|livedune|popsters|blogerator|easyprbot/i,
    disclosed: /(мы|я)\s+(делаем|сделали|разрабатываем)\s+bloggerbase|bloggerbase\s+(делаем|сделали|разрабатываем)\s+мы|наш\s+(сервис|продукт|каталог)|(это|—)\s+наш(\s+сервис)?\b/i,
    example: 'BloggerBase делаем мы — держите это в уме',
  },
  // Цены тарифов BloggerBase — только из llms.txt. Контекст нужен: рядом с «BloggerBase» бывают цены каналов из базы.
  productFacts: { name: /bloggerbase|блогер\s*бейз/i, label: 'BloggerBase', context: /тариф|подписк|доступ|в месяц|за месяц|в год|за год|в неделю|за неделю|\/\s*мес|\/\s*7 дней|\/\s*30 дней/i },
  // Арт-директор (core/artdirection.js): места и ситуации наших клиентов для сцен обложек — из анализа клиентов.
  // Обложки вышедших статей (для cover-variety): og:image страниц блога из sitemap.
  async pastCovers() {
    const xml = await (await fetch(`${SITE}/sitemap.xml`)).text();
    const urls = [...xml.matchAll(/<loc>([^<]+\/blog\/[^<]+)<\/loc>/g)].map((m) => m[1]);
    const out = [];
    for (const u of urls) {
      try {
        const html = await (await fetch(u, { signal: AbortSignal.timeout(20000) })).text();
        const m = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/) || html.match(/<meta[^>]+content="([^"]+)"[^>]+property="og:image"/);
        if (m) out.push({ id: u.replace(`${SITE}/blog/`, ''), url: new URL(m[1], SITE).href });
      } catch {
        /* страница не открылась — без неё */
      }
    }
    return out;
  },
  artDirection: {
    market: 'Россия — деньги только рубли или купюры не видны (никаких долларов), посылки и коробки маркетплейсов без логотипов, вывески без читаемого текста',
    settings: [
      'селлер маркетплейса упаковывает заказы среди коробок на небольшом складе',
      'владелица кофейни у стойки утром до открытия',
      'преподаватель онлайн-школы готовится к уроку дома с гарнитурой',
      'маленький бренд косметики снимает продукт на подоконнике',
      'основатель приложения разбирает отзывы в коворкинге',
      'блогер распаковывает присланный товар перед съёмкой',
      'организатор мероприятия в пустом зале перед событием',
      'менеджер агентства раскладывает медиаплан на большом столе',
      'стол с образцами товара, телефоном и распечатанной таблицей бюджета',
    ],
  },
  factsFrom,
  prepare,
  toArticle,
  checks: require('./checks'),
  validate,
  saveDraft,
  publish,
  discard,
  existing,
  keywords,
};
