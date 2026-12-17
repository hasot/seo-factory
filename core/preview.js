'use strict';
// Простое превью черновика: текст страницы слева, отчёт проверок справа → <dir>/preview.html.
const fs = require('fs');
const path = require('path');

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');

function block(b) {
  switch (b.t) {
    case 'h2': return `<h2>${md(b.text)}</h2>`;
    case 'h3': return `<h3>${md(b.text)}</h3>`;
    case 'p': return `<p>${md(b.text ?? b.html)}</p>`;
    case 'note': return `<aside>${md(b.text ?? b.html)}</aside>`;
    case 'ul': case 'ol': return `<${b.t}>${(b.items || []).map((i) => `<li>${md(i)}</li>`).join('')}</${b.t}>`;
    case 'img': return `<figure><img src="img/${esc(b.src)}" alt="${esc(b.alt)}"><figcaption>${md(b.caption)}</figcaption></figure>`;
    case 'table': return `<table><tr>${(b.head || []).map((h) => `<th>${md(h)}</th>`).join('')}</tr>${(b.rows || []).map((r) => `<tr>${r.map((c) => `<td>${md(c)}</td>`).join('')}</tr>`).join('')}</table>`;
    case 'tool': return `<section class="tool"><h3>${b.rank ? `${b.rank}. ` : ''}${md(b.name)}${b.ours ? ' (наш)' : ''}</h3><p>${md(b.text)}</p><p>➕ ${(b.pros || []).map(md).join('; ')}</p><p>➖ ${(b.cons || []).map(md).join('; ')}</p>${b.price ? `<p>💰 ${md(b.price)}</p>` : ''}</section>`;
    default: return '';
  }
}

// Абзацы страницы: вступление, p/note, пункты списков, тексты карточек и элементов подборки.
function paragraphsOf(page) {
  const out = [page.lead || ''];
  for (const b of page.blocks || []) {
    if (b.t === 'p' || b.t === 'note') out.push(b.text || b.html || '');
    if (b.t === 'ul' || b.t === 'ol') out.push(...(b.items || []));
    if (b.t === 'tool') out.push(b.text || '');
  }
  for (const it of page.items || []) out.push(it.text || '');
  return out.filter(Boolean);
}

// «Было / стало»: абзацы, которых нет в новой версии, в паре с новыми — по порядку.
function diffParagraphs(before, after) {
  const a = paragraphsOf(before);
  const b = paragraphsOf(after);
  const gone = a.filter((x) => !b.includes(x));
  const added = b.filter((x) => !a.includes(x));
  const n = Math.max(gone.length, added.length);
  return Array.from({ length: n }, (_, i) => ({ before: gone[i] || '', after: added[i] || '' }));
}

function render(dir) {
  const page = JSON.parse(fs.readFileSync(path.join(dir, 'page.json'), 'utf8'));
  const report = fs.existsSync(path.join(dir, 'report.md')) ? fs.readFileSync(path.join(dir, 'report.md'), 'utf8') : '';
  const blocks = page.blocks || [...(page.items || []).map((i) => ({ t: 'p', text: i.text })), ...(page.figures || []).map((f) => ({ t: 'img', ...f }))];
  const hist = path.join(dir, 'history');
  const first = fs.existsSync(hist) ? fs.readdirSync(hist).filter((f) => /^page\.r\d+\.before\.json$/.test(f)).sort()[0] : null;
  const diff = first ? diffParagraphs(JSON.parse(fs.readFileSync(path.join(hist, first), 'utf8')), page) : [];
  const diffHtml = diff.length ? `<section class="diff"><h2>Абзацы до и после редактуры (${diff.length})</h2>${diff.slice(0, 30).map((x) => `<div class="pair"><p class="before">${md(x.before) || '—'}</p><p class="after">${md(x.after) || '—'}</p></div>`).join('')}</section>` : '';
  const html = `<!doctype html><meta charset="utf-8"><title>${esc(page.title)}</title>
<style>body{font:17px/1.55 -apple-system,sans-serif;margin:0;display:flex;gap:32px;padding:32px;background:#fafafa;color:#111}
main{max-width:720px;background:#fff;padding:32px;border-radius:12px}aside.report{white-space:pre-wrap;font:13px/1.5 ui-monospace,monospace;max-width:460px;position:sticky;top:32px;align-self:flex-start}
img{max-width:100%;border-radius:8px}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:6px 10px}main aside{background:#f3f6ff;padding:12px;border-radius:8px}.meta{color:#666;font-size:14px}.diff{max-width:720px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:8px 0}.before{background:#fde8e8;padding:8px;border-radius:6px;text-decoration:line-through;text-decoration-color:#c0392b55}.after{background:#e7f7ea;padding:8px;border-radius:6px}</style>
<main><p class="meta">seoTitle: ${esc(page.seoTitle)}<br>description: ${esc(page.seoDescription)}</p>
${page.cover ? `<img src="img/${esc(page.cover)}" alt="${esc(page.coverAlt)}">` : ''}<h1>${md(page.title)}</h1><p><em>${md(page.lead)}</em></p>
${blocks.map(block).join('\n')}
${(page.faq || []).length ? `<h2>Вопросы</h2>${page.faq.map((f) => `<h3>${md(f.q)}</h3><p>${md(f.a)}</p>`).join('')}` : ''}
${(page.sources || []).length ? `<h2>Источники</h2><ul>${page.sources.map((s) => `<li><a href="${esc(s.url)}">${esc(s.title)}</a></li>`).join('')}</ul>` : ''}</main>
${diffHtml}<aside class="report">${esc(report)}</aside>`;
  const out = path.join(dir, 'preview.html');
  fs.writeFileSync(out, html);
  return out;
}

module.exports = { render, diffParagraphs, paragraphsOf };
