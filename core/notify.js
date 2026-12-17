'use strict';
// Отчёт Дмитрию в Telegram тем же ботом, что и старый autopublish.
const fs = require('fs');
const os = require('os');
const path = require('path');

function creds() {
  if (process.env.TG_TOKEN && process.env.TG_CHAT) return { token: process.env.TG_TOKEN, chat: process.env.TG_CHAT };
  const f = path.join(os.homedir(), '.bloggerbase-autopublish', 'telegram.env');
  if (!fs.existsSync(f)) return null;
  const env = Object.fromEntries(fs.readFileSync(f, 'utf8').split('\n').map((l) => l.match(/^\s*([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, '')]));
  return env.TG_TOKEN && env.TG_CHAT ? { token: env.TG_TOKEN, chat: env.TG_CHAT } : null;
}

async function tg(text) {
  console.log(`[telegram] ${text}`);
  const c = creds();
  if (!c || process.env.CF_NO_TG) return;
  try {
    await fetch(`https://api.telegram.org/bot${c.token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: c.chat, text: text.slice(0, 4000), disable_web_page_preview: true }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    console.error(`telegram: ${e.message}`);
  }
}

module.exports = { tg };
