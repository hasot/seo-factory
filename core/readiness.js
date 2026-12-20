'use strict';
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
function contentHash(dir) {
  const hash = createHash('sha256');
  for (const name of ['page.json', 'ledger.json', 'brief.json', 'llms.txt', 'pain-map.json', 'topic.json', 'project-map.json', 'customer-brief.json']) {
    const file = path.join(dir, name);
    hash.update(name);
    hash.update(fs.existsSync(file) ? fs.readFileSync(file) : '<missing>');
  }
  const images = path.join(dir, 'img');
  if (fs.existsSync(images)) for (const name of fs.readdirSync(images).sort()) {
    const file = path.join(images, name);
    if (fs.statSync(file).isFile()) hash.update(name).update(fs.readFileSync(file));
  }
  return hash.digest('hex');
}
module.exports = { contentHash };
