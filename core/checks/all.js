'use strict';
// Все общие проверки по группам дизайна: тема → запросы → почерк → факты → SEO → GEO → ссылки → типографика.
module.exports = [
  ...require('./topic').checks,
  ...require('./seo').checks,
  ...require('./style').checks,
  ...require('./facts').checks,
  ...require('./geo').checks,
  ...require('./links').checks,
  ...require('./typo').checks,
  ...require('./readability').checks,
  require('../project').rulesCheck,
  require('../customer-strategy').check,
  require('../painmap').bannedNumbers,
  require('../artdirection').coverVariety,
];
