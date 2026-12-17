'use strict';
// Внутренняя перелинковка (проверка 29 дизайна).

const internal = {
  id: 'internal-links',
  group: 'links',
  run(a, ctx) {
    const known = ctx.existingUrls || new Set();
    const allowed = ctx.allowedPaths || [];
    const own = a.links.map((l) => l.href).filter((h) => h.startsWith('/') && h !== '/');
    const out = own
      .filter((h) => !known.has(h.replace(/\/$/, '')) && !known.has(h) && !allowed.some((re) => re.test(h)))
      .map((h) => ({ severity: 'block', where: 'ссылки', message: `ссылка на несуществующую страницу ${h}` }));
    const uniq = new Set(own).size;
    if (uniq < 3 || uniq > 5) out.push({ severity: 'warn', where: 'ссылки', message: `${uniq} внутренних ссылок, нужно 3–5` });
    return out;
  },
};

module.exports = { checks: [internal] };
