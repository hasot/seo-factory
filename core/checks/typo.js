'use strict';
// Русская типографика (проверка 31 дизайна).

const typography = {
  id: 'typography',
  group: 'style',
  run(a) {
    const all = [a.title, a.seoTitle, a.description, a.fullText].join('\n');
    const n = (all.match(/"/g) || []).length;
    return n ? [{ severity: 'warn', where: 'текст', message: `${n} прямых кавычек " — заменить на «ёлочки»` }] : [];
  },
};

module.exports = { checks: [typography] };
