'use strict';

const perform = async (z, bundle) => {
  const runId = String(bundle.inputData.run_id || '').trim();
  let response;
  try {
    response = await z.request({
      url: `https://agent.tinyfish.ai/v1/runs/${encodeURIComponent(runId)}`,
    });
  } catch (err) {
    // Zapier requires a search with no match to return an empty array, even when the API returns 404.
    // The response middleware rethrows API errors as an AppError whose message is a JSON string with the status.
    let status = err && err.status;
    if (!status && err && typeof err.message === 'string') {
      try {
        status = JSON.parse(err.message).status;
      } catch (e) {
        status = undefined;
      }
    }
    if (status === 404) return [];
    throw err;
  }
  return [{ id: response.data.run_id, ...response.data }];
};

module.exports = {
  key: 'get_run',
  noun: 'Run',
  display: {
    label: 'Get Web Agent Run',
    description: 'Get the status and result of a TinyFish Web Agent run by its ID.',
  },
  operation: {
    perform,
    inputFields: [
      {
        key: 'run_id',
        label: 'Run ID',
        type: 'string',
        required: true,
        dynamic: 'list_runs.id.goal',
        helpText: 'The `run_id` returned by Start Web Agent Run.',
      },
    ],
    sample: {
      id: '3a8d2c2f-a2df-4be3-8ab6-7e1c8ae27a08',
      run_id: '3a8d2c2f-a2df-4be3-8ab6-7e1c8ae27a08',
      status: 'COMPLETED',
      goal: 'Return the page title as JSON with key title. Read only.',
    },
  },
};
