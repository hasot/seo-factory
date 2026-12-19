const test = require('node:test');
const assert = require('node:assert/strict');
const check = require('../apps/bloggerbase/checks').find(c => c.id === 'bb-cms-lengths');
test('CMS length limits are available before uploading a draft', () => {
 assert.equal(check.run({}, {page:{blocks:[{t:'tool',text:'short'},{t:'table',caption:'x'.repeat(201)}]}}).length,2);
 assert.equal(check.run({}, {page:{blocks:[{t:'tool',text:'x'.repeat(80)},{t:'table',caption:'x'.repeat(200)}]}}).length,0);
});
