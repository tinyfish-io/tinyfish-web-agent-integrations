'use strict';

// Hidden trigger that powers the Run ID dropdown on Get Web Agent Run.
const perform = async (z, bundle) => {
  const response = await z.request({
    url: 'https://agent.tinyfish.ai/v1/runs',
    params: { limit: 20 },
  });
  return (response.data.data || []).map((run) => ({ id: run.run_id, ...run }));
};

module.exports = {
  key: 'list_runs',
  noun: 'Run',
  display: {
    label: 'List Web Agent Runs',
    description: 'Lists recent TinyFish Web Agent runs.',
    hidden: true,
  },
  operation: {
    perform,
    sample: {
      id: '3a8d2c2f-a2df-4be3-8ab6-7e1c8ae27a08',
      run_id: '3a8d2c2f-a2df-4be3-8ab6-7e1c8ae27a08',
      status: 'COMPLETED',
      goal: 'Return the page title as JSON with key title. Read only.',
    },
  },
};
