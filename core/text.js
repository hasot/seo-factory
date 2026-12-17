'use strict';
// Разбор русского текста: предложения, слова, грубый стемминг и числа с единицами.

const ABBR = ['т. е.', 'т. д.', 'т. п.', 'т. к.', 'и т. д.', 'тыс.', 'млн.', 'млрд.', 'руб.', 'др.', 'пр.', 'г.', 'гг.', 'мин.', 'макс.', 'ч.', 'см.', 'напр.', 'ок.', 'стр.'];

function sentences(text) {
  let s = String(text);
  ABBR.forEach((a, i) => {
    s = s.split(a).join(a.replace(/\./g, `\u0000${i}\u0000`));
  });
  return s
    .split(/(?<=[.!?…])\s+(?=[«"(A-ZА-ЯЁ0-9—-])/u)
    .map((x) => x.replace(/\u0000\d+\u0000/g, '.').trim())
    .filter(Boolean);
}

function words(text) {
  return (String(text).toLowerCase().match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) || []);
}

const ENDINGS = ['ями', 'ами', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ией', 'иях', 'ьях', 'ов', 'ев', 'ей', 'ий', 'ый', 'ой', 'ая', 'яя', 'ое', 'ее', 'ые', 'ие', 'ую', 'юю', 'ам', 'ям', 'ах', 'ях', 'ом', 'ем', 'ть', 'ы', 'и', 'а', 'я', 'о', 'е', 'у', 'ю', 'ь', 'й'];

function stem(word) {
  const w = String(word).toLowerCase().replace(/ё/g, 'е');
  // Латиница (en/es/de/fr): грубо — снять множественное -s.
  if (!/[а-я]/.test(w)) return w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
  if (w.length <= 4) return w;
  for (const e of ENDINGS) {
    if (w.endsWith(e) && w.length - e.length >= 3) return w.slice(0, -e.length);
  }
  return w;
}

const WORD_NUM = {
  один: 1, одна: 1, одного: 1, два: 2, две: 2, двух: 2, три: 3, трёх: 3, трех: 3, четыре: 4, четырёх: 4, четырех: 4,
  пять: 5, пяти: 5, шесть: 6, шести: 6, семь: 7, семи: 7, восемь: 8, восьми: 8, девять: 9, девяти: 9,
  десять: 10, десяти: 10, двадцать: 20, тридцать: 30, сорок: 40, пятьдесят: 50, сто: 100,
};

// Единица по первому слову после числа (после множителя). Русский + en/es/de/fr.
const UNITS = [
  [/^(год|года|лет|годы|years?|yrs?|año|años|jahr|jahre|jahren|an|ans|année|années)$/, 'year'],
  [/^(день|дня|дней|сутки|суток|days?|día|días|tag|tage|tagen|jour|jours)$/, 'day'],
  [/^(месяц|месяца|месяцев|мес|months?|mes|meses|monat|monate|monaten|mois)$/, 'month'],
  [/^(час|часа|часов|ч|hours?|hrs?|h|hora|horas|stunde|stunden|std|heure|heures)$/, 'hour'],
  [/^(минут|минуты|минута|мин|minutes?|mins?|minuto|minutos|minute|minuten)$/, 'minute'],
  [/^(₽|руб|рубль|рубля|рублей|р)$/, 'rub'],
  [/^(%|процент|процента|процентов|percent|prozent)$/, 'percent'],
  [/^(€|eur|euro|euros)$/, 'eur'],
  [/^(\$|usd|dollars?|dólares?|dollar)$/, 'usd'],
  [/^(£|gbp|pounds?)$/, 'gbp'],
  [/^(км|km|kilometers?|kilometres?|kilómetros?|kilometer|kilomètres?)$/, 'km'],
  [/^(миль|мили|миля|miles?|millas?|meilen|meile)$/, 'mile'],
  [/^подписчик/, 'subscribers'],
  [/^просмотр/, 'views'],
];
const MULT = [
  [/^(тыс|тысяч|тысячи|тысяча|thousand|thousands)$/, 1000],
  [/^(млн|миллион|миллиона|миллионов|million|millions|millón|millones|mio|millionen)$/, 1e6],
  [/^(млрд|миллиард|миллиарда|миллиардов|billion|billions|mrd)$/, 1e9],
];
const CUR_BEFORE = { '€': 'eur', $: 'usd', '£': 'gbp', '₽': 'rub' };

const WORDS_RU = '(?<![а-яёa-z])(один|одна|одного|два|две|двух|три|тр[её]х|четыре|четыр[её]х|пять|пяти|шесть|шести|семь|семи|восемь|восьми|девять|девяти|десять|десяти|двадцать|тридцать|сорок|пятьдесят|сто)(?![а-яёa-z])';
// Разделители разрядов и дробей по языку: en 1,550.5 · de/es 1.550,5 · fr/ru 1 550,5.
const NUM_BY_LOCALE = {
  ru: `(\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+|\\d+)(?:[.,](\\d+))?|${WORDS_RU}`,
  en: '(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d+))?',
  de: '(\\d{1,3}(?:[. \\u00a0\\u202f]\\d{3})+|\\d+)(?:,(\\d+))?',
  es: '(\\d{1,3}(?:[. \\u00a0\\u202f]\\d{3})+|\\d+)(?:,(\\d+))?',
  fr: '(\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+|\\d+)(?:,(\\d+))?',
};

// Слова сразу после числа — до следующей цифры: «Шаг 2: 5000 ₽» не даёт двойке рубли.
function tokensAfter(text, from, n) {
  // Окно — до следующей цифры и до знаков, после которых начинается другая мысль (: = · — | ( ;).
  return (text.slice(from, from + 60).split(/\d|[:=·—|(;]/)[0].match(/₽|%|€|\$|£|[\p{L}]+/gu) || []).slice(0, n).map((t) => t.toLowerCase());
}

function contextAround(text, start, end) {
  const before = text.slice(0, start).split(/\s+/).slice(-6).join(' ');
  const after = text.slice(end).split(/\s+/).slice(0, 7).join(' ');
  return `${before} ${text.slice(start, end)} ${after}`.replace(/\s+/g, ' ').trim();
}

function extractNumbers(text, { locale = 'ru' } = {}) {
  const src = String(text);
  const out = [];
  let skipUntil = -1;
  const re = new RegExp(NUM_BY_LOCALE[locale] || NUM_BY_LOCALE.ru, 'giu');
  for (const m of src.matchAll(re)) {
    if (m.index < skipUntil) continue;
    let value;
    let end = m.index + m[0].length;
    if (m[3]) {
      value = WORD_NUM[m[3].toLowerCase().replace('ё', 'е')] ?? WORD_NUM[m[3].toLowerCase()];
      // «двадцать пять» — одно число.
      const tail = value >= 20 && value < 100 ? src.slice(end).match(/^\s+(один|одна|два|две|три|четыре|пять|шесть|семь|восемь|девять)(?![а-яё])/i) : null;
      if (tail) {
        value += WORD_NUM[tail[1].toLowerCase()];
        end += tail[0].length;
        skipUntil = end;
      }
    } else value = Number(m[1].replace(/[^\d]/g, '') + (m[2] ? `.${m[2]}` : ''));
    if (value === undefined || Number.isNaN(value)) continue;
    // «один/одного» словами — оборот речи («цена одного просмотра»), не факт.
    if (m[3] && value === 1) continue;
    const after = tokensAfter(src, end, 3);
    let unit = null;
    let i = 0;
    const mult = MULT.find(([r]) => r.test(after[0] || ''));
    if (mult) {
      value *= mult[1];
      i = 1;
    }
    const u = UNITS.find(([r]) => r.test(after[i] || ''));
    if (u) unit = u[1];
    // Валюта перед числом: €600, $1,550, £200.
    const before = src.slice(Math.max(0, m.index - 2), m.index).trim().slice(-1);
    if (!unit && CUR_BEFORE[before]) unit = CUR_BEFORE[before];
    if (!unit && mult) unit = 'count'; // «охват 850 тыс.» — тоже проверяемое число
    // Год (1900–2100) без единицы — это дата, а не количество.
    if (!unit && !m[3] && value >= 1900 && value <= 2100 && !m[2]) continue;
    if (!unit && /^(год|году|года)$/.test(after[0] || '') && value >= 1900) continue;
    if (unit === 'year' && value >= 1900 && value <= 2100) continue;
    out.push({ value, unit, raw: src.slice(m.index, end), context: contextAround(src, m.index, end), index: m.index });
  }
  return out;
}

module.exports = { sentences, words, stem, extractNumbers };
