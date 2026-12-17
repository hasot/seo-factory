'use strict';
// Анализ конкурентов из топа: что они пишут на первых местах.
// Из HTML каждой статьи — основной текст (без меню, подвала, сайдбаров), заголовки H1–H3,
// объём, таблицы, FAQ, дата обновления. Итог — competitors.json и competitors.md для исследователя.
const { parseHTML } = require('linkedom');
const { words } = require('./text');

const NOISE = 'script, style, noscript, svg, nav, header, footer, aside, form, iframe, [role="navigation"], [role="banner"], [role="contentinfo"], .menu, .nav, .header, .footer, .sidebar, .breadcrumbs, .comments, .share, .related';

function host(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function mainNode(document) {
  const candidates = [...document.querySelectorAll('article, main, [itemprop="articleBody"], .article, .post, .content, .entry-content')];
  const best = candidates.sort((a, b) => words(b.textContent).length - words(a.textContent).length)[0];
  return best || document.body || document.documentElement;
}

function analyze(html, url) {
  const { document } = parseHTML(String(html));
  const title = String((document.querySelector('title') || {}).textContent || '').trim();
  const meta = (sel) => {
    const el = document.querySelector(sel);
    return el ? el.getAttribute('content') : null;
  };
  const updatedRaw = meta('meta[property="article:modified_time"]') || meta('meta[property="article:published_time"]') || meta('meta[itemprop="dateModified"]') || meta('meta[name="date"]');
  const root = mainNode(document);
  root.querySelectorAll(NOISE).forEach((n) => n.remove());
  const h1 = String((root.querySelector('h1') || document.querySelector('h1') || {}).textContent || '').trim();
  const headings = [...root.querySelectorAll('h2, h3')].map((h) => ({ level: Number(h.tagName[1]), text: String(h.textContent).replace(/\s+/g, ' ').trim() })).filter((h) => h.text);
  const text = String(root.textContent || '').replace(/\s+/g, ' ').trim();
  const faq = !!root.querySelector('details, [itemtype*="FAQPage"], .faq') || headings.some((h) => /вопрос|faq|ответ/i.test(h.text));
  return {
    url,
    site: host(url),
    title,
    h1,
    headings,
    words: words(text).length,
    tables: root.querySelectorAll('table').length,
    lists: root.querySelectorAll('ul, ol').length,
    images: root.querySelectorAll('img').length,
    faq,
    updated: updatedRaw ? String(updatedRaw).slice(0, 10) : null,
    text,
  };
}

function summary(pages) {
  const counts = pages.map((p) => p.words).filter((n) => n > 150).sort((a, b) => a - b);
  const medianWords = counts.length ? counts[Math.floor((counts.length - 1) / 2)] : 0;
  const lines = [
    `# Конкуренты в топе (${pages.length})`,
    '',
    `Медиана объёма статьи: ${medianWords} слов.`,
    '',
    '| # | Сайт | Заголовок | Слов | Таблиц | FAQ | Обновлено |',
    '|---|---|---|---|---|---|---|',
    ...pages.map((p, i) => `| ${i + 1} | ${p.site} | ${(p.h1 || p.title).replace(/\|/g, '/')} | ${p.words} | ${p.tables} | ${p.faq ? 'да' : '—'} | ${p.updated || '—'} |`),
    '',
    '## Что раскрыли (заголовки H2/H3)',
    ...pages.flatMap((p, i) => ['', `### ${i + 1}. ${p.site} — ${p.url}`, ...(p.headings.length ? p.headings.map((h) => `${h.level === 3 ? '  ' : ''}- ${h.text}`) : ['- (подзаголовков нет)'])]),
  ];
  return { medianWords, markdown: lines.join('\n') };
}

module.exports = { analyze, summary, host };
