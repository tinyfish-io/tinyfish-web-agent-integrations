'use strict';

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
  const body = { urls, format: input.format || 'markdown' };
  if (input.links) body.links = true;
  if (input.image_links) body.image_links = true;
  if (input.fresh) body.ttl = 0;

  const response = await z.request({ url: 'https://api.fetch.tinyfish.ai', method: 'POST', body });
  const pages = (response.data.results || []).map((p) => ({ id: p.url, success: true, ...p }));
  const failures = (response.data.errors || []).map((e) => ({ id: e.url, success: false, ...e }));
  return [...pages, ...failures];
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
      { key: 'urls', label: 'URLs', type: 'string', list: true, required: true, helpText: 'The pages to read, 1 to 10 URLs.' },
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
