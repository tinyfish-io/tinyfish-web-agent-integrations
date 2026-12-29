'use strict';

const perform = async (z, bundle) => {
  const input = bundle.inputData;
  const body = {
    url: input.url,
    goal: input.goal,
    api_integration: 'zapier',
  };
  if (input.browser_profile) body.browser_profile = input.browser_profile;
  if (input.proxy_country_code) {
    body.proxy_config = { enabled: true, country_code: input.proxy_country_code };
  }
  if (input.output_schema) {
    try {
      body.output_schema = typeof input.output_schema === 'string' ? JSON.parse(input.output_schema) : input.output_schema;
    } catch (e) {
      throw new z.errors.Error('Output Schema must be valid JSON.', 'InvalidInput', 400);
    }
  }
  const response = await z.request({
    url: 'https://agent.tinyfish.ai/v1/automation/run-async',
    method: 'POST',
    body,
  });
  return { id: response.data.run_id, ...response.data };
};

module.exports = {
  key: 'start_web_agent',
  noun: 'Run',
  display: {
    label: 'Start Web Agent Run',
    description: 'Start a TinyFish Web Agent run that opens a URL in a hosted browser and completes a goal written in plain language. Returns a run ID; use Get Web Agent Run to read the result.',
  },
  operation: {
    perform,
    inputFields: [
      { key: 'url', label: 'URL', type: 'string', required: true, helpText: 'The website URL where the agent starts, e.g. `https://example.com`.' },
      { key: 'goal', label: 'Goal', type: 'text', required: true, helpText: 'What the agent should do, in plain language.' },
      { key: 'output_schema', label: 'Output Schema', type: 'text', helpText: 'Optional JSON schema for the result.' },
      {
        key: 'browser_profile',
        label: 'Browser Profile',
        type: 'string',
        choices: { lite: 'Lite (Standard)', stealth: 'Stealth (Anti-Detection)' },
      },
      { key: 'proxy_country_code', label: 'Proxy Country Code', type: 'string', helpText: 'Route the run through a TinyFish proxy in this country, e.g. `US`.' },
    ],
    sample: {
      id: '3a8d2c2f-a2df-4be3-8ab6-7e1c8ae27a08',
      run_id: '3a8d2c2f-a2df-4be3-8ab6-7e1c8ae27a08',
      error: null,
    },
  },
};
