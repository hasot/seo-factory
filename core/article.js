'use strict';
// Единая модель статьи для проверок. Приложение приводит свой формат страницы к ней.

const LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g;

function plain(s) {
  return String(s ?? '').replace(LINK_RE, '$1').replace(/\*\*/g, '').replace(/<[^>]+>/g, '');
}

const A_RE = /<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

function linksIn(s) {
  const src = String(s ?? '');
  return [
    ...[...src.matchAll(LINK_RE)].map((m) => ({ text: m[1], href: m[2] })),
    ...[...src.matchAll(A_RE)].map((m) => ({ text: m[2].replace(/<[^>]+>/g, ''), href: m[1] })),
  ];
}

// Блоки: h2, h3, p (text|html), note, ul/ol (items), img, table (head, rows), tool, cta.
function fromBlocks(page) {
  const sections = [{ h2: '', paragraphs: [] }];
  const links = [];
  const images = [];
  let tables = 0;
  let cta = null;
  const push = (s) => {
    links.push(...linksIn(s));
    sections[sections.length - 1].paragraphs.push(plain(s));
  };
  for (const b of page.blocks || []) {
    switch (b.t) {
      case 'h2':
        sections.push({ h2: plain(b.text ?? b.html), paragraphs: [] });
        break;
      case 'h3':
      case 'p':
      case 'note':
        push(b.text ?? b.html);
        break;
      case 'ul':
      case 'ol':
        (b.items || []).forEach(push);
        break;
      case 'img':
        images.push({ src: b.src, alt: b.alt || '' });
        break;
      case 'table':
        tables += 1;
        (b.rows || []).forEach((r) => push(r.join(' · ')));
        break;
      case 'tool':
        if (b.url) links.push({ text: b.name, href: b.url });
        push([b.name, b.text, ...(b.pros || []), ...(b.cons || []), b.price].filter(Boolean).join('. '));
        break;
      case 'cta':
        cta = { text: plain(b.title ?? b.text), href: b.href ?? b.url ?? null };
        break;
      default:
        break;
    }
  }
  const faq = (page.faq || []).map((f) => ({ q: plain(f.q), a: plain(f.a) }));
  faq.forEach((f) => links.push(...linksIn(f.a)));
  links.push(...linksIn(page.lead));
  const lead = plain(page.lead);
  const fullText = [lead, ...sections.flatMap((s) => [s.h2, ...s.paragraphs]), ...faq.flatMap((f) => [f.q, f.a])]
    .filter(Boolean)
    .join('\n\n');
  return {
    title: page.title || '',
    seoTitle: page.seoTitle || page.title || '',
    description: page.seoDescription || page.description || '',
    h1: page.h1 || page.title || '',
    lead,
    sections,
    faq,
    links,
    images,
    tables,
    jsonLd: page.jsonLd || [],
    blocks: page.blocks || [],
    cta,
    fullText,
  };
}

module.exports = { fromBlocks, plain, linksIn };
