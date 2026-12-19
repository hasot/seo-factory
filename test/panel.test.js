'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const panel = require('../core/panel');

const GOOD = { task: 2, gain: 2, sources: 1, product: 1 };
const rev = (agent, over = {}) => ({ agent, score: 9, verdict: 'pass', scores: {}, issues: [], summary: '', ...(agent === 'auditor' ? { rubric: GOOD } : {}), ...over });
const okReport = { total: 30, passed: 30, blocks: [], warns: [], ok: true };
const TH = { auditor: 8, reader: 8 };

test('gate passes when code is clean and the panel is happy', () => {
  const g = panel.gate([rev('auditor'), rev('reader'), rev('critic')], okReport, TH);
  assert.deepEqual(g, { pass: true, reasons: [] });
});

test('gate fails on code blocks', () => {
  const g = panel.gate([rev('auditor'), rev('reader'), rev('critic')], { ...okReport, ok: false, blocks: [{ id: 'facts-numbers' }] }, TH);
  assert.equal(g.pass, false);
  assert.match(g.reasons.join(' '), /проверки кода/);
});

test('gate fails on an unresolved block issue from any agent', () => {
  const g = panel.gate([rev('auditor'), rev('reader'), rev('domain', { issues: [{ id: 'domain-1', severity: 'block', status: 'insist', problem: 'неверный термин' }] })], okReport, TH);
  assert.equal(g.pass, false);
  assert.match(g.reasons.join(' '), /domain/);
});

test('gate ignores resolved block issues', () => {
  const g = panel.gate([rev('auditor'), rev('reader'), rev('domain', { issues: [{ id: 'domain-1', severity: 'block', status: 'resolved' }] })], okReport, TH);
  assert.equal(g.pass, true);
});

test('gate fails on low auditor or reader scores and on a critic block', () => {
  assert.equal(panel.gate([rev('auditor', { score: 7 }), rev('reader')], okReport, TH).pass, false);
  assert.equal(panel.gate([rev('auditor'), rev('reader', { score: 6 })], okReport, TH).pass, false);
  const g = panel.gate([rev('auditor'), rev('reader'), rev('critic', { verdict: 'block' })], okReport, TH);
  assert.equal(g.pass, false);
  assert.match(g.reasons.join(' '), /критик/);
});

test('gate treats a broken agent answer as not passed', () => {
  assert.equal(panel.gate([rev('auditor'), rev('reader'), rev('critic', { verdict: 'error' })], okReport, TH).pass, false);
});

test('merge glues duplicates and marks conflicts on the same place', () => {
  const m = panel.merge([
    rev('reader', { issues: [{ id: 'reader-1', where: 'вступление', problem: 'скучное начало', fix: 'начать с цифры', severity: 'warn', status: 'new' }] }),
    rev('critic', { issues: [{ id: 'critic-1', where: 'вступление', problem: 'скучное начало', fix: 'убрать воду', severity: 'block', status: 'new' }] }),
    rev('conversion', { issues: [{ id: 'conversion-1', where: 'Таблица цен', problem: 'нет CTA', fix: 'добавить ссылку на каталог', severity: 'warn', status: 'new' }] }),
    rev('domain', { issues: [{ id: 'domain-1', where: 'Таблица цен', problem: 'лишний продукт', fix: 'убрать ссылку на каталог', severity: 'warn', status: 'new' }] }),
  ]);
  const intro = m.issues.filter((i) => i.where === 'вступление');
  assert.equal(intro.length, 1, 'same problem in the same place glued');
  assert.deepEqual(intro[0].agents.sort(), ['critic', 'reader']);
  assert.equal(intro[0].severity, 'block');
  assert.equal(m.conflicts.length, 1);
  assert.equal(m.conflicts[0].where, 'Таблица цен');
});

test('formatPanel shows every agent with score, verdict and open issues plus editor answers', () => {
  const md = panel.formatPanel([rev('reader', { score: 6, verdict: 'revise', issues: [{ id: 'reader-1', where: 'вступление', problem: 'скучно', fix: 'цифра', severity: 'block', status: 'new' }] })], { 'reader-1': { action: 'declined', note: 'цифра уже во втором предложении' } });
  assert.match(md, /reader/);
  assert.match(md, /6\/10/);
  assert.match(md, /reader-1/);
  assert.match(md, /declined/);
});

test('gate: auditor rubric needs ≥ 6 of 8 and no zero axis', () => {
  const R = { agent: 'auditor', min: 6 };
  assert.equal(panel.gate([rev('auditor'), rev('reader')], okReport, { reader: 8 }, R).pass, true);
  const low = panel.gate([rev('auditor', { rubric: { task: 2, gain: 1, sources: 1, product: 1 } }), rev('reader')], okReport, { reader: 8 }, R);
  assert.equal(low.pass, false);
  assert.match(low.reasons.join(' '), /рубрика 5\/8/);
  const zero = panel.gate([rev('auditor', { rubric: { task: 2, gain: 0, sources: 2, product: 2 } }), rev('reader')], okReport, { reader: 8 }, R);
  assert.equal(zero.pass, false);
  assert.match(zero.reasons.join(' '), /ноль: gain/);
  const none = panel.gate([rev('auditor', { rubric: null }), rev('reader')], okReport, { reader: 8 }, R);
  assert.match(none.reasons.join(' '), /нет рубрики/);
  // Оценка аудитора 7/10 больше не закрывает ворота — решает рубрика.
  assert.equal(panel.gate([rev('auditor', { score: 7 }), rev('reader')], okReport, { reader: 8 }, R).pass, true);
});

 test('gate refuses missing required reader or auditor', () => {
  assert.equal(panel.gate([], okReport, { reader: 8 }, { agent: 'auditor', min: 6 }).pass, false);
  assert.equal(panel.gate([rev('reader', { score: null })], okReport, { reader: 8 }).pass, false);
});
