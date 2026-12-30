/* globals describe, it, expect */
const zapier = require('zapier-platform-core');
const App = require('../index');
const appTester = zapier.createAppTester(App);
const authData = { apiKey: process.env.TINYFISH_API_KEY };

describe('actions', () => {
  it('searches the web', async () => {
    const results = await appTester(App.searches.search.operation.perform, { authData, inputData: { query: 'tinyfish web agent' } });
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]).toHaveProperty('url');
  });

  it('fetches pages and reports failures', async () => {
    const results = await appTester(App.searches.fetch_pages.operation.perform, {
      authData,
      inputData: { urls: ['https://example.com', 'https://nonexistent-domain-xyz123.invalid'] },
    });
    expect(results.some((r) => r.success)).toBe(true);
    expect(results.some((r) => !r.success)).toBe(true);
  });

  it('starts a web agent run and reads it', async () => {
    const started = await appTester(App.creates.start_web_agent.operation.perform, {
      authData,
      inputData: { url: 'https://example.com', goal: 'Return the page title as JSON with key title. Read only.' },
    });
    expect(started.run_id).toBeTruthy();
    const run = await appTester(App.searches.get_run.operation.perform, { authData, inputData: { run_id: started.run_id } });
    expect(run[0].run_id).toBe(started.run_id);
  });

  it('returns fetched pages in the order of the input URLs', async () => {
    const urls = ['https://nonexistent-domain-xyz123.invalid', 'https://example.com', 'https://www.wikipedia.org'];
    const results = await appTester(App.searches.fetch_pages.operation.perform, { authData, inputData: { urls } });
    expect(results.map((r) => r.url)).toEqual(urls);
    expect(results[0].success).toBe(false);
  });

  it('caps each page timeout under Zapier 30 second limit', async () => {
    let sent;
    const z = { request: async (req) => { sent = req; return { data: { results: [{ url: 'https://example.com' }], errors: [] } }; }, errors: { Error } };
    await App.searches.fetch_pages.operation.perform(z, { inputData: { urls: 'https://example.com' } });
    expect(sent.body.per_url_timeout_ms).toBeLessThanOrEqual(25000);
    expect(sent.timeout).toBeLessThan(30000);
  });

  it('returns an empty array when a run is not found', async () => {
    const results = await appTester(App.searches.get_run.operation.perform, { authData, inputData: { run_id: 'not-a-run' } });
    expect(results).toEqual([]);
  });
});
