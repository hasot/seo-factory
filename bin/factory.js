#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');

const USAGE = `usage: factory <command> [args]

  init <app> <https://site> [--runner claude|codex|gemini]  создать завод для нового проекта (CLI агентов находит сам)
  topics <app>                          собрать запросы и предложить темы (Вордстат, подсказки, GSC, импорт)
  performance <app>                     неделя: позиции и CTR статей → что обновить, объединить, переписать
  analyze <app>                         разобрать сайт: какие страницы что закрывают, с чем связывать темы
  inspect <app>                         индексация вышедших статей (Search Console), гейт по формату
  crawl <app> <url>...                  позвать поисковики на страницы: переобход Яндекса + карта сайта в Search Console
  covers <app>                          отпечатки обложек сайта — новая обложка не должна на них походить
  painmap <app> [--locale xx] [--if-stale]  карта болей читателя (раз в 90 дней): боли, цитаты, цифры, форматы
  import <app> <файлы...>               загрузить выгрузки запросов: Вебмастер (.csv/.csv.gz) и Search Console (.zip)
  topic <app> approve|reject <id>...    утвердить / отклонить темы
  article <app> [--topic <id>] [--dry] [--resume <папка>]  статья по следующей теме → черновик (--resume: продолжить прогон)
  drafts [app]                          черновики с итогами проверок; открыть превью
  approve <draftId> [--announce] [--force]  опубликовать черновик (одна статья в день, лишние — в очередь) + пост-анонс
  release <app>                         выпустить одну одобренную статью из очереди (ежедневно)
  distribute <app> [--dry] [--url <адрес>]...  раздать вышедшие статьи на внешние площадки (ежедневно; --url — любая статья сайта)
  distribution <app> [approve <id> | done <id> <url> | reject <id> <почему>]  площадки и журнал раздачи; одобрить, отметить ручную публикацию
  announce <файл поста>                 одобрить и опубликовать пост-анонс (status → ready → poster.py)
  reject <draftId> <почему>             отклонить черновик (тема остаётся утверждённой)
  check <папка|page.json> [app]         прогнать проверки по странице и напечатать отчёт
  status                                что вышло, что ждёт человека
  wordstat "<фраза>"                    частота из Вордстата (Chrome завода)
  serp "<запрос>" [yandex|google]       топ выдачи
`;

const lazy = {
  app: () => require('../core/app'),
  topics: () => require('../core/topics'),
  drafts: () => require('../core/drafts'),
  state: () => require('../core/state'),
};
const topicsFile = (name) => path.join(__dirname, '..', 'apps', name, 'topics.json');
const flag = (args, name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

function findDraft(id) {
  for (const name of lazy.app().listApps()) {
    if (fs.existsSync(path.join(lazy.drafts().dirOf(name, id), 'page.json'))) return lazy.app().loadApp(name);
  }
  throw new Error(`нет черновика ${id} (factory drafts — список)`);
}

// Запуск одного агента приложения вне статьи (стратег тем, жизненный цикл, аналитик проекта).
async function runAppAgent(app, agentId, workDir, vars = {}) {
  const { loadAgents, runAgents } = require('../core/agents');
  const agent = loadAgents(app.agentsDir).find((a) => a.id === agentId);
  if (!agent) throw new Error(`нет агента ${agentId}`);
  const [r] = await runAgents([agent], { workDir, vars: { TODAY: lazy.state().today(), WORK: workDir, ...vars }, runRole: require('../core/roles').runRole, concurrency: 1, disallowedTools: app.disallowedTools ? app.disallowedTools() : [] });
  return r;
}

// Публикация черновика + пост-анонс в автопостинг (draft; сразу в Threads, если announceNow).
async function publishAndAnnounce(app, id, announceNow) {
  const url = await lazy.drafts().approve(app, id);
  console.log(`Опубликовано: ${url}`);
  // Сразу позвать поисковики: очередь переобхода Яндекса и карта сайта в Search Console (IndexNow — в publish приложения).
  const crawl = await require('../core/crawl').request(app, url).catch((e) => [`обход: ${e.message}`]);
  for (const line of crawl) console.log(line);
  await require('../core/notify').tg(`✅ ${app.name}: вышла статья ${url}${crawl.length ? `\n${crawl.join('\n')}` : ''}`);
  if (!app.social) return url;
  const social = require('../core/social');
  const done = path.join(lazy.state().dir('published', app.name), id);
  const topicFile = path.join(done, 'topic.json');
  const tl = require('fs').existsSync(topicFile) ? JSON.parse(require('fs').readFileSync(topicFile, 'utf8')).locale : null;
  const langs = app.socialLangs ? app.socialLangs(tl || 'ru') : app.social.langs;
  if (!langs.length) return url; // статьи на es/de/fr не анонсируем: аккаунтов на этих языках нет
  try {
    const file = await social.createAnnouncement(app, done, url, { langs });
    const post = social.sections(require('fs').readFileSync(file, 'utf8'));
    const text = Object.entries(post).map(([l, t]) => `## ${l.toUpperCase()}\n${t}`).join('\n\n');
    console.log(`\nПост-анонс (draft): ${file}\n\n${text}`);
    if (announceNow) {
      console.log(await social.announce(file));
      await require('../core/notify').tg(`📣 ${app.name}: анонс статьи опубликован в Threads`);
    } else {
      console.log(`\nОпубликовать пост: factory announce "${file}"`);
      await require('../core/notify').tg(`📝 ${app.name}: пост-анонс готов (draft)\n\n${text}\n\nОпубликовать: factory announce "${file}"`);
    }
  } catch (e) {
    console.error(`автопостинг: ${e.message}`);
    await require('../core/notify').tg(`⚠️ ${app.name}: статья вышла, но пост-анонс не готов — ${e.message}`);
  }
  return url;
}

const commands = {
  async init([name, site, ...rest]) {
    console.log(require('../core/scaffold').create(name, site, undefined, { runner: flag(rest, '--runner') }));
    return 0;
  },
  async wordstat([phrase]) {
    console.log(JSON.stringify(await require('../core/wordstat').top(phrase), null, 2));
  },

  async serp([query, engine = 'yandex']) {
    console.log(JSON.stringify(await require('../core/serp').top(query, engine), null, 2));
  },

  async analyze([name]) {
    const app = lazy.app().loadApp(name);
    const map = await require('../core/project').analyze(app);
    console.log(`${name}: страниц на сайте ${map.allPaths.length}, разобрано посадочных ${map.pages ? map.pages.length : 0}, правил ссылок ${(map.rules || []).length}`);
    console.log(`Карта: ${require('path').join(require('../core/project').dir(name), 'project-map.md')}`);
  },

  async painmap([name, ...rest]) {
    const app = lazy.app().loadApp(name);
    const pm = require('../core/painmap');
    const locale = flag(rest, '--locale') || (app.locales && app.locales.length > 1 ? require('../core/pace').localeFor(app) : 'ru');
    if (rest.includes('--if-stale') && !pm.stale(name, locale)) {
      console.log(`${name} (${locale}): карта болей свежая`);
      return 0;
    }
    const L = (app.LANG && app.LANG[locale]) || null;
    const vars = L ? { LANG: L.name, MARKET: L.market } : { LANG: 'русский', MARKET: 'Россия' };
    const r = await pm.build(app, { locale, vars });
    if (r.ok) {
      console.log(`${name} (${locale}): карта болей готова — ${require('path').join(r.dir, 'pain-map.md')}`);
      return 0;
    }
    const msg = `${name} (${locale}): карта болей не прошла проверку — ${r.problems.slice(0, 5).join('; ')}`;
    console.error(`${msg}\nЧерновик: ${r.dir}`);
    await require('../core/notify').tg(`🗺 ${msg}`);
    return 1;
  },

  async crawl([name, ...urls]) {
    const app = lazy.app().loadApp(name);
    for (const url of urls) for (const line of await require('../core/crawl').request(app, url)) console.log(`${url}: ${line}`);
    return 0;
  },

  async inspect([name]) {
    const app = lazy.app().loadApp(name);
    if (!app.gscSite) return 0;
    const res = await require('../core/indexing').run(app);
    const google = (i) => (!i ? '—' : i.error ? `ошибка — ${i.error}` : i.indexed ? 'в индексе' : `ещё не в индексе (${i.coverage || i.verdict || '—'})`);
    const yandex = (y) => (!y ? '—' : y.error ? `ошибка — ${y.error}` : y.indexed ? 'в поиске' : 'ещё не в поиске');
    for (const p of res) console.log(`${p.url}: Google ${google(p.inspection)}; Яндекс ${yandex(p.yandex)}`);
    const held = [...require('../core/indexing').heldFormats(app)];
    if (held.length) {
      console.log(`Форматы на паузе (первая страница 28+ дней не в индексе): ${held.join(', ')}`);
      await require('../core/notify').tg(`⏸ ${name}: форматы на паузе — первая страница 28+ дней не в индексе Google: ${held.join(', ')}`);
    }
    return 0;
  },

  async covers([name]) {
    const app = lazy.app().loadApp(name);
    if (!app.pastCovers) throw new Error(`${name}: приложение не умеет перечислять обложки (app.pastCovers)`);
    const art = require('../core/artdirection');
    const os = require('os');
    const out = [];
    for (const c of await app.pastCovers()) {
      let file = c.file;
      try {
        if (!file) {
          const r = await fetch(c.url, { signal: AbortSignal.timeout(30000) });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          file = path.join(os.tmpdir(), `cf-cover-${process.pid}-${out.length}${path.extname(new URL(c.url).pathname) || '.jpg'}`);
          fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
        }
        const hash = art.dhash(file);
        if (hash) out.push({ id: c.id, hash });
      } catch (e) {
        console.error(`${c.id}: ${e.message}`);
      } finally {
        if (!c.file && file) fs.rmSync(file, { force: true });
      }
    }
    fs.writeFileSync(path.join(lazy.state().dir(name), 'cover-hashes.json'), JSON.stringify(out, null, 2));
    // Сколько обложек сайта уже похожи друг на друга — показатель однотипности.
    let pairs = 0;
    for (let i = 0; i < out.length; i += 1) for (let j = i + 1; j < out.length; j += 1) if (art.distance(out[i].hash, out[j].hash) <= art.SIMILAR) pairs += 1;
    console.log(`${name}: отпечатков обложек ${out.length}, пар почти одинаковых ${pairs}`);
    return 0;
  },

  async performance([name]) {
    const app = lazy.app().loadApp(name);
    const { rows, file } = await require('../core/performance').collect(app);
    const work = lazy.state().dir(name, 'lifecycle', lazy.state().today());
    require('fs').copyFileSync(file, path.join(work, 'performance.json'));
    require('fs').writeFileSync(path.join(work, 'existing.json'), JSON.stringify(await app.existing(), null, 2));
    const r = await runAppAgent(app, 'lifecycle', work);
    const f = path.join(work, 'lifecycle.json');
    const plan = r.ok && require('fs').existsSync(f) ? JSON.parse(require('fs').readFileSync(f, 'utf8')) : [];
    const act = plan.filter((x) => x.action && x.action !== 'keep' && x.action !== 'wait');
    const top = rows.slice(0, 5).map((x) => `${x.slug}: ${x.clicks} кл. / ${x.impressions} пок. (было ${x.prev.clicks}/${x.prev.impressions}), поз. ${x.position ?? '—'}`);
    const msg = `📈 ${name}: неделя блога\n${top.join('\n')}\n\nЧто сделать (${act.length}):\n${act.slice(0, 10).map((x) => `• ${x.slug} — ${x.action}: ${x.why}`).join('\n') || '—'}\n\nПодробно: ${f}`;
    console.log(msg);
    await require('../core/notify').tg(msg);
  },

  async import([name, ...files]) {
    lazy.app().loadApp(name);
    const n = require('../core/keywords/imports').importFiles(name, files.map((f) => path.resolve(f)));
    console.log(`${name}: загружено запросов — ${n}. Они пойдут в следующий factory topics ${name}.`);
  },

  async topics([name, ...rest]) {
    const app = lazy.app().loadApp(name);
    const locale = flag(rest, '--locale') || (app.locales && app.locales.length > 1 ? 'ru' : null);
    const L = (app.LANG && locale && app.LANG[locale]) || null;
    const langVars = L ? { LOCALE: locale, LANG: L.name, MARKET: L.market } : {};
    // Understand customers before spending requests on keyword discovery.
    const work = lazy.state().dir(name, 'strategy', `${lazy.state().today()}${locale ? `-${locale}` : ''}`);
    const projectMap = await require('../core/project').ensure(app, work);
    const seeds = app.project?.customerStrategy
      ? require('../core/topic-planning').audienceSeeds(projectMap, locale || 'ru')
      : app.seeds(locale || undefined);
    const { collect } = require('../core/keywords/collect');
    const wordstat = require('../core/wordstat');
    const gsc = require('../core/keywords/gsc');
    const imported = require('../core/keywords/imports').load(name);
    let clusters;
    try {
      clusters = await collect(app, seeds, {
        imported: locale && locale !== 'ru' ? [] : imported,
        locale: locale || undefined,
        wordstat: !locale || locale === 'ru' ? (p) => wordstat.top(p) : null,
        gsc: app.gscSite ? () => gsc.queries({ site: app.gscSite }) : null,
      });
    } catch (e) {
      if (e.reason !== 'login' && e.reason !== 'captcha') throw e;
      console.error(`Вордстат: ${e.message} — собираю без частоты`);
      const why = e.reason === 'captcha' ? 'Вордстат показал капчу — пройди её в Chrome завода' : 'Вордстат требует вход в Яндекс в Chrome завода';
      await require('../core/notify').tg(`✋ ${name}: ${why}. Темы собраны без частоты (подсказки, импорт, Search Console).`);
      clusters = await collect(app, seeds, { imported: locale && locale !== 'ru' ? [] : imported, locale: locale || undefined, wordstat: null, gsc: app.gscSite ? () => gsc.queries({ site: app.gscSite }) : null });
    }
    const existingPages = await app.existing(locale || undefined);
    const added = lazy.topics().addProposed(topicsFile(name), clusters.slice(0, 40), existingPages, { locale });
    // Динамика спроса за год — по главным запросам новых и ещё не утверждённых тем.
    const proposed = lazy.topics().load(topicsFile(name)).topics.filter((t) => t.status === 'proposed' && (!locale || (t.locale || 'ru') === locale));
    const ws = require('../core/wordstat');
    const data = lazy.topics().load(topicsFile(name));
    for (const t of data.topics.filter((x) => x.status === 'proposed' && (!locale || (x.locale || 'ru') === locale) && (!locale || locale === 'ru')).slice(0, 40)) {
      try {
        const dyn = await ws.dynamics(t.mainQuery);
        if (dyn) t.trend = dyn.trend;
        if (t.wordstat == null) t.wordstat = (await ws.top(t.mainQuery)).total;
      } catch (e) {
        console.error(`динамика «${t.mainQuery}»: ${e.message}`);
      }
    }
    require('fs').writeFileSync(topicsFile(name), `${JSON.stringify(data, null, 2)}\n`);
    // Стратег расставляет приоритеты по ценности для бизнеса; решение остаётся за Дмитрием.
    if (app.agentsDir && proposed.length) {
      require('fs').writeFileSync(path.join(work, 'candidates.json'), JSON.stringify(data.topics.filter(t => t.status === 'proposed' && (!locale || (t.locale || 'ru') === locale)), null, 2));
      require('fs').writeFileSync(path.join(work, 'existing.json'), JSON.stringify(existingPages, null, 2));
      try {
        require('fs').writeFileSync(path.join(work, 'llms.txt'), await (await fetch(`${app.site}/llms.txt`)).text());
      } catch {
        /* без llms.txt */
      }
      require('../core/painmap').attach(name, locale || 'ru', work);
      const r = await runAppAgent(app, 'strategist', work, langVars);
      const f = path.join(work, 'strategy.json');
      if (r.ok && require('fs').existsSync(f)) lazy.topics().applyStrategy(topicsFile(name), JSON.parse(require('fs').readFileSync(f, 'utf8')));
      else console.error(`стратег: ${r.reason}`);
    }
    const all = lazy.topics().load(topicsFile(name)).topics.filter((t) => t.status === 'proposed' && (!locale || (t.locale || 'ru') === locale)).sort((a, b) => (b.priority || 0) - (a.priority || 0));
    console.log(`Новых тем: ${added.length}, всего предложено: ${all.length}\n`);
    console.log('| приоритет | id | запрос | в месяц | тренд | показы сайта | уже в выдаче | совет стратега |\n|---|---|---|---|---|---|---|---|');
    for (const t of all) console.log(`| ${t.priority ?? '—'} | ${t.id} | ${t.mainQuery} | ${t.wordstat ?? '—'} | ${t.trend && t.trend.changePct != null ? `${t.trend.changePct > 0 ? '+' : ''}${t.trend.changePct}%` : '—'} | ${t.impressions || '—'} | ${t.quickWin ? `${t.quickWinEngine || 'google'} ~${t.quickWinPosition ?? ''}` : '—'} | ${t.strategy ? `${t.strategy.action}: ${t.strategy.why}` : '—'} |`);
    console.log(`\nУтвердить: factory topic ${name} approve <id> ...`);
    return 0;
  },

  async topic([name, action, ...ids]) {
    if (!['approve', 'reject'].includes(action) || !ids.length) throw new Error('factory topic <app> approve|reject <id>...');
    for (const id of ids) {
      const t = lazy.topics().setStatus(topicsFile(name), id, action === 'approve' ? 'approved' : 'rejected');
      console.log(`${t.id}: ${t.status}`);
    }
  },

  async article([name, ...rest]) {
    const app = lazy.app().loadApp(name);
    const file = topicsFile(name);
    const id = flag(rest, '--topic');
    const pace = require('../core/pace');
    // Ежедневный режим (без --topic): не больше одной статьи в день.
    if (!id && !rest.includes('--force') && pace.wroteToday(app)) {
      console.log(`${name}: сегодня статья уже написана — следующая завтра`);
      return 0;
    }
    // Многоязычный завод: язык дня по кругу (или --locale).
    const locale = app.locales && app.locales.length > 1 ? flag(rest, '--locale') || pace.localeFor(app) : undefined;
    let topic = id ? lazy.topics().load(file).topics.find((t) => t.id === id) : lazy.topics().nextApproved(file, { locale });
    // Автопилот: нет утверждённых — завод сам берёт лучшую предложенную тему; нет и предложенных — сначала собирает темы рынка.
    if (!topic && !id && pace.autopilot(app)) {
      topic = lazy.topics().autoPick(file, { locale, heldFormats: require('../core/indexing').heldFormats(app), project: require('../core/project').readMap(app) });
      if (!topic && locale) {
        await commands.topics([name, '--locale', locale]);
        topic = lazy.topics().autoPick(file, { locale, heldFormats: require('../core/indexing').heldFormats(app), project: require('../core/project').readMap(app) });
      }
      if (topic) await require('../core/notify').tg(`🤖 ${name}: автопилот взял тему «${topic.mainQuery}»${topic.strategy ? ` — ${topic.strategy.why}` : ''}`);
    }
    if (!topic) {
      const msg = id ? `нет темы ${id}` : 'нет утверждённых тем';
      console.log(`${name}: ${msg}`);
      if (!id) await require('../core/notify').tg(`✋ ${name}: ${msg}${locale ? ` (${locale})` : ''} — запусти /bb-topics и утверди несколько`);
      return id ? 1 : 0;
    }
    // --resume дожимает черновик «нужен человек» — его тема уже помечена drafted.
    if (topic.status === 'published' || (topic.status === 'drafted' && !rest.includes('--resume'))) {
      console.log(`${name}: тема ${topic.id} уже ${topic.status === 'published' ? 'опубликована' : 'в черновиках'}`);
      return 1;
    }
    // --resume <папка>: продолжить прогон (аналитики и автор уже отработали) — только цикл правок по текущим правилам.
    const resumeDir = flag(rest, '--resume');
    const r = await require('../core/pipeline').runArticle(app, topic, { dry: rest.includes('--dry'), resume: resumeDir ? path.resolve(resumeDir) : null });
    // Пометки — только если статья реально получилась (капча или сбой до письма темы не тратят).
    if (r.status === 'draft' || r.status === 'rejected' || (r.status === 'needs-human' && r.draftId)) {
      lazy.topics().afterRun(file, topic.id, r.status === 'needs-human' ? 'draft' : r.status);
      pace.markWritten(app, lazy.state().today(), topic.id);
    }
    // Автопилот: статья прошла все ворота → публикация без одобрения (одна в день, сверх — очередь).
    if (r.status === 'draft' && !rest.includes('--draft-only') && pace.autopilot(app)) {
      const p = await pace.approve(app, r.draftId, { publishNow: (x) => publishAndAnnounce(app, x, false) });
      if (p.status === 'queued') await require('../core/notify').tg(`🕐 ${name}: автопилот — статья выйдет ${p.date} (одна в день)`);
    }
    console.log(`${name}: ${r.status}${r.draftId ? ` — черновик ${r.draftId}` : ''}${r.reason ? ` — ${r.reason}` : ''}${r.rounds != null ? `, кругов правки: ${r.rounds}` : ''}\n${r.dir || ''}`);
    if (r.report) console.log(`\n${require('../core/checks').formatReport(r.report)}`);
    return ['draft', 'busy', 'dry', 'needs-human', 'paused'].includes(r.status) ? 0 : 3;
  },

  async drafts([name, ...rest]) {
    const names = name ? [name] : lazy.app().listApps();
    let n = 0;
    for (const a of names) {
      for (const d of lazy.drafts().list(a)) {
        n += 1;
        const html = require('../core/preview').render(d.dir);
        console.log(`${a} | ${d.id} | «${d.title}» | проверки ${d.passed}/${d.total}, замечаний ${d.warns}\n  превью: ${html}`);
        if (rest.includes('--open')) require('child_process').execFileSync('open', [html]);
      }
    }
    if (!n) console.log('Черновиков нет.');
  },

  async approve([id, ...rest]) {
    const app = findDraft(id);
    const pace = require('../core/pace');
    const r = await pace.approve(app, id, { publishNow: (x) => publishAndAnnounce(app, x, rest.includes('--announce')), force: rest.includes('--force') });
    if (r.status === 'queued') {
      console.log(`Лимит — одна статья в день: ${id} в очереди, выйдет ${r.date} (ежедневный запуск выпустит сам). Сразу — approve ${id} --force`);
      await require('../core/notify').tg(`🕐 ${app.name}: статья одобрена, выйдет ${r.date} — не больше одной публикации в день`);
    }
    return 0;
  },

  // Ежедневно: выпустить одну одобренную статью из очереди, если сегодня ещё ничего не выходило.
  // Раздача вышедших статей на внешние площадки (core/distribution, реестр platforms.json).
  async distribute([name, ...rest]) {
    const app = lazy.app().loadApp(name);
    const urls = [];
    rest.forEach((a, i) => a === '--url' && rest[i + 1] && urls.push(rest[i + 1]));
    const { report } = await require('../core/distribution').run(app, { dry: rest.includes('--dry'), urls });
    console.log(report.length ? report.join('\n') : `${name}: раздавать нечего (статьи ждут индекса и ${require('../core/distribution').config(app).waitDays} дней, или темп площадок исчерпан)`);
    return 0;
  },

  async distribution([name, action, id, ...rest]) {
    const app = lazy.app().loadApp(name);
    const dist = require('../core/distribution');
    if (!action) {
      console.log(dist.summary(app).join('\n'));
      return 0;
    }
    if (action === 'approve') {
      const url = await dist.approve(app, id);
      console.log(`Опубликовано: ${url || id}`);
      return 0;
    }
    if (action === 'done') {
      const v = await dist.done(app, id, rest[0]);
      console.log(v.ok ? `Записано, страница в порядке: ${rest[0]}` : `Записано, но: ${v.errors.join('; ')}`);
      return v.ok ? 0 : 1;
    }
    if (action === 'reject') {
      dist.reject(app, id, rest.join(' '));
      console.log(`Отклонено: ${id}`);
      return 0;
    }
    throw new Error('factory distribution <app> [approve <id> | done <id> <url> | reject <id> <почему>]');
  },

  async release([name]) {
    const app = lazy.app().loadApp(name);
    const r = await require('../core/pace').releaseQueued(app, { publishNow: (x) => publishAndAnnounce(app, x, false) });
    console.log(r ? `${name}: из очереди вышла ${r.id}` : `${name}: из очереди сегодня ничего`);
  },

  async announce([file]) {
    console.log(await require('../core/social').announce(path.resolve(file)));
  },

  async reject([id, ...why]) {
    const app = findDraft(id);
    console.log(`Отклонено: ${await lazy.drafts().reject(app, id, why.join(' '))}`);
  },

  async check([target, appName]) {
    const dir = target.endsWith('.json') ? path.dirname(path.resolve(target)) : path.resolve(target);
    // Приложение — из аргумента или из пути папки статьи (…/work/bordy/…): редактор Bordy зовёт check без имени.
    const name = appName || (dir.split(path.sep).includes('bordy') ? 'bordy' : 'bloggerbase');
    const app = lazy.app().loadApp(name);
    const read = (n, fb) => (fs.existsSync(path.join(dir, n)) ? JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')) : fb);
    const { runChecks, formatReport } = require('../core/checks');
    const { verifyLedger } = require('../core/ledger');
    const llms = fs.existsSync(path.join(dir, 'llms.txt')) ? fs.readFileSync(path.join(dir, 'llms.txt'), 'utf8') : '';
    const input = read('input.json', null);
    const page = read('page.json', {});
    const existing = read('existing.json', []);
    const ledger = read('ledger.json', []);
    const niche = page.kind === 'niche';
    const topic = read('topic.json', {});
    const bordy = name === 'bordy';
    const locale = topic.locale || 'ru';
    const ctx = {
      app, workDir: dir, page, input, ledger, existing, llms, topic, locale,
      painMap: read('pain-map.json', null) || require('../core/painmap').read(name, locale),
      ledgerAtResearch: read('ledger.research.json', []),
      project: read('project-map.json', null),
      brief: read('brief.json', {}),
      serp: read('serp.json', {}),
      sources: await verifyLedger(ledger),
      facts: app.factsFrom ? app.factsFrom(llms, bordy ? locale : input) : { numbers: [], forbidden: [] },
      existingUrls: new Set(existing.flatMap((p) => (p.url ? [p.url, p.url.replace(/\/$/, '')] : [`/blog/${p.slug}`]))),
      allowedPaths: bordy
        ? [/^\/((ru|es|de|fr)\/)?[a-z0-9-]*\/?$/]
        : [/^\/(reklama-u-blogerov|tseny-na-reklamu-u-blogerov|skolko-stoit-bloger|blogers|offer|blog)(\/[a-z0-9-]*)?$/, /^\/blogger\//],
      flat: niche,
      limits: niche ? { ...app.limits, minWords: 450, maxWords: 2000, maxWordsFloor: 1200 } : app.limits,
      slug: page.slug,
    };
    const report = runChecks(app.toArticle(dir), ctx, [...require('../core/checks/all'), ...(app.checks || [])]);
    console.log(formatReport(report));
    return report.ok ? 0 : 1;
  },

  async status() {
    const st = lazy.state();
    for (const name of lazy.app().listApps()) {
      const t = fs.existsSync(topicsFile(name)) ? lazy.topics().load(topicsFile(name)).topics : [];
      const by = (s) => t.filter((x) => x.status === s).length;
      const count = (kind) => {
        const d = path.join(st.base(), kind, name);
        return fs.existsSync(d) ? fs.readdirSync(d).length : 0;
      };
      console.log(`${name}: темы — предложено ${by('proposed')}, утверждено ${by('approved')}, вышло ${by('published')}; черновиков ${count('drafts')}, отбраковано ${count('rejected')}, опубликовано заводом ${count('published')}`);
    }
    const logs = path.join(st.base(), 'logs');
    if (fs.existsSync(logs)) {
      const last = fs.readdirSync(logs).sort().pop();
      if (last) console.log(`Последний лог: ${path.join(logs, last)}`);
    }
  },
};

async function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || !commands[cmd]) {
    process.stderr.write(USAGE);
    return 2;
  }
  return (await commands[cmd](rest)) ?? 0;
}

module.exports = { commands, main };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(e.message);
    process.exit(1);
  });
}
