'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { audienceSeeds, writingDecision } = require('../core/topic-planning');

test('search starts with customer-linked phrases for the selected market', () => {
  const map = { customerStrategy: { segments: [{ id: 'buyer' }], searchSeeds: {
    ru: [{ segmentId: 'buyer', query: ' как оценить рекламу ' }, { segmentId: 'buyer', query: 'как оценить рекламу' }],
    en: [{ segmentId: 'buyer', query: 'how to price ads' }],
  } } };
  assert.deepEqual(audienceSeeds(map), ['как оценить рекламу']);
  assert.deepEqual(audienceSeeds(map, 'en'), ['how to price ads']);
  assert.throws(() => audienceSeeds(map, 'de'), /нет поисковых/);
  map.customerStrategy.searchSeeds.ru[0].segmentId = 'invented';
  assert.throws(() => audienceSeeds(map), /нет поисковых/);
  assert.throws(() => audienceSeeds(null), /нет поисковых/);
});

test('writing requires a useful difference supported by competitors actually read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-decision-'));
  assert.equal(writingDecision(dir).ok, false);
  const report = { ownPageConflict: null, decision: { action: 'write', reason: 'Есть незакрытая задача', customerValue: 'Понять бюджет', advantage: 'Разобрать расчёт на условном примере', evidenceUrls: ['https://example.com/article'] } };
  const save = () => fs.writeFileSync(path.join(dir, 'competition.json'), JSON.stringify(report));
  save();
  assert.equal(writingDecision(dir).ok, false);
  fs.writeFileSync(path.join(dir, 'competitors.json'), JSON.stringify({ pages: [{ url: 'https://example.com/article' }] }));
  assert.equal(writingDecision(dir).ok, true);
  report.ownPageConflict = '/existing'; save();
  assert.equal(writingDecision(dir).ok, false);
  report.ownPageConflict = null;
  for (const action of ['update', 'defer', 'reject']) {
    report.decision.action = action; save();
    assert.equal(writingDecision(dir).ok, false);
  }
  report.decision.action = 'write'; report.decision.advantage = ''; save();
  assert.equal(writingDecision(dir).ok, false);
});

test('disabling competitors clears old research on resume and marks the absence explicitly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-no-competitors-'));
  fs.mkdirSync(path.join(dir, 'top'));
  fs.writeFileSync(path.join(dir, 'top/1.txt'), 'stale');
  fs.writeFileSync(path.join(dir, 'competition.json'), '{}');
  const result = require('../core/topic-planning').skipCompetitors(dir, 'query');
  assert.ok(result.skipped);
  assert.equal(fs.existsSync(path.join(dir, 'competition.json')), false);
  assert.equal(fs.existsSync(path.join(dir, 'top')), false);
});
