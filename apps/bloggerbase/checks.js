'use strict';
// Проверки, которые есть только у завода BloggerBase.

const tools = (page) => ((page && page.blocks) || []).filter((b) => b.t === 'tool');
const host = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

// Наш сервис не первый по умолчанию: первым — только если так решает объявленная методика.
const notFirst = {
  id: 'bb-not-first',
  group: 'app',
  run(a, ctx) {
    const ours = tools(ctx.page).find((t) => t.ours);
    if (!ours || ours.rank !== 1) return [];
    const head = [a.lead, ...a.sections.slice(0, 2).flatMap((s) => s.paragraphs.slice(0, 2))].join(' ').toLowerCase();
    return /методик|критери|порядок\s+—?\s*по|отсортирован|по\s+главному\s+критерию/.test(head)
      ? []
      : [{ severity: 'block', where: 'список', message: 'BloggerBase стоит первым без объявленной методики — объяснить критерий или поставить честно' }];
  },
};

const honestCons = {
  id: 'bb-honest-cons',
  group: 'app',
  run(a, ctx) {
    const ours = tools(ctx.page).find((t) => t.ours);
    return ours && !(ours.cons || []).length ? [{ severity: 'block', where: 'BloggerBase', message: 'у карточки BloggerBase нет минусов — добавить честные' }] : [];
  },
};

// Цена конкурента — только с его собственного сайта (запись в реестре с тем же доменом).
const priceSourced = {
  id: 'bb-competitor-price-sourced',
  group: 'app',
  run(a, ctx) {
    const hosts = new Set((ctx.ledger || []).map((e) => host(e.url)));
    return tools(ctx.page)
      .filter((t) => !t.ours && t.price && t.url && !hosts.has(host(t.url)))
      .map((t) => ({ severity: 'block', where: t.name, message: `цена ${t.name} без источника с ${host(t.url)} — подтвердить на их сайте или убрать` }));
  },
};

// Подборка: канал, который молчит ≥120 дней на свежем срезе, не рекомендуем.
const channelsAlive = {
  id: 'bb-channels-alive',
  group: 'app',
  run(a, ctx) {
    const cands = new Map(((ctx.input && ctx.input.candidates) || []).map((c) => [c.id, c]));
    const today = Date.parse(ctx.today || new Date().toISOString().slice(0, 10));
    return ((ctx.page && ctx.page.items) || [])
      .map((it) => cands.get(it.id))
      .filter((c) => c && c.activity && c.activity.silentDaysAtSync >= 120 && c.syncedAt && today - Date.parse(c.syncedAt) <= 45 * 864e5)
      .map((c) => ({ severity: 'block', where: c.name, message: `${c.name} молчит ${c.activity.silentDaysAtSync} дней — убрать из подборки` }));
  },
};

// Статья про цены обязана вести на бесплатную оценку цены блогера — и не в самом конце.
const PRICE = /цен|стоит|стоимост|прайс|бюджет|расцен|платят|cpm|сколько берут/i;
// Речь о цене рекламы где угодно в тексте — тоже повод вести на оценку.
const PRICE_TEXT = /(цен[аеуыой]*|стоимост[ьи]|прайс|расценк[аи])\s+(на\s+)?(рекламы|интеграци|размещени|поста)|реклам[аеуы]\s+(у\s+\S+\s+)?(стоит|обойд[её]тся)|сколько\s+(стоит|берут|платят)|бюджет\s+(на\s+)?реклам/i;
const TOOL = '/skolko-stoit-bloger';
const priceTool = {
  id: 'bb-price-tool-link',
  group: 'app',
  run(a, ctx) {
    const q = `${(ctx.brief && ctx.brief.mainQuery) || ''} ${a.title}`;
    const priceTopic = PRICE.test(q);
    if (!priceTopic && !PRICE_TEXT.test(a.fullText)) return [];
    const page = ctx.page || {};
    const lead = String(page.lead || '');
    // Текстовые блоки по порядку: абзацы, заметки, списки, элементы подборки.
    const texts = (page.blocks || []).filter((b) => ['p', 'note', 'ul', 'ol'].includes(b.t)).map((b) => (b.items ? b.items.join(' ') : b.text || b.html || ''));
    (page.items || []).forEach((i) => texts.push(i.text || ''));
    const has = (t) => String(t).includes(TOOL);
    if (has(lead)) return [];
    const at = texts.findIndex(has);
    if (priceTopic) {
      if (at >= 0 && at < 3) return [];
      return [{ severity: 'block', where: 'ссылки', message: at < 0
        ? `статья про цены без ссылки на бесплатную оценку цены блогера ${TOOL} — поставить во вступление или в первые 3 абзаца`
        : `ссылка на ${TOOL} только в ${at + 1}-м абзаце — поднять во вступление или в первые 3 абзаца` }];
    }
    const first = PRICE_TEXT.test(lead) ? -1 : texts.findIndex((t) => PRICE_TEXT.test(t));
    if (at >= 0 && at <= first + 1) return [];
    return [{ severity: 'block', where: 'ссылки', message: at < 0
      ? `в статье говорится о цене рекламы, но нет ссылки на ${TOOL} — поставить там, где впервые зашла речь о цене`
      : `ссылка на ${TOOL} далеко от первого упоминания цены — поставить в тот же абзац, где впервые говорится о цене` }];
  },
};

// Те же ограничения CMS проверяются до отправки и доступны редактору через factory check.
const cmsLengths = {
  id: 'bb-cms-lengths', group: 'app',
  run(a, ctx) {
    const out = [];
    for (const [i, block] of (ctx.page?.blocks || []).entries()) {
      if (typeof block.caption === 'string' && block.caption.length > 200) out.push({ severity: 'block', where: `blocks[${i}].caption`, message: `подпись длиннее 200 символов (${block.caption.length})` });
      if (block.t === 'tool' && String(block.text || '').length < 80) out.push({ severity: 'block', where: `blocks[${i}].text`, message: 'описание сервиса короче 80 символов' });
    }
    return out;
  },
};
module.exports = [notFirst, honestCons, priceSourced, channelsAlive, priceTool, cmsLengths];
