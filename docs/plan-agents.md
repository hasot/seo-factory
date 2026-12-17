# Срез 2: отдел агентов — план

> Spec: `docs/design.md`, раздел «Отдел агентов». Исполнение — inline, TDD, коммит на задачу.

**Goal:** 30 ролей из списка Дмитрия: ИИ-агенты до письма цепочкой, панель ревью с кругами «замечание → ответ редактора → решение агента», код-проверки читаемости, ворота качества, неделя — производительность и жизненный цикл статей.

## Global Constraints
- Не больше ~15 сессий ИИ на статью, 3 круга ревью; панель параллельно, не больше 3 одновременно.
- Решение «годно» — код (`panel.gate`): проверки без блоков, нет неснятого `block`, аудитор ≥ 8, читатель ≥ 8, критик не блокирует.
- Агенты — файлы `apps/<app>/agents/<id>.md` с frontmatter: `id, title, stage (pre|write|panel|edit|weekly|topics), output, tools`.
- Панель пишет только `reviews/<id>.r<N>.json`; текст правит только редактор.

## Tasks
1. `core/agents.js`: `loadAgents(appDir) → Agent[]` (frontmatter), `runAgents(agents, ctx, {concurrency})` поверх `runRole`; `parseReview(json) → Review` с валидацией (score 1–10, verdict, issues[] {id, where, problem, fix, severity}). Тесты: frontmatter, параллельность ≤ concurrency, битый JSON отзыва → review с verdict 'error'.
2. `core/checks/readability.js` (код): средняя длина предложения ≤ 18 слов, абзац ≤ 90 слов, «стена текста» (3+ длинных абзаца подряд), подзаголовок каждые ≤ 300 слов, нет раздела без списка/таблицы/примера длиннее 400 слов, доля длинных слов. Тесты на каждую.
3. `core/panel.js`: `merge(reviews, report) → {issues, conflicts}`, `gate(reviews, report, thresholds) → {pass, reasons}`, `formatPanel(...)` — отчёт по агентам с ответами редактора. Тесты: склейка, противоречие, каждая ветка ворот.
4. `core/pipeline.js`: этапы из `app.pipeline = {pre:[...], writer, judge, visual, panel:[...], editor}`; круги панели с `responses.json` редактора и историей замечаний; варианты заголовка (`variants.json` → судья → применить). Тесты с фейковыми агентами: цепочка pre видит выводы предыдущих; панель блокирует → редактор → снято → черновик; критик настаивает 3 круга → отбраковка; варианты применяются.
5. Агенты BloggerBase: 16 файлов промптов в `apps/bloggerbase/agents/`.
6. Темы: `strategist` после `collect` ранжирует темы (приоритет, ценность, сложность) → `topics.json`; динамика спроса (Wordstat dynamics, 12 мес) в теме. Тесты на разбор ответа стратега и динамики.
7. Неделя: `factory performance <app>` (код: GSC по страницам статей завода → perf.json) и агент `lifecycle` → `lifecycle.md` + Telegram; в `bin/daily.sh` по понедельникам. Тесты на сбор метрик и выбор кандидатов.
8. Превью и отчёт: оценки панели, ответы редактора, выбранный вариант заголовка; команды `/bb-performance`; CLAUDE.md.
