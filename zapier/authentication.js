'use strict';

// Lists runs without starting one. A missing or invalid key returns 401.
const test = (z, bundle) =>
  z.request({ url: 'https://agent.tinyfish.ai/v1/runs', params: { limit: 1 } });

module.exports = {
  type: 'custom',
  fields: [
    {
      key: 'apiKey',
      label: 'API Key',
      required: true,
      type: 'password',
      helpText:
        'Your TinyFish API key, used for Search, Fetch and the Web Agent. Create one at https://agent.tinyfish.ai/api-keys.',
    },
  ],
  test,
  connectionLabel: 'TinyFish',
};
