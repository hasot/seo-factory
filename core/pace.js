'use strict';
// Темп, чтобы сайт не попал под фильтры за поток страниц: одна статья в день — и пишем, и публикуем.
// Одобренные сверх лимита черновики ждут в очереди; ежедневный запуск выпускает по одному.
const fs = require('fs');
const path = require('path');
const state = require('./state');

const file = (app) => path.join(state.dir(app.name), 'pace.json');
const load = (app) => (fs.existsSync(file(app)) ? JSON.parse(fs.readFileSync(file(app), 'utf8')) : { published: [], queue: [], written: [] });
const save = (app, d) => fs.writeFileSync(file(app), JSON.stringify(d, null, 2));
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const perDay = (app) => app.perDay || 1;

function publishedOn(d, day) {
  return d.published.filter((p) => p.date === day).length;
}

async function approve(app, id, { publishNow, today = state.today(), force = false }) {
  const d = load(app);
  if (force || (publishedOn(d, today) < perDay(app) && !d.queue.length)) {
    const url = await publishNow(id);
    d.published.push({ id, date: today, url });
    save(app, d);
    return { status: 'published', url };
  }
  // Следующий свободный день после последнего в очереди (или после сегодня).
  const last = d.queue.length ? d.queue[d.queue.length - 1].date : today;
  const date = addDays(last, 1);
  d.queue.push({ id, date });
  save(app, d);
  return { status: 'queued', date };
}

async function releaseQueued(app, { publishNow, today = state.today() }) {
  const d = load(app);
  if (publishedOn(d, today) >= perDay(app)) return null;
  const next = d.queue.find((q) => q.date <= today) || null;
  if (!next) return null;
  const url = await publishNow(next.id);
  d.queue = d.queue.filter((q) => q !== next);
  // Остальные сдвигаются так, чтобы по-прежнему шли по одному в день.
  d.queue.forEach((q, i) => (q.date = addDays(today, i + 1)));
  d.published.push({ id: next.id, date: today, url });
  save(app, d);
  return { id: next.id, url };
}

function wroteToday(app, today = state.today()) {
  return load(app).written.some((w) => w.date === today);
}

function markWritten(app, today, topicId) {
  const d = load(app);
  d.written.push({ date: today, topic: topicId });
  save(app, d);
}

const queue = (app) => load(app).queue;

// Автопилот: до даты app.autopilot.until завод публикует прошедшую ворота статью сам (по одной в день).
function autopilot(app, today = state.today()) {
  return !!(app.autopilot && app.autopilot.until && today <= app.autopilot.until);
}

// Язык дня: языки по кругу с весами (en ×2, ru ×2, es/de/fr ×1 → неделя из 7 дней).
function localeFor(app, today = state.today()) {
  const ls = app.locales || ['ru'];
  if (ls.length === 1) return ls[0];
  const w = app.localeWeights || {};
  const cycle = [];
  const max = Math.max(...ls.map((l) => w[l] || 1));
  for (let round = 0; round < max; round += 1) for (const l of ls) if ((w[l] || 1) > round) cycle.push(l);
  const day = Math.floor(Date.parse(`${today}T12:00:00Z`) / 864e5);
  // Пишем не каждый день — шаг круга считаем по дням расписания, иначе раз в неделю выпадал бы всегда один язык.
  const sched = app.schedule || [];
  const name = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(`${today}T12:00:00Z`).getUTCDay()];
  const step = sched.length && sched.length < 7 ? Math.floor(day / 7) * sched.length + Math.max(0, sched.indexOf(name)) : day;
  return cycle[step % cycle.length];
}

module.exports = { approve, releaseQueued, wroteToday, markWritten, queue, autopilot, localeFor };
