import { readFileSync } from 'node:fs';

export type QuoteSigningMode = 'jwks' | 'kms';

export interface EndpointConfig {
  port: number;
  serviceUrl: string;
  productId: string;
  signingMode: QuoteSigningMode;
  /** PEM string for local/JWKS signing */
  signingKeyPem?: string;
  signingKeyPassword?: string;
  signingKeyId: string;
  /** KMS alias ARN or key ARN for KMS signing */
  kmsKeyArn?: string;
  awsRegion: string;
  quoteTtlSeconds: number;
  searchPriceUsd: string;
  fetchPriceUsd: string;
  maxFetchUrls: number;
  tinyfishApiBaseUrl: string;
  tinyfishApiKey?: string;
  clientName: string;
  quoteOnlyMode: boolean;
  rateLimitMaxRequests: number;
  rateLimitWindowMs: number;
  /** Optional overrides for testing against a local mock payment-token JWKS */
  paymentTokenJwksUrl?: string;
  paymentTokenIssuer?: string;
}

function loadPemFromEnv(env: NodeJS.ProcessEnv): string | undefined {
  if (env.QUOTE_SIGNING_KEY_PEM && env.QUOTE_SIGNING_KEY_PEM.trim().length > 0) {
    return env.QUOTE_SIGNING_KEY_PEM.replace(/\\n/g, '\n');
  }
  if (env.QUOTE_SIGNING_KEY_PEM_BASE64 && env.QUOTE_SIGNING_KEY_PEM_BASE64.trim().length > 0) {
    return Buffer.from(env.QUOTE_SIGNING_KEY_PEM_BASE64.trim(), 'base64').toString('utf8');
  }
  if (env.QUOTE_SIGNING_KEY_PATH && env.QUOTE_SIGNING_KEY_PATH.trim().length > 0) {
    return readFileSync(env.QUOTE_SIGNING_KEY_PATH.trim(), 'utf8');
  }
  return undefined;
}

export function loadConfigFromEnv(env: NodeJS.ProcessEnv = process.env): EndpointConfig {
  const signingMode: QuoteSigningMode = env.QUOTE_SIGNING_MODE === 'kms' ? 'kms' : 'jwks';
  const serviceUrl = (env.SERVICE_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const productId = env.AWS_MARKETPLACE_PRODUCT_ID || 'prod-tinyfish-x402-placeholder';
  const tinyfishApiKey = env.TINYFISH_API_KEY?.trim() || undefined;
  const quoteOnlyMode = env.QUOTE_ONLY_MODE === '1' || env.QUOTE_ONLY_MODE === 'true' || !tinyfishApiKey;

  return {
    port: Number(env.PORT || 3000),
    serviceUrl,
    productId,
    signingMode,
    signingKeyPem: signingMode === 'jwks' ? loadPemFromEnv(env) : undefined,
    signingKeyPassword: env.QUOTE_SIGNING_KEY_PASSWORD || undefined,
    signingKeyId: env.QUOTE_SIGNING_KEY_ID || 'tinyfish-x402-key-1',
    kmsKeyArn: env.KMS_KEY_ARN || undefined,
    awsRegion: env.AWS_REGION || 'us-east-1',
    quoteTtlSeconds: Number(env.QUOTE_TTL_SECONDS || 300),
    searchPriceUsd: env.SEARCH_PRICE_USD || '$0.005',
    fetchPriceUsd: env.FETCH_PRICE_USD || '$0.001',
    maxFetchUrls: Number(env.MAX_FETCH_URLS || 1),
    tinyfishApiBaseUrl: (env.TINYFISH_API_BASE_URL || 'https://agent.tinyfish.ai').replace(/\/+$/, ''),
    tinyfishApiKey,
    clientName: env.TINYFISH_CLIENT_NAME || 'aws-marketplace-x402',
    quoteOnlyMode,
    rateLimitMaxRequests: Number(env.RATE_LIMIT_MAX_REQUESTS || 60),
    rateLimitWindowMs: Number(env.RATE_LIMIT_WINDOW_MS || 60_000),
    paymentTokenJwksUrl: env.PAYMENT_TOKEN_JWKS_URL || undefined,
    paymentTokenIssuer: env.PAYMENT_TOKEN_ISSUER || undefined,
  };
}
