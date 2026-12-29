const authentication = require('./authentication');
const { befores = [], afters = [] } = require('./middleware');

const search = require('./searches/search');
const fetchPages = require('./searches/fetch_pages');
const getRun = require('./searches/get_run');
const startWebAgent = require('./creates/start_web_agent');
const listRuns = require('./triggers/list_runs');

module.exports = {
  version: require('./package.json').version,
  platformVersion: require('zapier-platform-core').version,

  authentication,

  flags: { cleanInputData: false },

  beforeRequest: [...befores],
  afterResponse: [...afters],

  triggers: {
    [listRuns.key]: listRuns,
  },

  searches: {
    [search.key]: search,
    [fetchPages.key]: fetchPages,
    [getRun.key]: getRun,
  },

  creates: {
    [startWebAgent.key]: startWebAgent,
  },

  resources: {},
};
