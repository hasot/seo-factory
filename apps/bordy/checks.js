'use strict';
// Проверки, которые есть только у завода Bordy.

const loc = (page) => (page && page.locales && Object.values(page.locales)[0]) || page || {};

// Pro-функции из llms.txt: если о них речь — рядом должно быть «Pro».
const PRO = [
  /(гейт|выход\s+на\s+посадку|терминал)[^.]{0,80}(пуш|уведомлен|назнач|смен)|(пуш|уведомлен)[^.]{0,80}(гейт|терминал)/i,
  /багажн[а-яё]*\s+лент/i,
  /безлимит[а-яё]*\s+(рейс|перел)|неограниченн[а-яё]*\s+(число|количеств)[а-яё]*\s+рейс/i,
  /(тип|регистрац|бортов[а-яё]*\s+номер)[а-яё]*\s+(самол|борта|воздушного)/i,
  /(где\s+сейчас|прилетающ|входящ)[а-яё]*\s+(самол|борт)/i,
  /время\s+руления/i,
  /(gate|terminal)[^.]{0,80}(push|alert|notif|assign|chang)|(push|alert|notif)[^.]{0,80}(gate|terminal)/i,
  /baggage\s+(belt|carousel|claim)/i,
  /unlimited\s+flights/i,
  /(aircraft\s+type|tail\s+number|registration)/i,
  /inbound\s+(plane|aircraft)/i,
  /taxi\s+times?/i,
];

const proLabeled = {
  id: 'bordy-pro-labeled',
  group: 'app',
  run(a) {
    const out = [];
    const paras = [a.lead, ...a.sections.flatMap((s) => s.paragraphs), ...a.faq.map((f) => f.a)].filter(Boolean);
    paras.forEach((p, i) => {
      if (!/bordy/i.test(p)) return;
      if (PRO.some((re) => re.test(p)) && !/\bpro\b|про-версии|подписк|subscription|suscripción|abonnement|abo\b/i.test(p)) {
        out.push({ severity: 'block', where: `абзац ${i + 1}`, message: `Pro-функция Bordy без пометки «Pro»: «${p.slice(0, 90)}…»` });
      }
    });
    return out;
  },
};

const cta = {
  id: 'bordy-cta',
  group: 'app',
  run(a, ctx) {
    const c = loc(ctx.page).cta;
    return c && c.title && c.button ? [] : [{ severity: 'block', where: 'CTA', message: 'нет блока cta (title, body, button) — ссылка на приложение по теме статьи' }];
  },
};

// Ровно одна локаль — та, на которой пишет этот прогон.
const oneLocale = {
  id: 'bordy-one-locale',
  group: 'app',
  run(a, ctx) {
    const ls = Object.keys((ctx.page && ctx.page.locales) || {});
    const want = ctx.locale || 'ru';
    return ls.length === 1 && ls[0] === want ? [] : [{ severity: 'block', where: 'locales', message: `ожидается только локаль ${want}, а есть: ${ls.join(', ') || 'нет'}` }];
  },
};

// Линия B (seo-machine): страница зарабатывает доверие, продажа Bordy там читается как приманка.
const laneB = {
  id: 'bordy-lane-b',
  group: 'app',
  run(a, ctx) {
    if (!ctx.topic || ctx.topic.lane !== 'B') return [];
    const paras = [a.lead, ...a.sections.flatMap((s) => s.paragraphs), ...a.faq.map((f) => f.a)].filter((p) => /bordy/i.test(p || ''));
    return paras.length > 2 ? [{ severity: 'block', where: 'линия B', message: `тема без пути в приложение, а Bordy упомянут в ${paras.length} абзацах — оставить одно упоминание к месту` }] : [];
  },
};

module.exports = [proLabeled, cta, oneLocale, laneB];
