'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const social = require('../core/social');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cf-soc-'));

test('ogImage reads the article cover from the published page', () => {
  assert.equal(social.ogImage('<meta property="og:image" content="https://cdn/x.webp">'), 'https://cdn/x.webp');
  assert.equal(social.ogImage('<html></html>'), null);
});

test('validatePost: RU block, ≤ 500 chars, link to the article, status draft', () => {
  const ok = '---\ndate: 2026-12-17\nstatus: draft\nsource: content-factory\n---\n\n## RU\n\nimg: https://cdn/x.webp\nНовая статья 👇\nhttps://blogger-base.ru/blog/a\n';
  assert.deepEqual(social.validatePost(ok, { url: 'https://blogger-base.ru/blog/a', langs: ['ru'] }), []);
  const long = ok.replace('Новая статья 👇', 'х'.repeat(520));
  assert.match(social.validatePost(long, { url: 'https://blogger-base.ru/blog/a', langs: ['ru'] }).join(' '), /500/);
  assert.match(social.validatePost(ok.replace('https://blogger-base.ru/blog/a', ''), { url: 'https://blogger-base.ru/blog/a', langs: ['ru'] }).join(' '), /ссылк/);
  assert.match(social.validatePost(ok.replace('status: draft', 'status: ready'), { url: 'https://blogger-base.ru/blog/a', langs: ['ru'] }).join(' '), /draft/);
  assert.match(social.validatePost(ok.replace('## RU', '## EN'), { url: 'https://blogger-base.ru/blog/a', langs: ['ru'] }).join(' '), /RU/);
});

test('createAnnouncement writes a draft post into the vault via the social writer agent', async () => {
  const posts = tmp();
  const draftDir = tmp();
  fs.writeFileSync(path.join(draftDir, 'page.json'), JSON.stringify({ title: 'Цена рекламы на YouTube', lead: 'Коротко.' }));
  const app = { name: 'bloggerbase', social: { postsDir: posts, langs: ['ru'] } };
  const runWriter = async ({ vars }) => {
    fs.writeFileSync(vars.POST_FILE, `---\ndate: ${vars.TODAY}\nstatus: draft\nsource: content-factory\n---\n\n## RU\n\nimg: ${vars.COVER_URL}\nЦена рекламы у ютуберов — разобрал по данным базы.\n${vars.ARTICLE_URL}\n`);
    return { ok: true, reason: null };
  };
  const file = await social.createAnnouncement(app, draftDir, 'https://blogger-base.ru/blog/a', { runWriter, fetchText: async () => '<meta property="og:image" content="https://cdn/c.webp">' });
  assert.ok(file.startsWith(posts));
  assert.match(path.basename(file), /^\d{4}-\d{2}-\d{2}-blog-a\.md$/);
  assert.match(fs.readFileSync(file, 'utf8'), /img: https:\/\/cdn\/c\.webp/);
});

test('createAnnouncement refuses a post that breaks the rules', async () => {
  const app = { name: 'bloggerbase', social: { postsDir: tmp(), langs: ['ru'] } };
  const draftDir = tmp();
  fs.writeFileSync(path.join(draftDir, 'page.json'), '{"title":"x"}');
  const runWriter = async ({ vars }) => (fs.writeFileSync(vars.POST_FILE, '---\nstatus: ready\n---\n## RU\nбез ссылки'), { ok: true });
  await assert.rejects(social.createAnnouncement(app, draftDir, 'https://blogger-base.ru/blog/a', { runWriter, fetchText: async () => '' }), /draft|ссылк/);
});

test('announce sets ready and calls the poster for that file only', async () => {
  const f = path.join(tmp(), '2026-12-17-blog-a.md');
  fs.writeFileSync(f, '---\ndate: 2026-12-17\nstatus: draft\n---\n\n## RU\n\nтекст https://blogger-base.ru/blog/a\n');
  const calls = [];
  await social.announce(f, { runPoster: async (args) => (calls.push(args), 'ok') });
  assert.match(fs.readFileSync(f, 'utf8'), /status: ready/);
  assert.deepEqual(calls, [['broadcast-file', f]]);
});
