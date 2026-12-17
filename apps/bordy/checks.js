'use strict';
// Проверки, которые есть только у завода Bordy.

const ru = (page) => (page && page.locales && page.locales.ru) || page || {};

// Pro-функции из llms.txt: если о них речь — рядом должно быть «Pro».
const PRO = [
  /(гейт|выход\s+на\s+посадку|терминал)[^.]{0,80}(пуш|уведомлен|назнач|смен)|(пуш|уведомлен)[^.]{0,80}(гейт|терминал)/i,
  /багажн[а-яё]*\s+лент/i,
  /безлимит[а-яё]*\s+(рейс|перел)|неограниченн[а-яё]*\s+(число|количеств)[а-яё]*\s+рейс/i,
  /(тип|регистрац|бортов[а-яё]*\s+номер)[а-яё]*\s+(самол|борта|воздушного)/i,
  /(где\s+сейчас|прилетающ|входящ)[а-яё]*\s+(самол|борт)/i,
  /время\s+руления/i,
];

const proLabeled = {
  id: 'bordy-pro-labeled',
  group: 'app',
  run(a) {
    const out = [];
    const paras = [a.lead, ...a.sections.flatMap((s) => s.paragraphs), ...a.faq.map((f) => f.a)].filter(Boolean);
    paras.forEach((p, i) => {
      if (!/bordy/i.test(p)) return;
      if (PRO.some((re) => re.test(p)) && !/\bpro\b|про-версии|подписк/i.test(p)) {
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
    const c = ru(ctx.page).cta;
    return c && c.title && c.button ? [] : [{ severity: 'block', where: 'CTA', message: 'нет блока cta (title, body, button) — ссылка на приложение по теме статьи' }];
  },
};

// Только русская локаль: этот завод пишет для русского рынка.
const ruOnly = {
  id: 'bordy-ru-only',
  group: 'app',
  run(a, ctx) {
    const ls = Object.keys((ctx.page && ctx.page.locales) || {});
    return ls.length === 1 && ls[0] === 'ru' ? [] : [{ severity: 'block', where: 'locales', message: `ожидается только локаль ru, а есть: ${ls.join(', ') || 'нет'}` }];
  },
};

module.exports = [proLabeled, cta, ruOnly];
