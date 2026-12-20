'use strict';
// Extend existing sessions rather than adding an audience-analysis agent per article.
const fs = require('fs');
const path = require('path');
function forAgent(id) {
  const name = id === 'competition-analyst' ? 'topic-decision' : id === 'project-analyst' ? 'customer-analysis' : id === 'strategist' ? 'customer-topics'
    : /^(researcher|architect|writer(?:-.*)?|editor|conversion|reader|auditor|critic|semantic-seo|info-gain)$/.test(id) ? 'customer-writing' : null;
  return name ? '\n\n' + fs.readFileSync(path.join(__dirname, 'prompts', `${name}.md`), 'utf8') : '';
}
module.exports = { forAgent };
