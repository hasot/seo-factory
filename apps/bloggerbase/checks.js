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
    if (!PRICE.test(q) && !PRICE_TEXT.test(a.fullText)) return [];
    const blocks = (ctx.page && (ctx.page.blocks || (ctx.page.items || []).map((i) => ({ t: 'p', text: i.text })))) || [];
    const at = blocks.findIndex((b) => JSON.stringify(b).includes(TOOL));
    const inLead = String((ctx.page && ctx.page.lead) || '').includes(TOOL);
    if (at < 0 && !inLead) return [{ severity: 'block', where: 'ссылки', message: `статья про цены без ссылки на бесплатную оценку цены блогера ${TOOL} — поставить в первой половине, где читатель хочет узнать цену своего блогера` }];
    if (!inLead && at > blocks.length / 2) return [{ severity: 'warn', where: 'ссылки', message: `ссылка на ${TOOL} только во второй половине — поднять туда, где впервые говорится о цене` }];
    return [];
  },
};

module.exports = [notFirst, honestCons, priceSourced, channelsAlive, priceTool];
