# Контент-завод

Завод SEO/GEO-статей под каждое приложение Дмитрия. Дизайн — `docs/design.md`, план среза — `docs/plan-bloggerbase.md`.

- `core/` — механика: браузер (Wordstat, выдача), запросы, роли (`claude -p`), проверки, конвейер, Telegram.
- `apps/<app>/` — завод приложения: свои типы статей, промпты, проверки, публикация.
- CLI: `node bin/factory.js <command>`; slash-команды в `.claude/commands/` только зовут CLI.
- Состояние (кэши, черновики, логи, профиль Chrome) — `~/.content-factory/`, не в репо.
- Секреты не в репо: BloggerBase — `~/.bloggerbase-autopublish/env`, Telegram — `~/.bloggerbase-autopublish/telegram.env`.
- Тесты: `npm test` (node:test).
- Капчу и вход в Яндекс не обходить: завод останавливается (`NeedHuman`) и пишет Дмитрию.
- Публикация — только командой `approve` после того, как Дмитрий посмотрел черновик.
