# Контент-завод, срез 1: core + BloggerBase — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Рабочий завод статей для blogger-base.ru: запросы (Wordstat в браузере + подсказки + GSC) → исследователь → автор → ~30 проверок кодом ↔ редактор (до 3 кругов) → черновик → Дмитрий утверждает → публикация; управление slash-командами Claude Code и ежедневный запуск launchd.

**Architecture:** Node-CLI `bin/factory.js` оркестрирует этапы; каждая роль — отдельный `claude -p` с промптом из `apps/<app>/prompts/`; решения «годно/нет» принимают проверки в `core/checks/`. Всё специфичное для BloggerBase — в `apps/bloggerbase/`. Slash-команды в `.claude/commands/` тонкие: зовут CLI.

**Tech Stack:** Node 22 (CommonJS, `node:test`), `playwright-core` (только `connectOverCDP`), Chrome с отдельным профилем, `claude` CLI, Telegram Bot API, существующий API BloggerBase (`/admin/blog/*`).

**Spec:** `docs/design.md`

## Global Constraints

- Платных сервисов нет: SERP/Wordstat — браузер; ИИ — `claude` по подписке; Higgsfield для картинок — как сейчас.
- Репо `~/content-factory`, состояние `~/.content-factory/` (launchd не пускают в `~/Documents`).
- Роли — отдельные `claude -p`; внутри роли без субагентов и фона (сессия `-p` кончается, когда главный поток «ждёт»).
- Капча/разлогин Яндекса — не обходить: исключение `NeedHuman`, код выхода 3, сообщение в Telegram.
- Режим по умолчанию — черновик. Публикация только по `factory approve`. В этом срезе черновик живёт в заводе (`~/.content-factory/drafts/bloggerbase/<id>/`) — сервер BloggerBase всегда ставит `status: 'published'` (`blog-publish.service.ts:193`), менять прод-API ради черновиков не будем в срезе 1.
- Кредиты BloggerBase читать из `~/.bloggerbase-autopublish/env` (`BB_API`, `BB_ADMIN_SECRET`), Telegram — из `~/.bloggerbase-autopublish/telegram.env` (`TG_TOKEN`, `TG_CHAT`), GSC-ключ — `~/.bloggerbase-autopublish/gsc-key.json`. Не копировать секреты в репо.
- Факты о BloggerBase — только `https://blogger-base.ru/llms.txt`. Нельзя писать размер базы; BloggerBase не отправляет письма блогерам сам.
- Цикл правок: максимум 3 круга; после — в `~/.content-factory/rejected/` с отчётом.
- Старый агент `com.dmitry.bloggerbase-autopublish` не трогать в этом срезе.
- Дмитрий: «шороховатости потом доделаем» — без полировки, но каждая проверка с тестом.

## Review Focus

1. Яндекс показал капчу или выкинул из аккаунта посреди сбора — ожидаешь остановку с `NeedHuman`, сообщение в Telegram, без частично записанного плана тем (тест в Task 8).
2. Роль завершилась без строки `RESULT:` или по таймауту — этап падает, черновик не создаётся, попытка записана в лог (тест в Task 10).
3. Редактор не сходится за 3 круга — статья уходит в rejected с последним отчётом, не в черновики (тест в Task 11).
4. Числа в разных записях: «3 года», «три года», «1 000 ₽», «1000 руб.», «12,5 %», «42 тыс.» — извлекаются и сравниваются как одно значение (тест в Task 2).
5. Источник факта не открылся при проверке цитаты — это `block` «источник недоступен — убрать факт», а не тихий пропуск (тест в Task 6).

---

### Task 1: Каркас репо, CLI и загрузка приложения

**Files:**
- Create: `package.json`, `.gitignore`, `bin/factory.js`, `core/state.js`, `core/app.js`, `apps/bloggerbase/app.js` (заглушка), `CLAUDE.md`
- Test: `test/app.test.js`

**Interfaces:**
- Produces: `state.dir(...parts) → string` (под `~/.content-factory`, создаёт папки; база переопределяется `CF_STATE`); `loadApp(name) → App`; `App = { name, site, locales:['ru'], limits:{seoTitle:60, descMin:100, descMax:160, minWords:900}, mode:'draft'|'publish', ... }` — остальные поля добавляют Task 12–13. CLI: `factory <command> [args]`, неизвестная команда → код 2 и usage.

- [ ] **Step 1:** тест `loadApp('bloggerbase')` возвращает `name==='bloggerbase'`, `site==='https://blogger-base.ru'`, `mode==='draft'`; `loadApp('nope')` бросает `Error(/unknown app/)`; `state.dir('x')` с `CF_STATE=<tmp>` возвращает `<tmp>/x` и папка существует.
- [ ] **Step 2:** `node --test test/` → FAIL.
- [ ] **Step 3:** реализовать; `package.json`: `"type":"commonjs"`, `"scripts":{"test":"node --test test/ apps/*/test/"}`, dependency `playwright-core`. `CLAUDE.md` — 15 строк: что это, команды, где состояние, правило «секреты не в репо».
- [ ] **Step 4:** `npm i && npm test` → PASS; `node bin/factory.js` → usage, код 2.
- [ ] **Step 5:** commit `feat: каркас завода`.

### Task 2: Текст и числа (`core/text.js`)

**Files:** Create `core/text.js`; Test `test/text.test.js`

**Interfaces:**
- Produces: `sentences(text) → string[]`, `words(text) → string[]`, `stem(word) → string` (грубая русская обрезка окончаний), `extractNumbers(text) → [{value:number, unit:string|null, raw:string, context:string, index:number}]`. `unit` нормализован: `year|day|month|hour|rub|percent|thousand|million|subscribers|views|null`. `context` — 6 слов до и после.

- [ ] **Step 1:** тесты: `extractNumbers('Гарантия 3 года')[0]` → `{value:3, unit:'year'}`; `'три года'` → `value 3, unit 'year'`; `'1 000 ₽'` и `'1000 руб.'` → `value 1000, unit 'rub'`; `'12,5 %'` → `12.5, 'percent'`; `'42 тыс. просмотров'` → `value 42000, unit 'views'`; `'за 3 дня'` → `'day'`; `sentences('Раз. Два! Три?')` длиной 3; сокращения «т. е.», «тыс.» не режут предложение.
- [ ] **Step 2:** FAIL. **Step 3:** реализовать (числительные словами — от «один» до «десять», «двадцать», «сто»). **Step 4:** PASS. **Step 5:** commit.

### Task 3: Модель статьи и движок проверок (`core/checks/index.js`)

**Files:** Create `core/article.js`, `core/checks/index.js`; Test `test/checks-engine.test.js`

**Interfaces:**
- Produces:
  - `Article = { title, seoTitle, description, h1, lead, sections:[{h2, paragraphs:string[]}], faq:[{q,a}], links:[{href, text}], images:[{src, alt}], tables:number, jsonLd:object[], cta:{text, href}|null, fullText }` — `article.fromBlocks({title, seoTitle, seoDescription, lead, blocks, faq})` строит её из формата блоков (`h2|p|note|ul|ol|img|table|tool`), ссылки — из разметки `[label](url)`.
  - `Check = { id:string, group:'topic'|'query'|'style'|'facts'|'seo'|'geo'|'links'|'app', run(article, ctx) → Finding[] }`, `Finding = { id, severity:'block'|'warn', where:string, message:string }`.
  - `runChecks(article, ctx, checks) → Report = { total, passed, blocks:Finding[], warns:Finding[], ok:boolean }` — `ok = blocks.length===0`; исключение внутри проверки → `block` с `id` проверки и текстом ошибки.
  - `formatReport(report) → string` — markdown для редактора и Telegram.
- [ ] Шаги 1–5 как выше: тесты на `fromBlocks` (h2 режет секции, ссылки извлекаются, `fullText` содержит lead и faq), на `runChecks` (упавшая проверка → block, `passed` = total − проверок с block).

### Task 4: Почерк нейросети (`core/checks/style.js`, `data/ru-stamps.json`)

**Files:** Create `core/checks/style.js`, `data/ru-stamps.json`; Test `test/style.test.js`

**Interfaces:** Produces checks `stamps`, `same-starts`, `rhythm`, `dashes`, `invisible-chars`, `boilerplate-ends` (проверки 8–13 дизайна). Порог в `ctx.thresholds` с дефолтами в файле.

- [ ] **Step 1:** тесты (значения из ролика): текст «Важно отметить, что акрил — идеальное решение для угловой кухни.» → `stamps` находит 2 (`важно отметить`, `идеальное решение`), severity `block` при ≥2 на 1000 слов, иначе warn; 8 предложений по 5 слов → `rhythm` block «8 предложений одной длины»; 3 абзаца подряд с одинаковым первым словом → `same-starts` warn; `'​'` → `invisible-chars` block; «В заключение…» в последнем абзаце → `boilerplate-ends` warn; живой текст с разной длиной предложений → 0 находок.
- [ ] **Step 2–5:** FAIL → реализовать (ритм: коэффициент вариации длины предложений < 0.25 на ≥6 предложениях или серия ≥4 одинаковой длины ±1) → PASS → commit. В `ru-stamps.json` ≥40 фраз (перевести/дополнить список из seomachine `.claude/skills/seo-audit/references/ai-writing-detection.md` + штампы из `PROMPT-*.md` BloggerBase).

### Task 5: SEO, GEO, ссылки, типографика (`core/checks/seo.js`, `geo.js`, `links.js`, `typo.js`)

**Files:** Create эти 4 файла; Test `test/seo-geo.test.js`

**Interfaces:**
- Consumes: `ctx.app.limits`, `ctx.brief.mainQuery`, `ctx.brief.gaps:string[]`, `ctx.brief.groups:[{h2, queries}]`, `ctx.serp.medianWords`, `ctx.serp.texts:string[]`, `ctx.existingUrls:Set<string>`.
- Produces checks: `main-query-placement` (4), `groups-covered` (5), `gaps-covered` (6), `no-stuffing` (7), `title-desc` (19), `headings` (20), `length-vs-top` (21: < `max(limits.minWords, 0.8×medianWords)` → block, > 2×медианы → warn), `uniqueness` (22: доля общих 5-словных шинглов с любым текстом топа > 0.15 → block), `images-alt` (23), `direct-answer` (25: первые 60 слов lead содержат стемы главного запроса), `faq` (26: 3–5), `comparison-table` (27: если `brief.compare` непустой — нужна таблица), `internal-links` (29: 3–5, все в `existingUrls` или разрешённых путях приложения), `cta` (30, проверка наличия; честность — в app-проверках), `typography` (31: прямые кавычки `"` в тексте → warn, «е» вместо «ё» не проверяем). Проверки 24 (слаг) и 28 (JSON-LD) для BloggerBase делает сервер при dry-run (слаг задан темой, разметку рендерит сайт) — в core их нет, для Bordy добавим в его срезе.
- [ ] Шаги 1–5: по одному позитивному и одному негативному тесту на каждую проверку; commit.

### Task 6: Факты и источники (`core/checks/facts.js`, `core/ledger.js`)

**Files:** Create оба; Test `test/facts.test.js`

**Interfaces:**
- Produces: `Ledger = [{claim:string, value:number|null, unit:string|null, url:string, quote:string, checked:'YYYY-MM-DD'}]` (пишет исследователь в `ledger.json`); `verifyLedger(ledger, fetchText) → Promise<Map<url, {ok:boolean, text?:string, error?:string}>>` — `fetchText(url) → Promise<string>` внедряется (в тестах фейк); checks `facts-numbers` (14–16), `facts-forbidden` (17), `links-alive` (18, использует результат `verifyLedger` из `ctx.sources`).
- Правило `facts-numbers`: каждое число из `extractNumbers(article.fullText)` с единицей должно найтись (value+unit) в `ctx.facts.numbers` **или** в `ledger`, чья `quote` присутствует в скачанном тексте источника и содержит это число; иначе block `«<raw>» без источника: <context>`. Числа без единицы и годы (1900–2100) пропускаются. Числа о каналах приложение отдаёт в `ctx.facts.numbers` (Task 12).
- [ ] **Step 1:** тесты: facts `{numbers:[{value:3,unit:'year',about:'гарантия'}]}`, текст «изготовим за 3 дня» → block (из ролика: «Число совпало. А срок?»); «гарантия 3 года» → ok; ledger с цитатой «комиссия 10%» и fetch, отдающий страницу с «комиссия 10%» → ok; тот же ledger, fetch бросает → block `источник недоступен — убрать факт`; `ctx.facts.forbidden:['отправляет письма автоматически']` и текст с этой фразой → block.
- [ ] **Step 2–5:** FAIL → реализовать → PASS → commit.

### Task 7: Тема, дубли, каннибализация (`core/checks/topic.js`)

**Files:** Create; Test `test/topic.test.js`

**Interfaces:**
- Consumes: `ctx.existing:[{slug, title, seoTitle, queries?:string[]}]`, `ctx.brief.mainQuery`, `ctx.brief.queries:string[]`, `ctx.slug`.
- Produces: checks `duplicate` (1: тот же slug или seoTitle или главный запрос, совпавший по стемам с title существующей страницы → block), `cannibal` (2: ≥40% стемов запросов кластера совпадают с `queries` одной существующей страницы → warn с её slug), `title-formula` (3: первые 3 слова title или последние 4 совпадают с ≥3 существующими title → warn).
- Также `pickDuplicate(existing, mainQuery) → slug|null` для отсева тем до запуска (Task 11).
- [ ] Шаги 1–5 с тестами на каждую ветку; commit.

### Task 8: Браузер, Wordstat и выдача (`core/browser.js`, `core/wordstat.js`, `core/serp.js`)

**Files:** Create три файла + `test/fixtures/wordstat-*.json|html`, `test/fixtures/serp-yandex.html`, `test/fixtures/serp-google.html`; Test `test/browser-parse.test.js`

**Interfaces:**
- Produces: `class NeedHuman extends Error { reason }`; `withBrowser(fn) → Promise` — запускает Chrome (`open -na "Google Chrome" --args --remote-debugging-port=9223 --user-data-dir=~/.content-factory/chrome-profile --no-first-run`) если порт молчит, `chromium.connectOverCDP('http://127.0.0.1:9223')`, своя вкладка, закрывает её в `finally`; `wordstat.top(phrase, {region}) → {phrase, total:number, top:[{phrase,count}], similar:[{phrase,count}], fetchedAt}` (кэш 30 дней в `state.dir('wordstat')`); `serp.top(query, engine:'yandex'|'google') → {query, engine, results:[{url,title}], questions:string[]}` (кэш 7 дней). Парсеры отделены от навигации: `parseWordstat(payload)`, `parseYandexSerp(html)`, `parseGoogleSerp(html)`, `detectBlock(html, url) → 'captcha'|'login'|null`.
- [ ] **Step 1 (разведка, вручную):** поднять Chrome профиля завода, Дмитрий входит в Яндекс (один раз; сообщить ему, это не автоматизируется). Открыть `https://wordstat.yandex.ru/?words=реклама у блогеров` и записать, какой XHR/JSON отдаёт данные (DevTools через CDP: `page.on('response')`). Сохранить реальный ответ и HTML выдачи Яндекса/Google как фикстуры (обезличить).
- [ ] **Step 2:** тесты на парсеры по фикстурам: `parseWordstat` → `total>0`, `top[0].phrase` содержит «реклама»; `parseYandexSerp` → 10 результатов с `url` на `https://`, без рекламы; `detectBlock` на фикстуре страницы капчи (`showcaptcha` в URL или форма SmartCaptcha) → `'captcha'`; на странице входа `passport.yandex.ru` → `'login'`. **Review Focus 1:** `wordstat.top` с фейковой страницей, которая возвращает капчу → бросает `NeedHuman('captcha')`, кэш не записан.
- [ ] **Step 3–4:** реализовать → PASS. Темп: пауза 4–9 с между фразами, не более 60 фраз за прогон.
- [ ] **Step 5:** `factory wordstat "реклама у блогеров"` печатает JSON (живой smoke) → commit.

### Task 9: Подсказки и Search Console (перенос из BloggerBase)

**Files:**
- Create: `core/keywords/suggest.js`, `core/keywords/gsc.js`, `core/keywords/cluster.js`, `core/keywords/collect.js`
- Source: `~/bloggerbase-autopublish/autopublish/keywords.js`, `keywords.test.js`, `gsc.js`
- Test: перенести `keywords.test.js` → `test/keywords.test.js`

**Interfaces:**
- Produces: `suggest.expand(seed, {engines:['yandex','google']}) → string[]`; `gsc.queries({site, days}) → [{query, page, clicks, impressions, position}]` (ключ из `GSC_KEY` или `~/.bloggerbase-autopublish/gsc-key.json`); `cluster(items:[{phrase,count?}], {serpOverlap?:Map}) → [{main, phrases:[{phrase,count}], total}]`; `collect(app, seeds) → Promise<Cluster[]>` — Wordstat (если `NeedHuman`, пробрасывает) + подсказки + GSC, сверка с `app.existing()`.
- [ ] Шаги: перенести функции BloggerBase-специфику (`pageAudience`, `FOREIGN`, `KEYWORD_MAP`) оставить в `apps/bloggerbase/keywords.js`, общее — в core; перенесённые тесты зелёные; тест `collect` с фейковыми источниками: фраза из GSC с позицией 8–20 получает пометку `quickWin:true`; commit.

### Task 10: Запуск ролей (`core/roles.js`)

**Files:** Create `core/roles.js`, `test/fixtures/fake-claude.sh`; Test `test/roles.test.js`

**Interfaces:**
- Produces: `runRole({role, promptPath, vars, workDir, allowedTools:string[], timeoutMin=40}) → Promise<{ok:boolean, reason:string|null, transcriptPath}>` — подставляет `{{KEY}}` из `vars`, запускает `${CLAUDE_BIN||'claude'} -p <prompt> --allowedTools <...> --output-format text` с `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, cwd = `workDir`, пишет транскрипт в `workDir/<role>.log`; `ok` только если последняя непустая строка `RESULT: OK`; `RESULT: FAIL <x>` → `reason=x`.
- [ ] **Step 1:** тесты с `CLAUDE_BIN=test/fixtures/fake-claude.sh` (печатает то, что в env `FAKE_OUT`): `RESULT: OK` → ok; `RESULT: FAIL нет фактов` → `reason 'нет фактов'`; пустой вывод → `ok:false, reason:'no RESULT line'`; спит дольше `timeoutMin` (в тесте 0.01) → процесс убит, `reason:'timeout'`; неподставленный `{{X}}` в промпте → бросает до запуска.
- [ ] **Step 2–5:** FAIL → реализовать → PASS → commit.

### Task 11: Конвейер статьи (`core/pipeline.js`) и Telegram (`core/notify.js`)

**Files:** Create оба; Test `test/pipeline.test.js`

**Interfaces:**
- Consumes: `runRole`, `runChecks`, `verifyLedger`, `serp.top`, `App` (Task 12 — в тесте фейк).
- App-контракт, который вызывает конвейер: `app.prepare(topic, workDir) → Promise<ctxPart>` (existing, facts, input), `app.prompts = {researcher, writer:(kind)→path, editor}`, `app.allowedTools(role) → string[]`, `app.toArticle(workDir) → Article`, `app.checks → Check[]`, `app.validate(workDir) → Promise<{ok, errors:string[]}>` (серверный dry-run), `app.saveDraft(workDir, report) → draftId`.
- Produces: `runArticle(app, topic, {dry=false}) → Promise<{status:'draft'|'rejected'|'needs-human', id, report, rounds}>`. Этапы: `prepare` → `serp.top` (yandex + google, тексты топ-5 через `fetchText`) → `research` (пишет `brief.json`, `ledger.json`) → `write` (пишет `page.json`) → цикл { `verifyLedger` → `runChecks` + `app.validate` → если ok: выход; иначе `report.md` и `edit` } не более 3 кругов редактора → `saveDraft` или `rejected/`. `notify.tg(text)` после каждого исхода; `NeedHuman` → `status:'needs-human'`, сообщение «нужен человек: <reason>». Лок-файл `state.dir('locks')/<app>.lock` — второй параллельный запуск выходит с кодом 0 и строкой «уже идёт».
- [ ] **Step 1:** тесты с фейковым app и фейковыми ролями: всё ок с первого раза → `draft, rounds 0`; проверки падают 4 раза → `rejected, rounds 3`, отчёт в `rejected/<id>/report.md` (**Review Focus 3**); исследователь вернул FAIL → `rejected`, автор не запускался; `NeedHuman` из serp → `needs-human`, черновика нет; второй запуск при живом локе → «уже идёт».
- [ ] **Step 2–5:** FAIL → реализовать → PASS → commit.

### Task 12: Завод BloggerBase (`apps/bloggerbase/`)

**Files:**
- Create: `apps/bloggerbase/app.js`, `api.js`, `checks.js`, `keywords.js`, `topics.json`, `prompts/researcher.md`, `prompts/writer-list.md`, `prompts/writer-niche.md`, `prompts/editor.md`, `seeds.json`
- Source: `~/bloggerbase-autopublish/autopublish/PROMPT-list.md`, `PROMPT-niche.md`, `topics.json`, `keyword-seeds.json`, `publish.js`
- Test: `apps/bloggerbase/test/app.test.js`

**Interfaces:**
- Consumes: App-контракт из Task 11.
- Produces: `api.get(path)`, `api.publish(workDir, {dryRun})` (форма `page` + `images` как в `publish.js`, `?dryRun=1`); `prepare` кладёт в workDir `llms.txt`, `existing.json` (`GET /admin/blog/existing`), для `niche` — `input.json` (`GET /admin/blog/niche-input?category=`), и собирает `ctx.facts = {numbers, forbidden}`: числа каналов из `input.json` (`followers`, `activity.medianViews`, `long90d`, …) как `{value, unit, about:<имя канала>}`, цены тарифов из `llms.txt`; `forbidden`: «отправляет письма», любые числа размера базы (регэксп «\d[\d\s]*\s*(блогер|канал)\w*\s+в\s+базе»).
- App-проверки (`checks.js`): `bb-not-first` (tool с `ours:true` с `rank 1` без фразы о методике в первых 3 абзацах → block), `bb-honest-cons` (у `ours` tool `cons` пуст → block), `bb-channels-alive` (канал из `input.json` с `silentDaysAtSync ≥ 120` и свежим `syncedAt` → block), `bb-competitor-price-sourced` (у `tool.price` нет записи в ledger с url домена этого сервиса → block).
- Промпты: исследователь — новый (из дизайна: выдача из `serp.json` в workDir, читает топ, пишет `brief.json` = `{mainQuery, intent, groups:[{h2, queries}], gaps:[{gap, seenAt:[url]}], faq:[q], compare:[string], mustFacts:[string]}` и `ledger.json`); автор — `PROMPT-list.md`/`PROMPT-niche.md` минус раздел «Finish» про `publish.js --dry-run` (проверяет конвейер), плюс «пиши только по brief.json, ledger.json, llms.txt, input.json»; редактор — новый: читает `page.json` и `report.md`, правит только указанные места, плюс вода/конкретика, пишет `page.json` и `RESULT:`.
- [ ] **Step 1:** тесты: `toArticle` на реальном `~/bloggerbase-autopublish/autopublish/work/2026-12-07-list/page.json` (скопировать в `test/fixtures/`) даёт ≥5 секций и ≥3 faq; каждая app-проверка — позитив и негатив на копиях этой фикстуры; `prepare` с фейковым `api.get` пишет три файла и `facts.numbers` содержит медиану просмотров канала из фикстуры `input.json`.
- [ ] **Step 2–4:** FAIL → реализовать → PASS. Прогнать все core-проверки на 5 последних опубликованных страницах (`GET /admin/blog` → slug → страницы в `work/`), записать в `docs/calibration.md`, сколько находок у каждой проверки; поправить пороги так, чтобы старые страницы давали осмысленные замечания (не 0 и не всё подряд).
- [ ] **Step 5:** commit.

### Task 13: Темы, черновики, утверждение (команды CLI)

**Files:** Modify `bin/factory.js`; Create `core/topics.js`, `core/drafts.js`, `core/preview.js`; Test `test/topics-drafts.test.js`

**Interfaces:**
- Produces CLI:
  - `factory topics <app>` — `collect(app, seeds)` → новые кластеры в `apps/<app>/topics.json` со `status:'proposed'` (дубли и уже существующие не добавляются), печать таблицы: главный запрос, частота, quickWin, тип страницы.
  - `factory topic <app> approve|reject <id>`; `factory article <app> [--topic <id>] [--dry]` → `runArticle` по первой `approved` теме; `factory drafts [app]`; `factory approve <draftId>` → `app.publish(workDir)` реально, тема → `published`, Telegram «вышло: <url>»; `factory reject <draftId> <почему>`; `factory status`; `factory check <page.json>` — только проверки, печать отчёта.
  - `preview.render(workDir) → path` — простой HTML (заголовки, текст, таблицы, картинки из `img/`, отчёт проверок справа) в `workDir/preview.html`; `factory drafts` открывает его `open`.
- `topics.json`: `{topics:[{id, kind:'list'|'niche', mainQuery, phrases:[{phrase,count}], status:'proposed'|'approved'|'published'|'rejected', addedAt}]}`; существующие темы из старого `topics.json` переносятся со `status:'approved'`.
- [ ] Шаги 1–5: тесты на переходы статусов (нельзя `approve` уже `published`; `article` без approved-тем → сообщение «нет утверждённых тем», код 0, Telegram «нужен человек: утвердите темы»), на `approve` черновика с фейковым `app.publish`; commit.

### Task 14: Slash-команды Claude Code и ежедневный запуск

**Files:** Create `.claude/commands/bb-topics.md`, `bb-article.md`, `review.md`, `approve.md`, `status.md`, `check.md`, `bin/daily.sh`, `launchd/com.dmitry.content-factory.plist`; Modify `CLAUDE.md`

**Interfaces:**
- Consumes: CLI из Task 13.
- Команды: каждая — короткая инструкция Claude: выполнить `node bin/factory.js …`, показать результат по-русски, в `/review` — открыть превью, пересказать отчёт проверок и спросить «публикуем?»; `/bb-topics` — показать предложенные темы и утвердить выбранные Дмитрием.
- `bin/daily.sh`: `source ~/.zshrc`, PATH с `/opt/homebrew/bin`, для каждого app с сегодняшним днём в `site.schedule` (BloggerBase: пн/ср/пт как сейчас) — `node bin/factory.js article <app>`; лог в `~/.content-factory/logs/<date>.log`.
- plist: 10:00 ежедневно (раньше старого агента в 11:00), `WorkingDirectory ~/content-factory`. **Не загружать** до Task 15.
- [ ] Шаги: `bash -n bin/daily.sh`; `plutil -lint launchd/*.plist` → OK; в Claude Code внутри репо `/status` выполняется и отвечает; commit.

### Task 15: Сквозной прогон на живом сайте

- [ ] **Step 1:** Chrome профиля завода, вход в Яндекс подтверждён (`factory wordstat "реклама у блогеров"` отдаёт числа).
- [ ] **Step 2:** `factory topics bloggerbase` → ≥10 предложенных тем; показать Дмитрию, утвердить 3–5 (его решение).
- [ ] **Step 3:** `factory article bloggerbase --topic <утверждённая list-тема>` → статус `draft` или `rejected` с понятным отчётом. Если `rejected` — разобрать отчёт, поправить промпт или порог, повторить (до 3 раз).
- [ ] **Step 4:** то же для `niche`-темы.
- [ ] **Step 5:** показать Дмитрию превью и отчёт («сколько проверок, что исправил редактор»), финальный скриншот превью; после его «да» — `launchctl load ~/Library/LaunchAgents/com.dmitry.content-factory.plist` (скопировать plist) и commit `chore: включить ежедневный запуск`.

---

## Не в этом срезе

- Bordy (`apps/bordy/`) — следующий план: многоязычие, `llms.txt` Bordy, публикация коммитом + деплой.
- Черновик прямо на сайте BloggerBase (нужен параметр `status` в `POST /admin/blog/publish`).
- Яндекс.Вебмастер (рекомендованные запросы) — после первого прогона, если GSC+Wordstat мало.
- Выключение старого `com.dmitry.bloggerbase-autopublish` — после 2 недель черновиков.
