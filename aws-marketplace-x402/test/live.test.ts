import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import type { EndpointConfig } from '../src/config.js';
import {
  buildPaymentSignatureHeader,
  createBuyerDpopKey,
  decodePaymentRequiredHeader,
  generateTestEcPem,
  startMockMarketplaceIssuer,
  type MockMarketplaceIssuer,
} from './helpers.js';

const SHOULD_RUN = process.env.RUN_LIVE_TESTS === '1' && Boolean(process.env.TINYFISH_API_KEY);
const TEST_SERVICE_URL = 'https://x402.tinyfish.local';

describe('Live TinyFish forwarding after verified x402 payment', { skip: !SHOULD_RUN }, () => {
  let mockIssuer: MockMarketplaceIssuer;
  let sellerPem: string;

  before(async () => {
    mockIssuer = await startMockMarketplaceIssuer();
    sellerPem = generateTestEcPem();
  });

  after(async () => {
    await mockIssuer.close();
  });

  it('forwards real POST /search and POST /fetch to TinyFish API', async () => {
    const config: EndpointConfig = {
      port: 0,
      serviceUrl: TEST_SERVICE_URL,
      productId: 'prod-tinyfish-live-test',
      signingMode: 'jwks',
      signingKeyPem: sellerPem,
      signingKeyId: 'live-test-ec-1',
      awsRegion: 'us-east-1',
      quoteTtlSeconds: 300,
      searchPriceUsd: '$0.005',
      fetchPriceUsd: '$0.001',
      maxFetchUrls: 1,
      tinyfishApiBaseUrl: 'https://agent.tinyfish.ai',
      tinyfishApiKey: process.env.TINYFISH_API_KEY,
      clientName: 'aws-marketplace-x402',
      quoteOnlyMode: false,
      rateLimitMaxRequests: 30,
      rateLimitWindowMs: 60_000,
      paymentTokenJwksUrl: mockIssuer.jwksUrl,
      paymentTokenIssuer: mockIssuer.issuer,
    };

    const { app } = createApp({ config });
    const buyer = await createBuyerDpopKey();

    // 1. Live Search
    const unpaidSearch = await request(app)
      .post('/search')
      .set('Host', 'x402.tinyfish.local')
      .set('X-Forwarded-Proto', 'https')
      .send({ query: 'TinyFish web agent API' })
      .expect(402);

    const searchReq = decodePaymentRequiredHeader(unpaidSearch.headers['payment-required']);
    const searchAccept = searchReq.accepts[0];
    const searchPayment = await mockIssuer.signPaymentToken({
      quoteToken: searchAccept.extra!.quoteToken!,
      audience: TEST_SERVICE_URL,
      dpopJkt: buyer.jkt,
    });
    const searchDpop = await buyer.signProof({
      method: 'POST',
      url: `${TEST_SERVICE_URL}/search`,
      paymentToken: searchPayment.paymentToken,
    });
    const searchSig = buildPaymentSignatureHeader({
      accepted: searchAccept,
      resource: searchReq.resource!,
      paymentToken: searchPayment.paymentToken,
      paymentId: searchPayment.paymentId,
    });

    const liveSearch = await request(app)
      .post('/search')
      .set('Host', 'x402.tinyfish.local')
      .set('X-Forwarded-Proto', 'https')
      .set('PAYMENT-SIGNATURE', searchSig)
      .set('DPoP', searchDpop)
      .send({ query: 'TinyFish web agent API' })
      .expect(200);

    assert.ok(Array.isArray(liveSearch.body.results), 'Expected results array from TinyFish /v1/search');
    assert.ok(liveSearch.body.results.length > 0, 'Expected at least 1 live search result');
    assert.ok(liveSearch.headers['payment-response'], 'Expected PAYMENT-RESPONSE header');

    // 2. Live Fetch
    const unpaidFetch = await request(app)
      .post('/fetch')
      .set('Host', 'x402.tinyfish.local')
      .set('X-Forwarded-Proto', 'https')
      .send({ urls: ['https://example.com'], format: 'markdown' })
      .expect(402);

    const fetchReq = decodePaymentRequiredHeader(unpaidFetch.headers['payment-required']);
    const fetchAccept = fetchReq.accepts[0];
    const fetchPayment = await mockIssuer.signPaymentToken({
      quoteToken: fetchAccept.extra!.quoteToken!,
      audience: TEST_SERVICE_URL,
      dpopJkt: buyer.jkt,
    });
    const fetchDpop = await buyer.signProof({
      method: 'POST',
      url: `${TEST_SERVICE_URL}/fetch`,
      paymentToken: fetchPayment.paymentToken,
    });
    const fetchSig = buildPaymentSignatureHeader({
      accepted: fetchAccept,
      resource: fetchReq.resource!,
      paymentToken: fetchPayment.paymentToken,
      paymentId: fetchPayment.paymentId,
    });

    const liveFetch = await request(app)
      .post('/fetch')
      .set('Host', 'x402.tinyfish.local')
      .set('X-Forwarded-Proto', 'https')
      .set('PAYMENT-SIGNATURE', fetchSig)
      .set('DPoP', fetchDpop)
      .send({ urls: ['https://example.com'], format: 'markdown' })
      .expect(200);

    assert.ok(Array.isArray(liveFetch.body.results), 'Expected results array from TinyFish /v1/fetch');
    assert.equal(liveFetch.body.results.length, 1);
    const combined = `${liveFetch.body.results[0].title ?? ''} ${liveFetch.body.results[0].text ?? ''}`.toLowerCase();
    assert.ok(combined.includes('example') || combined.includes('domain'), `Unexpected fetch result: ${combined.slice(0, 200)}`);
  });
});
