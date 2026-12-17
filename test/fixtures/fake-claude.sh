#!/bin/bash
# Подставной claude для тестов: печатает $FAKE_OUT, спит $FAKE_SLEEP секунд, пишет файл $FAKE_WRITE, в stderr — $FAKE_ERR.
[ -n "${FAKE_SLEEP:-}" ] && sleep "$FAKE_SLEEP"
[ -n "${FAKE_WRITE:-}" ] && echo '{}' > "$FAKE_WRITE"
printf '%b\n' "${FAKE_OUT:-}"
[ -n "${FAKE_ERR:-}" ] && printf '%b\n' "$FAKE_ERR" >&2
exit 0
