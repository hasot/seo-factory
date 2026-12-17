#!/usr/bin/env node
'use strict';
const USAGE = `usage: factory <command> [args]

  status                              что вышло, что ждёт человека
  wordstat "<фраза>"                   частота из Вордстата (Chrome завода)
  serp "<запрос>" [yandex|google]      топ выдачи
`;

const commands = {
  async wordstat([phrase]) {
    const r = await require('../core/wordstat').top(phrase);
    console.log(JSON.stringify(r, null, 2));
  },
  async serp([query, engine = 'yandex']) {
    const r = await require('../core/serp').top(query, engine);
    console.log(JSON.stringify(r, null, 2));
  },
};

async function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || !commands[cmd]) {
    process.stderr.write(USAGE);
    return 2;
  }
  return (await commands[cmd](rest)) ?? 0;
}

module.exports = { commands, main };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(e.stack || e.message);
    process.exit(1);
  });
}
