#!/bin/bash
# Ежедневный запуск завода (launchd: com.dmitry.content-factory): каждый день — выпуск очереди, индексация и раздача;
# статья — только у приложения, у которого сегодня день по расписанию (app.schedule, сейчас раз в неделю).
set -uo pipefail
if [ -f "$HOME/.zshrc" ]; then set +u; source "$HOME/.zshrc" >/dev/null 2>&1; set -u; fi
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
cd "$(dirname "$0")/.." || exit 1
DAY="$(TZ=Europe/Moscow date +%a | tr '[:upper:]' '[:lower:]')"
LOG_DIR="$HOME/.content-factory/logs"; mkdir -p "$LOG_DIR"
LOG="$LOG_DIR/$(TZ=Europe/Moscow date +%Y-%m-%d).log"
exec >>"$LOG" 2>&1
echo "=== $(date) daily ($DAY)"
# По понедельникам — аналитика вышедших статей и советы, что обновить.
if [ "$DAY" = mon ]; then
  for app in $(node -e 'console.log(require("./core/app").listApps().join(" "))'); do
    node -e 'process.exit(require("./core/app").loadApp(process.argv[1]).gscSite?0:1)' "$app" && node bin/factory.js performance "$app"
  done
fi
for app in $(node -e 'console.log(require("./core/app").listApps().join(" "))'); do
  echo "--- $app"
  # Каждый день: выпуск очереди, индексация, раздача. Статья — только в день по расписанию (app.schedule).
  node bin/factory.js release "$app"
  # Индексация вышедших статей (Google и Яндекс): отправлено ≠ в индексе; формат, чья первая страница 28 дней не в индексе, — на паузу.
  node bin/factory.js inspect "$app"
  # Раздача вышедших статей на внешние площадки: через неделю и после индекса оригинала, по темпу каждой площадки.
  node bin/factory.js distribute "$app"
  if node -e 'const a=require("./core/app").loadApp(process.argv[1]); process.exit((a.schedule||[]).includes(process.argv[2])?0:1)' "$app" "$DAY"; then
    # Карта болей читателя — раз в 90 дней (на язык дня); не построилась — статья пишется без неё.
    node bin/factory.js painmap "$app" --if-stale
    node bin/factory.js article "$app"
  fi
done
