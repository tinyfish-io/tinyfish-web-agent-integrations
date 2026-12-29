/* globals describe, it, expect */
const zapier = require('zapier-platform-core');
const App = require('../index');
const appTester = zapier.createAppTester(App);

describe('custom auth', () => {
  it('passes authentication with a valid key', async () => {
    const bundle = { authData: { apiKey: process.env.TINYFISH_API_KEY } };
    const response = await appTester(App.authentication.test, bundle);
    expect(response.status).toBe(200);
    expect(response.data).toHaveProperty('data');
  });

  it('fails on bad auth', async () => {
    const bundle = { authData: { apiKey: 'bad' } };
    await expect(appTester(App.authentication.test, bundle)).rejects.toThrow('missing or invalid');
  });
});
