'use strict';
const { words, stem } = require('../text');

const STOP = new Set(['как', 'что', 'для', 'где', 'это', 'при', 'или', 'над', 'под', 'без', 'про', 'его', 'она', 'они', 'чем', 'так', 'все', 'всё', 'the', 'and', 'for', 'how', 'what']);

// Значимые основы: слова длиннее двух букв, не служебные.
function keyStems(text) {
  return words(text).filter((w) => w.length > 2 && !STOP.has(w)).map(stem);
}

function stemSet(text) {
  return new Set(words(text).map(stem));
}

// Доля значимых основ запроса, найденных в тексте.
function coverage(query, text) {
  const q = keyStems(query);
  if (!q.length) return 1;
  const s = text instanceof Set ? text : stemSet(text);
  return q.filter((x) => s.has(x)).length / q.length;
}

const hasQuery = (query, text) => coverage(query, text) === 1;

// Сколько раз запрос встречается последовательностью основ (между словами — до двух других слов).
function countQuery(query, text) {
  const q = keyStems(query);
  if (!q.length) return 0;
  const t = words(text).map(stem);
  let n = 0;
  for (let i = 0; i < t.length; i += 1) {
    if (t[i] !== q[0]) continue;
    let j = i;
    let ok = true;
    for (const part of q.slice(1)) {
      const k = t.slice(j + 1, j + 4).indexOf(part);
      if (k < 0) {
        ok = false;
        break;
      }
      j += k + 1;
    }
    if (ok) n += 1;
  }
  return n;
}

function firstWords(text, n) {
  return words(text).slice(0, n).join(' ');
}

module.exports = { keyStems, stemSet, coverage, hasQuery, countQuery, firstWords };
