'use strict';
// Движок проверок: каждая проверка — { id, group, run(article, ctx) → Finding[] }.

function runChecks(article, ctx, checks) {
  const blocks = [];
  const warns = [];
  let passed = 0;
  for (const c of checks) {
    let found;
    try {
      found = c.run(article, ctx) || [];
    } catch (e) {
      found = [{ id: c.id, severity: 'block', where: 'проверка', message: `проверка упала: ${e.message}` }];
    }
    found.forEach((f) => (f.severity === 'block' ? blocks : warns).push({ id: c.id, ...f }));
    if (!found.some((f) => f.severity === 'block')) passed += 1;
  }
  return { total: checks.length, passed, blocks, warns, ok: blocks.length === 0 };
}

function formatReport(r) {
  const line = (f) => `- [${f.id}] ${f.where ? `${f.where}: ` : ''}${f.message}`;
  const out = [`Проверки: ${r.passed}/${r.total} пройдено.`];
  if (r.blocks.length) out.push('', '## Исправить обязательно', ...r.blocks.map(line));
  if (r.warns.length) out.push('', '## Желательно', ...r.warns.map(line));
  return out.join('\n');
}

module.exports = { runChecks, formatReport };
