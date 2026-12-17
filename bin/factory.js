#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');

const USAGE = `usage: factory <command> [args]

  topics <app>                          собрать запросы и предложить темы (Вордстат, подсказки, GSC, импорт)
  analyze <app>                         разобрать сайт: какие страницы что закрывают, с чем связывать темы
  import <app> <файлы...>               загрузить выгрузки запросов: Вебмастер (.csv/.csv.gz) и Search Console (.zip)
  topic <app> approve|reject <id>...    утвердить / отклонить темы
  article <app> [--topic <id>] [--dry]  написать статью по следующей утверждённой теме → черновик
  drafts [app]                          черновики с итогами проверок; открыть превью
  approve <draftId>                     опубликовать черновик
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

const commands = {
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

  async import([name, ...files]) {
    lazy.app().loadApp(name);
    const n = require('../core/keywords/imports').importFiles(name, files.map((f) => path.resolve(f)));
    console.log(`${name}: загружено запросов — ${n}. Они пойдут в следующий factory topics ${name}.`);
  },

  async topics([name]) {
    const app = lazy.app().loadApp(name);
    const { collect } = require('../core/keywords/collect');
    const wordstat = require('../core/wordstat');
    const gsc = require('../core/keywords/gsc');
    const imported = require('../core/keywords/imports').load(name);
    let clusters;
    try {
      clusters = await collect(app, app.seeds(), {
        imported,
        wordstat: (p) => wordstat.top(p),
        gsc: app.gscSite ? () => gsc.queries({ site: app.gscSite }) : null,
      });
    } catch (e) {
      if (e.reason !== 'login' && e.reason !== 'captcha') throw e;
      console.error(`Вордстат: ${e.message} — собираю без частоты`);
      const why = e.reason === 'captcha' ? 'Вордстат показал капчу — пройди её в Chrome завода' : 'Вордстат требует вход в Яндекс в Chrome завода';
      await require('../core/notify').tg(`✋ ${name}: ${why}. Темы собраны без частоты (подсказки, импорт, Search Console).`);
      clusters = await collect(app, app.seeds(), { imported, wordstat: null, gsc: app.gscSite ? () => gsc.queries({ site: app.gscSite }) : null });
    }
    const added = lazy.topics().addProposed(topicsFile(name), clusters.slice(0, 40), await app.existing());
    console.log(`Новых тем: ${added.length}\n`);
    console.log('| id | запрос | в месяц (Вордстат) | показы сайта | уже в выдаче | фраз |\n|---|---|---|---|---|---|');
    for (const t of added) console.log(`| ${t.id} | ${t.mainQuery} | ${t.wordstat ?? '—'} | ${t.impressions || '—'} | ${t.quickWin ? `${t.quickWinEngine || 'google'} ~${t.quickWinPosition ?? ''}` : '—'} | ${t.phrases.length} |`);
    console.log(`\nУтвердить: factory topic ${name} approve <id> ...`);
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
    const topic = id ? lazy.topics().load(file).topics.find((t) => t.id === id) : lazy.topics().nextApproved(file);
    if (!topic) {
      const msg = id ? `нет темы ${id}` : 'нет утверждённых тем';
      console.log(`${name}: ${msg}`);
      if (!id) await require('../core/notify').tg(`✋ ${name}: ${msg} — запусти /bb-topics и утверди несколько`);
      return id ? 1 : 0;
    }
    if (['published', 'drafted'].includes(topic.status)) {
      console.log(`${name}: тема ${topic.id} уже ${topic.status === 'published' ? 'опубликована' : 'в черновиках'}`);
      return 1;
    }
    const r = await require('../core/pipeline').runArticle(app, topic, { dry: rest.includes('--dry') });
    if (r.status === 'draft' || r.status === 'rejected') lazy.topics().afterRun(file, topic.id, r.status);
    console.log(`${name}: ${r.status}${r.draftId ? ` — черновик ${r.draftId}` : ''}${r.reason ? ` — ${r.reason}` : ''}${r.rounds != null ? `, кругов правки: ${r.rounds}` : ''}\n${r.dir || ''}`);
    if (r.report) console.log(`\n${require('../core/checks').formatReport(r.report)}`);
    return r.status === 'draft' || r.status === 'busy' || r.status === 'dry' ? 0 : 3;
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

  async approve([id]) {
    const app = findDraft(id);
    const url = await lazy.drafts().approve(app, id);
    console.log(`Опубликовано: ${url}`);
    await require('../core/notify').tg(`✅ ${app.name}: вышла статья ${url}`);
  },

  async reject([id, ...why]) {
    const app = findDraft(id);
    console.log(`Отклонено: ${await lazy.drafts().reject(app, id, why.join(' '))}`);
  },

  async check([target, name = 'bloggerbase']) {
    const dir = target.endsWith('.json') ? path.dirname(path.resolve(target)) : path.resolve(target);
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
    const ctx = {
      app, page, input, ledger, existing,
      brief: read('brief.json', {}),
      serp: read('serp.json', {}),
      sources: await verifyLedger(ledger),
      facts: app.factsFrom ? app.factsFrom(llms, input) : { numbers: [], forbidden: [] },
      existingUrls: new Set(existing.map((p) => `/blog/${p.slug}`)),
      allowedPaths: [/^\/(reklama-u-blogerov|tseny-na-reklamu-u-blogerov|skolko-stoit-bloger|blogers|offer|blog)(\/[a-z0-9-]*)?$/, /^\/blogger\//],
      flat: niche,
      limits: { ...app.limits, minWords: niche ? 450 : app.limits.minWords },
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
