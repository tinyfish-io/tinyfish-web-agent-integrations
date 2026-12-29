'use strict';

const handleBadResponses = (response, z, bundle) => {
  if (response.status === 401) {
    throw new z.errors.Error(
      'The API key you supplied is missing or invalid. Create a new key at https://agent.tinyfish.ai/api-keys.',
      'AuthenticationError',
      response.status,
    );
  }
  if (response.status >= 400) {
    const err = response.data && response.data.error;
    const message = (err && err.message) || response.content || `Request failed with status ${response.status}`;
    throw new z.errors.Error(message, (err && err.code) || 'ApiError', response.status);
  }
  return response;
};

const includeApiKey = (request, z, bundle) => {
  request.headers = request.headers || {};
  if (bundle.authData.apiKey) {
    request.headers['X-API-Key'] = bundle.authData.apiKey;
  }
  request.headers['X-TF-Client-Name'] = 'zapier';
  request.headers['X-TF-Client-Version'] = require('./package.json').version;
  return request;
};

module.exports = { befores: [includeApiKey], afters: [handleBadResponses] };
