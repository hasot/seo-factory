'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { analyze, summary } = require('../core/competitors');

const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'competitor.html'), 'utf8');

test('analyze extracts the article structure without menus and footers', () => {
  const c = analyze(html, 'https://lemanapro.ru/x');
  assert.equal(c.site, 'lemanapro.ru');
  assert.equal(c.h1, 'Как выбрать столешницу для кухни');
  assert.deepEqual(c.headings.map((h) => `${h.level}:${h.text}`), ['2:Материалы', '3:Пластик', '2:Толщина', '2:Частые вопросы']);
  assert.equal(c.tables, 1);
  assert.equal(c.faq, true);
  assert.equal(c.updated, '2026-10-02');
  assert.ok(c.words > 40 && c.words < 90, `words ${c.words}`);
  assert.ok(!c.text.includes('Корзина') && !c.text.includes('вакансии'));
});

test('summary renders a markdown table and the median word count', () => {
  const a = analyze(html, 'https://lemanapro.ru/x');
  const b = { ...a, url: 'https://lorena-kuhni.ru/y', site: 'lorena-kuhni.ru', words: 1200, headings: [{ level: 2, text: 'Материалы и толщина' }] };
  const s = summary([a, b, { ...b, url: 'https://z.ru', site: 'z.ru', words: 800 }]);
  assert.equal(s.medianWords, 800);
  assert.match(s.markdown, /lorena-kuhni\.ru/);
  assert.match(s.markdown, /Материалы и толщина/);
});
