import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { decodeJwt, decodeProtectedHeader } from 'jose';
import { createApp } from '../src/app.js';
import type { EndpointConfig } from '../src/config.js';
import type { TinyFishClient, TinyFishFetchBody, TinyFishSearchParams } from '../src/tinyfish.js';
import {
  buildPaymentSignatureHeader,
  createBuyerDpopKey,
  decodePaymentRequiredHeader,
  generateTestEcPem,
  startMockMarketplaceIssuer,
  type MockMarketplaceIssuer,
} from './helpers.js';

const TEST_PRODUCT_ID = 'prod-tinyfish-test-12345';
const TEST_SERVICE_URL = 'https://x402.tinyfish.test';
const TEST_KEY_ID = 'tinyfish-test-ec-1';

describe('AWS Marketplace x402 Seller Endpoint', () => {
  let mockIssuer: MockMarketplaceIssuer;
  let sellerPem: string;
  const searchCalls: TinyFishSearchParams[] = [];
  const fetchCalls: TinyFishFetchBody[] = [];

  const mockTinyFish: TinyFishClient = {
    async search(params) {
      searchCalls.push(params);
      return {
        status: 200,
        body: {
          query: params.query,
          results: [{ position: 1, title: 'TinyFish Docs', url: 'https://docs.tinyfish.ai', snippet: 'Live web API' }],
          page: 0,
        },
      };
    },
    async fetch(body) {
      fetchCalls.push(body);
      return {
        status: 200,
        body: {
          results: body.urls.map((u) => ({ url: u, title: 'Example', text: '# Example Content', format: body.format ?? 'markdown' })),
          errors: [],
        },
      };
    },
  };

  function makeConfig(overrides: Partial<EndpointConfig> = {}): EndpointConfig {
    return {
      port: 0,
      serviceUrl: TEST_SERVICE_URL,
      productId: TEST_PRODUCT_ID,
      signingMode: 'jwks',
      signingKeyPem: sellerPem,
      signingKeyId: TEST_KEY_ID,
      awsRegion: 'us-east-1',
      quoteTtlSeconds: 300,
      searchPriceUsd: '$0.005',
      fetchPriceUsd: '$0.001',
      maxFetchUrls: 1,
      tinyfishApiBaseUrl: 'https://agent.tinyfish.ai',
      tinyfishApiKey: 'test-key-not-used-with-mock',
      clientName: 'aws-marketplace-x402',
      quoteOnlyMode: false,
      rateLimitMaxRequests: 60,
      rateLimitWindowMs: 60_000,
      paymentTokenJwksUrl: mockIssuer.jwksUrl,
      paymentTokenIssuer: mockIssuer.issuer,
      ...overrides,
    };
  }

  before(async () => {
    mockIssuer = await startMockMarketplaceIssuer();
    sellerPem = generateTestEcPem();
  });

  after(async () => {
    await mockIssuer.close();
  });

  it('serves an EC P-256 JWKS at /.well-known/jwks.json under 5 KB with no private key fields', async () => {
    const { app } = createApp({ config: makeConfig(), tinyfishClient: mockTinyFish });
    const res = await request(app).get('/.well-known/jwks.json').expect(200);

    const rawBytes = Buffer.byteLength(JSON.stringify(res.body), 'utf8');
    assert.ok(rawBytes <= 5120, `JWKS must be <= 5120 bytes, got ${rawBytes}`);
    assert.ok(Array.isArray(res.body.keys) && res.body.keys.length === 1);

    const key = res.body.keys[0];
    assert.equal(key.kty, 'EC');
    assert.equal(key.crv, 'P-256');
    assert.equal(key.alg, 'ES256');
    assert.equal(key.kid, TEST_KEY_ID);
    assert.equal(key.d, undefined, 'JWKS must never expose private key material');
  });

  it('returns HTTP 402 with a valid AWS Marketplace signed quote on unpaid POST /search and POST /fetch', async () => {
    const { app } = createApp({ config: makeConfig(), tinyfishClient: mockTinyFish });

    for (const [path, expectedAmount, body] of [
      ['/search', '0.005', { query: 'tinyfish' }],
      ['/fetch', '0.001', { urls: ['https://example.com'] }],
    ] as const) {
      const res = await request(app)
        .post(path)
        .set('Host', 'x402.tinyfish.test')
        .set('X-Forwarded-Proto', 'https')
        .send(body)
        .expect(402);

      const header = res.headers['payment-required'];
      assert.ok(header, `Missing PAYMENT-REQUIRED header on ${path}`);

      const decoded = decodePaymentRequiredHeader(header);
      assert.equal(decoded.x402Version, 2);
      const awsAccept = decoded.accepts.find((a) => a.network === 'aws:base' && a.scheme === 'exact');
      assert.ok(awsAccept, 'Expected aws:base exact option in accepts');
      assert.equal(awsAccept.asset, 'iso4217:USD');
      assert.equal(awsAccept.amount, expectedAmount);

      const quoteToken = awsAccept.extra?.quoteToken;
      assert.equal(typeof quoteToken, 'string');

      const qHeader = decodeProtectedHeader(quoteToken as string);
      assert.equal(qHeader.alg, 'ES256');
      assert.equal(qHeader.kid, TEST_KEY_ID);

      const qClaims = decodeJwt(quoteToken as string) as Record<string, unknown>;
      assert.equal(qClaims.iss, TEST_SERVICE_URL);
      const aud = Array.isArray(qClaims.aud) ? qClaims.aud : [qClaims.aud];
      assert.ok(aud.includes('aws:marketplace'), 'aud must include aws:marketplace');
      assert.equal(qClaims.scheme, 'exact');
      assert.equal(qClaims.network, 'aws:base');
      assert.deepEqual(qClaims.settlement, { product_id: TEST_PRODUCT_ID });
      const price = qClaims.price as { amount: string; currency: string };
      assert.equal(price.amount, expectedAmount);
      assert.equal(price.currency, 'USD');
      const iat = Number(qClaims.iat);
      const exp = Number(qClaims.exp);
      assert.ok(exp > iat && exp - iat <= 300, 'Quote must have short expiry (<= 300s)');
    }
  });

  it('verifies payment token + DPoP proof and forwards POST /search and POST /fetch to TinyFish', async () => {
    searchCalls.length = 0;
    fetchCalls.length = 0;
    const { app } = createApp({ config: makeConfig(), tinyfishClient: mockTinyFish });
    const buyer = await createBuyerDpopKey();

    // 1. Search flow
    const unpaidSearch = await request(app)
      .post('/search')
      .set('Host', 'x402.tinyfish.test')
      .set('X-Forwarded-Proto', 'https')
      .send({ query: 'agentic commerce', domain_type: 'web' })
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

    const paidSearch = await request(app)
      .post('/search')
      .set('Host', 'x402.tinyfish.test')
      .set('X-Forwarded-Proto', 'https')
      .set('PAYMENT-SIGNATURE', searchSig)
      .set('DPoP', searchDpop)
      .send({ query: 'agentic commerce', domain_type: 'web' })
      .expect(200);

    assert.equal(paidSearch.body.query, 'agentic commerce');
    assert.ok(paidSearch.headers['payment-response'], 'Expected PAYMENT-RESPONSE header');
    assert.equal(searchCalls.length, 1);
    assert.equal(searchCalls[0].query, 'agentic commerce');

    // 2. Fetch flow
    const unpaidFetch = await request(app)
      .post('/fetch')
      .set('Host', 'x402.tinyfish.test')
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

    const paidFetch = await request(app)
      .post('/fetch')
      .set('Host', 'x402.tinyfish.test')
      .set('X-Forwarded-Proto', 'https')
      .set('PAYMENT-SIGNATURE', fetchSig)
      .set('DPoP', fetchDpop)
      .send({ urls: ['https://example.com'], format: 'markdown' })
      .expect(200);

    assert.equal(paidFetch.body.results[0].url, 'https://example.com');
    assert.equal(fetchCalls.length, 1);
  });

  it('rejects replayed payment_id with payment_replayed and replayed DPoP jti with dpop_invalid', async () => {
    const { app } = createApp({ config: makeConfig(), tinyfishClient: mockTinyFish });
    const buyer = await createBuyerDpopKey();

    const unpaid = await request(app)
      .post('/search')
      .set('Host', 'x402.tinyfish.test')
      .set('X-Forwarded-Proto', 'https')
      .send({ query: 'replay test' })
      .expect(402);

    const reqInfo = decodePaymentRequiredHeader(unpaid.headers['payment-required']);
    const accept = reqInfo.accepts[0];
    const payment = await mockIssuer.signPaymentToken({
      quoteToken: accept.extra!.quoteToken!,
      audience: TEST_SERVICE_URL,
      dpopJkt: buyer.jkt,
    });

    const fixedJti = 'dpop-jti-fixed-1';
    const dpop1 = await buyer.signProof({
      method: 'POST',
      url: `${TEST_SERVICE_URL}/search`,
      paymentToken: payment.paymentToken,
      jti: fixedJti,
    });
    const sig = buildPaymentSignatureHeader({
      accepted: accept,
      resource: reqInfo.resource!,
      paymentToken: payment.paymentToken,
      paymentId: payment.paymentId,
    });

    // First call succeeds
    await request(app)
      .post('/search')
      .set('Host', 'x402.tinyfish.test')
      .set('X-Forwarded-Proto', 'https')
      .set('PAYMENT-SIGNATURE', sig)
      .set('DPoP', dpop1)
      .send({ query: 'replay test' })
      .expect(200);

    // Replay same payment_id with a FRESH DPoP jti -> rejected with payment_replayed
    const dpop2 = await buyer.signProof({
      method: 'POST',
      url: `${TEST_SERVICE_URL}/search`,
      paymentToken: payment.paymentToken,
    });
    const replayPaymentRes = await request(app)
      .post('/search')
      .set('Host', 'x402.tinyfish.test')
      .set('X-Forwarded-Proto', 'https')
      .set('PAYMENT-SIGNATURE', sig)
      .set('DPoP', dpop2)
      .send({ query: 'replay test' })
      .expect(402);

    const replayPaymentDecoded = decodePaymentRequiredHeader(replayPaymentRes.headers['payment-required']);
    assert.equal(replayPaymentDecoded.error, 'payment_replayed');

    // Replay same DPoP jti with a FRESH payment_id -> rejected with dpop_invalid
    const freshPayment = await mockIssuer.signPaymentToken({
      quoteToken: accept.extra!.quoteToken!,
      audience: TEST_SERVICE_URL,
      dpopJkt: buyer.jkt,
    });
    const reusedJtiDpop = await buyer.signProof({
      method: 'POST',
      url: `${TEST_SERVICE_URL}/search`,
      paymentToken: freshPayment.paymentToken,
      jti: fixedJti,
    });
    const freshSig = buildPaymentSignatureHeader({
      accepted: accept,
      resource: reqInfo.resource!,
      paymentToken: freshPayment.paymentToken,
      paymentId: freshPayment.paymentId,
    });
    const replayDpopRes = await request(app)
      .post('/search')
      .set('Host', 'x402.tinyfish.test')
      .set('X-Forwarded-Proto', 'https')
      .set('PAYMENT-SIGNATURE', freshSig)
      .set('DPoP', reusedJtiDpop)
      .send({ query: 'replay test' })
      .expect(402);

    const replayDpopDecoded = decodePaymentRequiredHeader(replayDpopRes.headers['payment-required']);
    assert.equal(replayDpopDecoded.error, 'dpop_invalid');
  });

  it('refuses unpaid HEAD requests with 405 and enforces rate limits with 429', async () => {
    const { app } = createApp({
      config: makeConfig({ rateLimitMaxRequests: 2, rateLimitWindowMs: 60_000 }),
      tinyfishClient: mockTinyFish,
    });

    await request(app).head('/search').expect(405).expect('Allow', 'POST');
    await request(app).head('/fetch').expect(405).expect('Allow', 'POST');

    // First 2 requests hit 402 (allowed by rate limiter); 3rd hits 429
    await request(app).post('/search').send({ query: '1' }).expect(402);
    await request(app).post('/search').send({ query: '2' }).expect(402);
    const limited = await request(app).post('/search').send({ query: '3' }).expect(429);
    assert.equal(limited.body.error, 'rate_limit_exceeded');
    assert.ok(limited.headers['retry-after']);
  });

  it('in quote-only preview mode serves 402 quotes and JWKS but refuses forwarding with 503', async () => {
    const { app } = createApp({
      config: makeConfig({ quoteOnlyMode: true, tinyfishApiKey: undefined }),
    });
    const buyer = await createBuyerDpopKey();

    await request(app).get('/.well-known/jwks.json').expect(200);
    const unpaid = await request(app)
      .post('/search')
      .set('Host', 'x402.tinyfish.test')
      .set('X-Forwarded-Proto', 'https')
      .send({ query: 'preview' })
      .expect(402);

    const reqInfo = decodePaymentRequiredHeader(unpaid.headers['payment-required']);
    const accept = reqInfo.accepts[0];
    const payment = await mockIssuer.signPaymentToken({
      quoteToken: accept.extra!.quoteToken!,
      audience: TEST_SERVICE_URL,
      dpopJkt: buyer.jkt,
    });
    const dpop = await buyer.signProof({
      method: 'POST',
      url: `${TEST_SERVICE_URL}/search`,
      paymentToken: payment.paymentToken,
    });
    const sig = buildPaymentSignatureHeader({
      accepted: accept,
      resource: reqInfo.resource!,
      paymentToken: payment.paymentToken,
      paymentId: payment.paymentId,
    });

    const res = await request(app)
      .post('/search')
      .set('Host', 'x402.tinyfish.test')
      .set('X-Forwarded-Proto', 'https')
      .set('PAYMENT-SIGNATURE', sig)
      .set('DPoP', dpop)
      .send({ query: 'preview' })
      .expect(503);

    assert.equal(res.body.error, 'forwarding_disabled');
  });
});
