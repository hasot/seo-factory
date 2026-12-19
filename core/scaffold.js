'use strict';
const fs = require('fs');
const path = require('path');
function create(name, site, root = path.join(__dirname, '..', 'apps')) {
  if (!/^[a-z][a-z0-9-]{1,48}$/.test(name || '')) throw new Error('Имя проекта: 2–49 латинских букв, цифр или дефисов');
  const url = new URL(site);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Нужен HTTP(S) адрес сайта без пароля');
  const dest = path.join(root, name);
  if (fs.existsSync(dest)) throw new Error('Проект уже существует');
  fs.cpSync(path.join(__dirname, '..', 'templates', 'project'), dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'project.json'), JSON.stringify({ name, site: url.origin, locale: 'ru', seeds: [], schedule: [], limits: { minWords: 600, maxWords: 2000, maxWordsFloor: 1200, seoTitleMin: 30, seoTitle: 60, descMin: 100, descMax: 160 } }, null, 2));
  return `Создан ${dest}. Заполните project.json и services.md, затем factory analyze ${name}. Публикация требует собственного publisher.js.`;
}
module.exports = { create };
