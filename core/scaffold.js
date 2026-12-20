'use strict';
const fs = require('fs');
const path = require('path');
const runners = require('./runners');

// Какой CLI агентов взять: явный выбор, иначе первый установленный (claude → codex → gemini).
function pickRunner(wanted, available) {
  if (wanted) {
    if (!runners.RUNNERS[wanted]) throw new Error(`Неизвестный CLI агентов "${wanted}" (есть: ${Object.keys(runners.RUNNERS).join(', ')})`);
    return wanted;
  }
  // Ни одного не нашли — claude по умолчанию; init об этом предупредит.
  return available[0] || 'claude';
}

function create(name, site, root = path.join(__dirname, '..', 'apps'), { runner, detect = runners.detect } = {}) {
  if (!/^[a-z][a-z0-9-]{1,48}$/.test(name || '')) throw new Error('Имя проекта: 2–49 латинских букв, цифр или дефисов');
  const url = new URL(site);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Нужен HTTP(S) адрес сайта без пароля');
  const dest = path.join(root, name);
  if (fs.existsSync(dest)) throw new Error('Проект уже существует');
  const available = detect();
  const cli = pickRunner(runner, available);
  fs.cpSync(path.join(__dirname, '..', 'templates', 'project'), dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'project.json'), JSON.stringify({ name, site: url.origin, locale: 'ru', seeds: [], schedule: [], limits: { minWords: 600, maxWords: 2000, maxWordsFloor: 1200, seoTitleMin: 30, seoTitle: 60, descMin: 100, descMax: 160 }, runner: { cli, available, models: {} }, distribution: { enabled: false, waitDays: 7, approveFirst: 3, platforms: {} } }, null, 2));
  const others = available.filter((a) => a !== cli);
  return [
    `Создан ${dest}.`,
    available.includes(cli) ? '' : `Внимание: ${cli} не найден в PATH — установите его или смените runner.cli в project.json (поддерживаются: ${Object.keys(runners.RUNNERS).join(', ')}).`,
    `Агенты работают через ${cli}${others.length ? ` (установлены также: ${others.join(', ')} — сменить: runner.cli в project.json)` : ''}.`,
    cli === 'claude' ? '' : `Модели из агентов (sonnet, haiku) для ${cli} переводятся через runner.models в project.json, иначе берётся модель ${cli} по умолчанию.`,
    `Заполните project.json и services.md, затем factory analyze ${name}. Публикация требует собственного publisher.js.`,
  ].filter(Boolean).join('\n');
}
module.exports = { create, pickRunner };
