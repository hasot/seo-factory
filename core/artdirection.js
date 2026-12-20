'use strict';
// Арт-директор обложек и главных картинок: каждой статье — своё сочетание стиля, палитры, ракурса и героя,
// которого не было в последних статьях сайта. Иначе автор каждый раз пишет один и тот же промпт
// («документальное фото, 35mm») и все обложки выходят одной картинкой с одной героиней.
// Код выбирает направление, автор придумывает конкретную сцену по теме; проверка cover-variety
// сравнивает отпечаток готовой обложки с прошлыми и не пускает похожую.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const state = require('./state');

// Стили: у каждого — с людьми он или без (чтобы не плодить одну и ту же героиню).
const STYLES = [
  { id: 'documentary', people: true, prompt: 'candid documentary photograph, authentic 35mm look, natural light, real-life imperfection' },
  { id: 'flatlay', people: false, prompt: 'overhead flat-lay still life of the objects of the task on a textured surface, editorial product photography, soft directional daylight, no people' },
  { id: 'hands', people: false, prompt: 'close-up photograph of hands doing the task, shallow depth of field, faces out of frame' },
  { id: 'place', people: false, prompt: 'wide environmental photograph of the place where it happens, people absent or tiny in the frame, cinematic natural light' },
  { id: 'illustration', people: true, prompt: 'flat editorial vector illustration, bold simple shapes, limited palette, subtle paper grain' },
  { id: 'isometric', people: false, prompt: 'isometric 3D miniature scene, soft clay-like materials, studio lighting, tilt-shift feel' },
  { id: 'collage', people: true, prompt: 'handmade paper cut-out collage, layered coloured paper, visible paper texture and shadows' },
  { id: 'portrait', people: true, prompt: 'environmental portrait photograph, subject looking away from camera, strong side light, medium format look' },
];

const PALETTES = [
  'warm terracotta, cream and olive', 'cool teal, sand and white', 'deep navy with orange accents', 'soft pastel pink and grey',
  'high-contrast black, white and lemon yellow', 'muted lilac and mustard', 'forest green and warm wood', 'sunset coral and violet',
  'monochrome blue tones', 'earthy brown and sky blue',
];

const COMPOSITIONS = [
  'wide shot with lots of negative space on one side', 'top-down view', 'low angle looking up', 'tight close-up on the key detail',
  'over-the-shoulder view', 'symmetrical frontal composition', 'diagonal composition with strong leading lines', 'subject small in a large frame',
];

// Герои — разные по возрасту, полу и внешности; без знаменитостей и без описания «по умолчанию».
const PEOPLE = [
  'a man in his 40s with a short beard', 'a young woman with short blond hair', 'a woman in her 50s with glasses and grey streaks in her hair',
  'a young man with curly red hair', 'an older man with white hair and a cardigan', 'a woman in her 30s with braids and freckles',
  'two colleagues of different ages talking', 'a stocky man in his 30s in a work apron', 'a tall young woman in a denim jacket',
  'a middle-aged woman with a bob haircut and a bright scarf',
];

const historyFile = (appName) => path.join(state.dir(appName), 'art-history.json');
function history(appName) {
  try {
    return JSON.parse(fs.readFileSync(historyFile(appName), 'utf8'));
  } catch {
    return [];
  }
}

// Чем позже значение встречалось в истории, тем дороже его брать снова; неиспользованное — бесплатно.
function leastRecent(options, used, seed) {
  const age = (v) => {
    const i = used.lastIndexOf(v);
    return i < 0 ? Infinity : used.length - i;
  };
  return [...options].map((o, i) => ({ o, a: age(typeof o === 'string' ? o : o.id), t: (seed + i * 7) % options.length }))
    .sort((x, y) => (y.a - x.a) || (x.t - y.t))[0].o;
}

const seedOf = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

// Направление для обложки и двух картинок в тексте. Записывается в историю сразу: черновики тоже считаются.
function pick(app, topic, { record = true, today = state.today() } = {}) {
  const hist = history(app.name).filter((h) => h.topic !== topic.id);
  const recent = hist.slice(-12);
  const seed = seedOf(topic.id);
  const cfg = app.artDirection || {};
  const styles = cfg.styles || STYLES;
  const usedStyles = recent.flatMap((h) => [h.cover.style, ...(h.body || []).map((b) => b.style)]);
  const coverStyle = leastRecent(styles, recent.map((h) => h.cover.style), seed);
  const cover = {
    style: coverStyle.id,
    stylePrompt: coverStyle.prompt,
    palette: leastRecent(cfg.palettes || PALETTES, recent.map((h) => h.cover.palette), seed),
    composition: leastRecent(COMPOSITIONS, recent.map((h) => h.cover.composition), seed + 1),
    person: coverStyle.people ? leastRecent(cfg.people || PEOPLE, recent.map((h) => h.cover.person).filter(Boolean), seed + 2) : null,
  };
  const body = [];
  const taken = [cover.style];
  for (let i = 0; i < 2; i += 1) {
    const s = leastRecent(styles.filter((x) => !taken.includes(x.id)), usedStyles, seed + 3 + i);
    taken.push(s.id);
    body.push({ style: s.id, stylePrompt: s.prompt, palette: leastRecent((cfg.palettes || PALETTES).filter((p) => p !== cover.palette), [...recent.map((h) => h.cover.palette), ...body.map((b) => b.palette)], seed + 5 + i) });
  }
  const brief = { topic: topic.id, date: today, cover, body, settings: cfg.settings || [], market: cfg.market || null };
  if (record) {
    const all = [...hist, brief].slice(-60);
    fs.writeFileSync(historyFile(app.name), JSON.stringify(all, null, 2));
  }
  return brief;
}

// Текст для промпта автора ({{ART_BRIEF}}).
function format(brief) {
  const c = brief.cover;
  const lines = [
    '**Обложка (обязательно так, код сравнит её с прошлыми обложками сайта и не пустит похожую):**',
    `- стиль: ${c.stylePrompt}`,
    `- палитра: ${c.palette}`,
    `- композиция: ${c.composition}`,
    c.person ? `- герой: ${c.person} (не меняй на «молодую женщину с тёмными волосами» — таких обложек уже много)` : '- без людей в кадре (только предметы, руки или место)',
    '- сцена: придумай сам по теме статьи — конкретный предмет, место или действие, которое узнает наш читатель. Не «человек за ноутбуком».',
    '',
    '**Картинки в тексте — каждая в своём стиле, не как обложка:**',
    ...brief.body.map((b, i) => `${i + 1}. стиль: ${b.stylePrompt}; палитра: ${b.palette}`),
  ];
  if (brief.settings.length) lines.push('', `Подходящие места и ситуации наших клиентов (выбери по теме или придумай своё): ${brief.settings.join('; ')}.`);
  lines.push('', `Детали рынка: ${brief.market || 'деньги, документы, вывески и транспорт — той страны, для которой статья; чужую валюту (например доллары в статье для России) не показывать, лучше купюры не в фокусе'}. Посмотри на каждую картинку перед использованием: чужая валюта, кривые руки, текст или логотип — перегенерировать.`);
  lines.push('', 'В промпте сначала сцена, потом стиль, палитра и композиция — дословно как выше.');
  return lines.join('\n');
}

// Отпечаток картинки (dHash 8×8): sips уменьшает до 9×8 BMP, сравниваем соседние пиксели по яркости.
function dhash(file) {
  const tmp = path.join(os.tmpdir(), `cf-dhash-${process.pid}-${Math.random().toString(36).slice(2)}.bmp`);
  try {
    execFileSync('sips', ['-s', 'format', 'bmp', '-z', '8', '9', file, '--out', tmp], { stdio: 'ignore' });
    const b = fs.readFileSync(tmp);
    const off = b.readUInt32LE(10);
    const w = b.readInt32LE(18);
    const h = Math.abs(b.readInt32LE(22));
    const bpp = b.readUInt16LE(28) / 8;
    const row = Math.ceil((w * bpp) / 4) * 4;
    const topDown = b.readInt32LE(22) < 0;
    let bits = '';
    for (let y = 0; y < h; y += 1) {
      const r = topDown ? y : h - 1 - y;
      const lum = (x) => {
        const p = off + r * row + x * bpp;
        return 0.114 * b[p] + 0.587 * b[p + 1] + 0.299 * b[p + 2];
      };
      for (let x = 0; x < w - 1; x += 1) bits += lum(x) > lum(x + 1) ? '1' : '0';
    }
    return bits;
  } catch {
    return null;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

const distance = (a, b) => (a && b && a.length === b.length ? [...a].reduce((n, c, i) => n + (c !== b[i] ? 1 : 0), 0) : Infinity);

// Отпечатки прошлых обложек сайта: история арт-директора + обложки, которые приложение знает само (app.pastCovers).
function pastCoverHashes(app, exceptTopic) {
  const out = history(app.name).filter((h) => h.topic !== exceptTopic && h.coverHash).map((h) => ({ id: h.topic, hash: h.coverHash }));
  const f = path.join(state.dir(app.name), 'cover-hashes.json');
  if (fs.existsSync(f)) {
    try {
      out.push(...JSON.parse(fs.readFileSync(f, 'utf8')));
    } catch {
      /* битый кэш — без него */
    }
  }
  return out;
}

// Готовая обложка статьи → отпечаток в историю (после того как она прошла проверку).
function recordCover(app, topicId, coverFile) {
  const hash = dhash(coverFile);
  if (!hash) return null;
  const all = history(app.name);
  const h = all.find((x) => x.topic === topicId);
  if (h) h.coverHash = hash;
  fs.writeFileSync(historyFile(app.name), JSON.stringify(all, null, 2));
  return hash;
}

// Порог: из 64 бит отличаются ≤ 10 — картинки почти одинаковые по композиции и светотени.
const SIMILAR = 10;

const coverVariety = {
  id: 'cover-variety',
  group: 'seo',
  run(a, ctx) {
    if (!ctx.workDir || !ctx.app) return [];
    const cover = ['cover.webp', 'cover.png', 'cover.jpg'].map((n) => path.join(ctx.workDir, 'img', n)).find((f) => fs.existsSync(f));
    if (!cover) return [];
    const mine = dhash(cover);
    if (!mine) return [];
    const out = [];
    const close = pastCoverHashes(ctx.app, ctx.topic && ctx.topic.id).map((p) => ({ ...p, d: distance(mine, p.hash) })).filter((p) => p.d <= SIMILAR).sort((x, y) => x.d - y.d);
    if (close.length) out.push({ severity: 'block', where: 'обложка', message: `обложка почти такая же, как у «${close[0].id}» (отличие ${close[0].d} из 64) — перегенерировать в стиле из задания арт-директора` });
    // Картинки внутри статьи тоже не должны повторять друг друга.
    const imgs = fs.readdirSync(path.join(ctx.workDir, 'img')).filter((n) => /\.(webp|png|jpe?g)$/i.test(n) && !/^chart-/.test(n));
    const hashes = imgs.map((n) => ({ n, h: dhash(path.join(ctx.workDir, 'img', n)) })).filter((x) => x.h);
    for (let i = 0; i < hashes.length; i += 1) {
      for (let j = i + 1; j < hashes.length; j += 1) {
        if (distance(hashes[i].h, hashes[j].h) <= SIMILAR) out.push({ severity: 'warn', where: 'картинки', message: `${hashes[i].n} и ${hashes[j].n} почти одинаковые — заменить одну другим стилем` });
      }
    }
    return out;
  },
};

module.exports = { pick, format, dhash, distance, recordCover, pastCoverHashes, history, coverVariety, STYLES, PALETTES, PEOPLE, COMPOSITIONS, SIMILAR };
