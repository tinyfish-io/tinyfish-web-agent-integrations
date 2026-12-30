'use strict';

// Zapier stops a search step after 30 seconds (https://docs.zapier.com/platform/build/operating-constraints).
// TinyFish Fetch otherwise allows up to 110 seconds per URL, so cap each URL well under 30 seconds:
// a slow page then comes back in `errors` as a timeout while the pages that loaded are still returned.
const PER_URL_TIMEOUT_MS = 20000;
// Backstop for the whole request, still under Zapier's 30 second limit.
const REQUEST_TIMEOUT_MS = 27000;

const splitUrls = (value) => {
  const list = Array.isArray(value) ? value : String(value || '').split(/[\s,]+/);
  return [...new Set(list.map((u) => String(u).trim()).filter(Boolean))];
};

const perform = async (z, bundle) => {
  const input = bundle.inputData;
  const urls = splitUrls(input.urls);
  if (!urls.length) {
    throw new z.errors.Error('Add at least one URL to fetch.', 'InvalidInput', 400);
  }
  if (urls.length > 10) {
    throw new z.errors.Error('Fetch accepts at most 10 URLs per request.', 'InvalidInput', 400);
  }
  const body = { urls, format: input.format || 'markdown', per_url_timeout_ms: PER_URL_TIMEOUT_MS };
  if (input.links) body.links = true;
  if (input.image_links) body.image_links = true;
  if (input.fresh) body.ttl = 0;

  let response;
  try {
    response = await z.request({
      url: 'https://api.fetch.tinyfish.ai',
      method: 'POST',
      body,
      timeout: REQUEST_TIMEOUT_MS,
    });
  } catch (err) {
    if (err && (err.name === 'FetchError' || /timeout|timed out/i.test(String(err.message)))) {
      throw new z.errors.Error(
        'TinyFish Fetch did not finish within Zapier\'s 30 second limit. Try fewer URLs in this step.',
        'FetchTimeout',
        408,
      );
    }
    throw err;
  }

  const pages = (response.data.results || []).map((p) => ({ id: p.url, success: true, ...p }));
  const failures = (response.data.errors || []).map((e) => ({ id: e.url, success: false, ...e }));
  const items = [...pages, ...failures];

  // Return pages in the order of the input URLs, so the first result is the first URL even when it failed.
  const ordered = [];
  for (const url of urls) {
    const i = items.findIndex((item) => item.url === url);
    if (i !== -1) ordered.push(...items.splice(i, 1));
  }
  return [...ordered, ...items];
};

module.exports = {
  key: 'fetch_pages',
  noun: 'Page',
  display: {
    label: 'Fetch Pages',
    description: 'Read up to 10 web pages with TinyFish and return each page as clean markdown, HTML or JSON, rendering pages that need JavaScript.',
  },
  operation: {
    perform,
    inputFields: [
      {
        key: 'urls',
        label: 'URLs',
        type: 'string',
        list: true,
        required: true,
        helpText:
          'The pages to read, 1 to 10 URLs. Pages are returned in this order. A Zap uses only the first result by default, so to use every page, set the next step to group all results as line items. Each page gets up to 20 seconds so the step stays within Zapier\'s 30 second limit; a slower page is returned as an error.',
      },
      {
        key: 'format',
        label: 'Format',
        type: 'string',
        default: 'markdown',
        choices: { markdown: 'Markdown', html: 'HTML', json: 'JSON' },
      },
      { key: 'links', label: 'Include Links', type: 'boolean' },
      { key: 'image_links', label: 'Include Image Links', type: 'boolean' },
      { key: 'fresh', label: 'Prefer Live Fetch', type: 'boolean', helpText: 'Prefer a live fetch instead of a cached copy.' },
    ],
    sample: {
      id: 'https://example.com',
      success: true,
      url: 'https://example.com',
      final_url: 'https://example.com/',
      title: 'Example Domain',
      text: 'This domain is for use in documentation examples without needing permission.',
      format: 'markdown',
    },
  },
};
