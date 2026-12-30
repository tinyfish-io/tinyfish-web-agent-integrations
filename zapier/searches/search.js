'use strict';

const perform = async (z, bundle) => {
  const input = bundle.inputData;
  const params = { query: input.query };
  for (const key of ['purpose', 'location', 'language', 'domain_type', 'after_date', 'before_date']) {
    if (input[key]) params[key] = input[key];
  }
  if (input.include_domains) params.include_domains = input.include_domains;
  if (input.exclude_domains) params.exclude_domains = input.exclude_domains;
  if (input.recency_minutes) params.recency_minutes = input.recency_minutes;
  if (input.page !== undefined && input.page !== null && input.page !== '') params.page = input.page;

  const response = await z.request({ url: 'https://api.search.tinyfish.ai', params });
  const results = Array.isArray(response.data.results) ? response.data.results : [];
  return results.map((r, i) => ({
    id: r.url || `${input.query}-${i}`,
    ...r,
  }));
};

module.exports = {
  key: 'search',
  noun: 'Search Result',
  display: {
    label: 'Search the Web',
    description: 'Search the live web with TinyFish and get ranked results with title, URL and snippet.',
  },
  operation: {
    perform,
    inputFields: [
      { key: 'query', label: 'Query', type: 'string', required: true, helpText: 'The search query, e.g. `best open-source vector databases`. A Zap uses only the first result by default, so to use every result, set the next step to group all results as line items.' },
      { key: 'purpose', label: 'Purpose', type: 'string', helpText: 'Optional short statement of why you are searching, which can improve result quality.' },
      {
        key: 'domain_type',
        label: 'Result Type',
        type: 'string',
        choices: { web: 'Web', news: 'News', research_paper: 'Research Papers' },
      },
      { key: 'include_domains', label: 'Include Domains', type: 'string', helpText: 'Comma-separated domains to limit results to, e.g. `github.com,arxiv.org`.' },
      { key: 'exclude_domains', label: 'Exclude Domains', type: 'string', helpText: 'Comma-separated domains to remove from results, e.g. `pinterest.com,quora.com`.' },
      { key: 'location', label: 'Location', type: 'string', helpText: 'Country code for geo-targeted results, e.g. `US`.' },
      { key: 'language', label: 'Language', type: 'string', helpText: 'Language code for result language, e.g. `en`.' },
      { key: 'recency_minutes', label: 'Recency (Minutes)', type: 'integer', helpText: 'Only return results from the last N minutes. Cannot be combined with date bounds.' },
      { key: 'after_date', label: 'After Date', type: 'string', helpText: 'Only return results after this date, `YYYY-MM-DD`.' },
      { key: 'before_date', label: 'Before Date', type: 'string', helpText: 'Only return results before this date, `YYYY-MM-DD`.' },
      { key: 'page', label: 'Page', type: 'integer', helpText: 'Results page, starting from 0, up to 10.' },
    ],
    sample: {
      id: 'https://docs.tinyfish.ai/faq',
      position: 1,
      site_name: 'docs.tinyfish.ai',
      title: 'Frequently Asked Questions',
      snippet: 'TinyFish Web Agent is an AI-powered web automation API...',
      url: 'https://docs.tinyfish.ai/faq',
    },
  },
};
