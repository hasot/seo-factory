'use strict';
// Панель ревью: сведение замечаний агентов, противоречия, ворота качества.
// «Годно» решает код: проверки без блоков, нет неснятого block, оценки ≥ порогов, рубрика аудитора ≥ 6/8 без нулей,
// критик не блокирует.

const norm = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const ADD = /добав|встав|расшир|дописа|усил|оставить/;
const DEL = /убра|удал|сократ|вырез|не нужн|лишн/;

function openIssues(reviews) {
  return reviews.flatMap((r) => r.issues.filter((i) => i.status !== 'resolved').map((i) => ({ ...i, agent: r.agent })));
}

function merge(reviews) {
  const issues = [];
  for (const i of openIssues(reviews)) {
    const same = issues.find((x) => norm(x.where) === norm(i.where) && norm(x.problem) === norm(i.problem));
    if (same) {
      same.agents.push(i.agent);
      same.ids.push(i.id);
      if (i.severity === 'block') same.severity = 'block';
      if (i.fix && !same.fixes.includes(i.fix)) same.fixes.push(i.fix);
    } else {
      issues.push({ where: i.where, problem: i.problem, fixes: i.fix ? [i.fix] : [], severity: i.severity, agents: [i.agent], ids: [i.id], status: i.status });
    }
  }
  // Противоречие: в одном месте один агент просит добавить, другой — убрать.
  const conflicts = [];
  const byWhere = new Map();
  for (const i of openIssues(reviews)) {
    const k = norm(i.where);
    if (!byWhere.has(k)) byWhere.set(k, []);
    byWhere.get(k).push(i);
  }
  for (const list of byWhere.values()) {
    const adds = list.filter((i) => ADD.test(norm(i.fix)) && !DEL.test(norm(i.fix)));
    const dels = list.filter((i) => DEL.test(norm(i.fix)));
    if (adds.length && dels.length && new Set([...adds, ...dels].map((i) => i.agent)).size > 1) {
      conflicts.push({ where: list[0].where, add: adds.map((i) => `${i.agent}: ${i.fix}`), remove: dels.map((i) => `${i.agent}: ${i.fix}`) });
    }
  }
  return { issues, conflicts };
}

function gate(reviews, report, thresholds = { reader: 8 }, rubric = null) {
  const reasons = [];
  if (!report.ok) reasons.push(`проверки кода: ${report.blocks.length} обязательных правок`);
  for (const r of reviews) {
    if (r.verdict === 'error') reasons.push(`${r.agent}: ответ агента не разобран`);
    const blocks = r.issues.filter((i) => i.severity === 'block' && i.status !== 'resolved');
    if (blocks.length) reasons.push(`${r.agent}: ${blocks.length} блокирующих замечаний (${blocks.map((i) => i.id).join(', ')})`);
  }
  const byAgent = (id) => reviews.find((r) => r.agent === id);
  for (const [id, min] of Object.entries(thresholds)) {
    const r = byAgent(id);
    if (!r || !Number.isFinite(r.score)) reasons.push(`${id}: нет оценки обязательного оценщика`);
    if (r && r.score != null && r.score < min) reasons.push(`${id}: оценка ${r.score}/10, нужно ≥ ${min}`);
  }
  // Рубрика полезности (seo-machine): сумма ≥ min и ни одной оси с нулём — нулевую ось не перекрыть высокими остальными.
  const ra = rubric && byAgent(rubric.agent);
  if (rubric && !ra) reasons.push(`${rubric.agent}: нет обязательной рубрики полезности`);
  if (ra && ra.verdict !== 'error') {
    if (!ra.rubric) reasons.push(`${rubric.agent}: нет рубрики полезности`);
    else {
      const sum = Object.values(ra.rubric).reduce((x, y) => x + y, 0);
      const zeros = Object.entries(ra.rubric).filter(([, v]) => v === 0).map(([k]) => k);
      if (sum < rubric.min || zeros.length) reasons.push(`${rubric.agent}: рубрика ${sum}/8${zeros.length ? `, ноль: ${zeros.join(', ')}` : ''} — нужно ≥ ${rubric.min} без нулей`);
    }
  }
  const critic = byAgent('critic');
  if (critic && critic.verdict === 'block') reasons.push(`критик блокирует: ${critic.summary || 'см. замечания'}`);
  return { pass: reasons.length === 0, reasons };
}

function formatPanel(reviews, responses = {}, conflicts = []) {
  const out = ['## Панель агентов', ''];
  out.push('| Агент | Оценка | Вердикт | Открытых замечаний |', '|---|---|---|---|');
  const rub = (r) => (r.rubric ? ` · рубрика ${Object.values(r.rubric).reduce((x, y) => x + y, 0)}/8 (${Object.entries(r.rubric).map(([k, v]) => `${k} ${v}`).join(', ')})` : '');
  for (const r of reviews) out.push(`| ${r.agent} | ${r.score == null ? '—' : `${r.score}/10`}${rub(r)} | ${r.verdict} | ${r.issues.filter((i) => i.status !== 'resolved').length} |`);
  for (const r of reviews) {
    const open = r.issues.filter((i) => i.status !== 'resolved');
    if (!open.length && !r.summary) continue;
    out.push('', `### ${r.agent}${r.summary ? ` — ${r.summary}` : ''}`);
    for (const i of open) {
      const resp = responses[i.id];
      out.push(`- [${i.id}] ${i.severity === 'block' ? '**обязательно** ' : ''}${i.where}: ${i.problem}${i.fix ? ` → ${i.fix}` : ''}${i.status === 'insist' ? ' (агент настаивает)' : ''}${resp ? `\n  - редактор: ${resp.action}${resp.note ? ` — ${resp.note}` : ''}` : ''}`);
    }
  }
  if (conflicts.length) {
    out.push('', '## Противоречия между агентами (решает редактор, объясняя выбор)');
    for (const c of conflicts) out.push(`- ${c.where}: добавить — ${c.add.join('; ')} / убрать — ${c.remove.join('; ')}`);
  }
  return out.join('\n');
}

module.exports = { merge, gate, formatPanel, openIssues };
