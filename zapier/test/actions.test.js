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
});
