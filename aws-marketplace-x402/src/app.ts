import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import { paymentMiddleware } from '@x402/express';
import { x402Facilitator } from '@x402/core/facilitator';
import { x402ResourceServer } from '@x402/core/server';
import {
  AgenticCommerceVerifier,
  ExactAgenticCommerceFacilitatorScheme,
  InProcessFacilitatorClient,
  KmsQuoteSigner,
  LocalQuoteSigner,
  jwksDocument,
  registerExactAgenticCommerceServer,
  type DPoPNonceStore,
  type QuoteSigner,
  type SellerKeyResolver,
} from '@aws/fiat-extension-for-x402';
import type { EndpointConfig } from './config.js';
import {
  MemoryDPoPNonceStore,
  MemoryPaymentStore,
  MemoryRateLimiter,
  type PaymentStore,
  type RateLimiter,
} from './stores.js';
import {
  HttpTinyFishClient,
  type TinyFishClient,
  type TinyFishFetchBody,
  type TinyFishSearchParams,
} from './tinyfish.js';

const SKEW_SECONDS = 60;

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const parts = jwt.split('.');
  if (parts.length < 2) {
    throw new Error('Malformed JWT');
  }
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>;
}

/**
 * After-verify hook that enforces single-use payment tokens by recording
 * the verified payment token's payment_id claim.
 *
 * Skips non-aws:base or invalid verifications so forged tokens cannot block
 * legitimate payment IDs.
 */
export function createAcceptEachPaymentOnceHook(store: PaymentStore) {
  return async ({
    paymentPayload,
    requirements,
    result,
  }: {
    paymentPayload: { payload?: Record<string, unknown> };
    requirements: { network?: string };
    result: { isValid?: boolean };
  }) => {
    if (requirements.network !== 'aws:base' || !result.isValid) {
      return undefined;
    }
    const paymentToken = paymentPayload.payload?.paymentToken;
    if (typeof paymentToken !== 'string') {
      return { abort: true, reason: 'invalid_payment', message: 'Missing payment token' };
    }
    const tokenClaims = decodeJwtPayload(paymentToken);
    const quoteToken = tokenClaims.quote_token;
    const quoteClaims = typeof quoteToken === 'string' ? decodeJwtPayload(quoteToken) : {};
    const tokenExp = Number(tokenClaims.exp ?? 0);
    const quoteExp = Number(quoteClaims.exp ?? 0);
    const expiresAt = Math.max(tokenExp, quoteExp) + SKEW_SECONDS;
    const paymentId = String(tokenClaims.payment_id ?? '');
    if (!paymentId) {
      return { abort: true, reason: 'invalid_payment', message: 'Missing payment_id claim' };
    }
    const claimed = await store.claim(paymentId, expiresAt);
    if (!claimed) {
      return { abort: true, reason: 'payment_replayed', message: 'Payment already used' };
    }
    return undefined;
  };
}

export interface CreateAppDependencies {
  config: EndpointConfig;
  paymentStore?: PaymentStore;
  dpopNonceStore?: DPoPNonceStore;
  rateLimiter?: RateLimiter;
  tinyfishClient?: TinyFishClient;
  /** Optional pre-built signer for tests */
  signer?: QuoteSigner;
  /** Optional additional public JWKs to serve during key rotation */
  previousPublicJwks?: Array<Record<string, unknown>>;
}

export interface CreatedApp {
  app: Express;
  jwks: { keys: unknown[] } | null;
  server: x402ResourceServer;
}

function loadOpenApiSpec(): Record<string, unknown> {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(__dirname, '..', 'openapi.json'),
    join(process.cwd(), 'openapi.json'),
  ];
  for (const p of candidates) {
    try {
      return JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
    } catch {
      // try next candidate
    }
  }
  return { openapi: '3.0.3', info: { title: 'TinyFish x402 API', version: '1.0.0' }, paths: {} };
}

export function createApp(deps: CreateAppDependencies): CreatedApp {
  const { config } = deps;
  const paymentStore = deps.paymentStore ?? new MemoryPaymentStore();
  const dpopNonceStore = deps.dpopNonceStore ?? new MemoryDPoPNonceStore();
  const rateLimiter =
    deps.rateLimiter ?? new MemoryRateLimiter(config.rateLimitMaxRequests, config.rateLimitWindowMs);

  let signer: QuoteSigner;
  let sellerKeyResolver: SellerKeyResolver;
  let jwks: { keys: unknown[] } | null = null;

  if (deps.signer) {
    signer = deps.signer;
    if ('publicJwk' in signer && signer.publicJwk) {
      const pubJwk = signer.publicJwk as Parameters<typeof jwksDocument>[0];
      jwks = jwksDocument(pubJwk);
      sellerKeyResolver = { type: 'static', publicJwk: pubJwk };
    } else if (config.kmsKeyArn) {
      sellerKeyResolver = { type: 'kms', kmsKeyArn: config.kmsKeyArn, region: config.awsRegion };
    } else {
      throw new Error('Custom signer must expose publicJwk or config.kmsKeyArn must be set');
    }
  } else if (config.signingMode === 'kms') {
    if (!config.kmsKeyArn) {
      throw new Error('KMS_KEY_ARN is required when QUOTE_SIGNING_MODE=kms');
    }
    signer = new KmsQuoteSigner({
      keyArn: config.kmsKeyArn,
      region: config.awsRegion,
      serviceUrl: config.serviceUrl,
    });
    sellerKeyResolver = {
      type: 'kms',
      kmsKeyArn: config.kmsKeyArn,
      region: config.awsRegion,
    };
  } else {
    if (!config.signingKeyPem) {
      throw new Error(
        'Quote signing key missing. Set QUOTE_SIGNING_KEY_PEM, QUOTE_SIGNING_KEY_PEM_BASE64, or QUOTE_SIGNING_KEY_PATH.'
      );
    }
    const localSigner = LocalQuoteSigner.fromPem(config.signingKeyPem, {
      kid: config.signingKeyId,
      serviceUrl: config.serviceUrl,
      password: config.signingKeyPassword,
    });
    signer = localSigner;
    const allKeys = [
      localSigner.publicJwk,
      ...((deps.previousPublicJwks ?? []) as unknown as Array<typeof localSigner.publicJwk>),
    ];
    jwks = jwksDocument(...allKeys);
    sellerKeyResolver = { type: 'static', publicJwk: localSigner.publicJwk };
  }

  const verifier = new AgenticCommerceVerifier({
    sellerKeyResolver,
    ...(config.paymentTokenJwksUrl ? { paymentTokenJwksUrl: config.paymentTokenJwksUrl } : {}),
    ...(config.paymentTokenIssuer ? { paymentTokenIssuer: config.paymentTokenIssuer } : {}),
  });

  const facilitator = new x402Facilitator().register(
    'aws:base',
    new ExactAgenticCommerceFacilitatorScheme({ verifier })
  );

  const resourceServer = registerExactAgenticCommerceServer(
    new x402ResourceServer(new InProcessFacilitatorClient(facilitator)),
    { signer, dpopNonceStore }
  );

  resourceServer.onAfterVerify(createAcceptEachPaymentOnceHook(paymentStore) as never);

  const tinyfishClient: TinyFishClient | null =
    deps.tinyfishClient ??
    (!config.quoteOnlyMode && config.tinyfishApiKey
      ? new HttpTinyFishClient(config.tinyfishApiBaseUrl, config.tinyfishApiKey, config.clientName)
      : null);

  const payments = paymentMiddleware(
    {
      'POST /search': {
        accepts: [
          {
            scheme: 'exact',
            network: 'aws:base',
            payTo: config.productId,
            price: config.searchPriceUsd,
            extra: {
              description: 'TinyFish live web search',
              reference: 'tinyfish-search-v1',
            },
          },
        ],
        description: 'TinyFish live web search',
        mimeType: 'application/json',
      },
      'POST /fetch': {
        accepts: [
          {
            scheme: 'exact',
            network: 'aws:base',
            payTo: config.productId,
            price: config.fetchPriceUsd,
            extra: {
              description: 'TinyFish web page fetch',
              reference: 'tinyfish-fetch-v1',
            },
          },
        ],
        description: 'TinyFish web page fetch',
        mimeType: 'application/json',
      },
    },
    resourceServer
  );

  const app = express();
  // Required behind Vercel, ALB, API Gateway, or any TLS-terminating proxy so
  // req.protocol and Host match the public URL buyers sign in DPoP proofs.
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  // Unpaid metadata & discovery routes
  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      serviceUrl: config.serviceUrl,
      productId: config.productId,
      signingMode: config.signingMode,
      quoteOnlyMode: !tinyfishClient,
      routes: {
        search: { method: 'POST', path: '/search', priceUsd: config.searchPriceUsd },
        fetch: {
          method: 'POST',
          path: '/fetch',
          priceUsd: config.fetchPriceUsd,
          maxUrlsPerRequest: config.maxFetchUrls,
        },
      },
    });
  });

  if (jwks) {
    app.get('/.well-known/jwks.json', (_req: Request, res: Response) => {
      res.set('Cache-Control', 'public, max-age=300');
      res.json(jwks);
    });
  }

  const openApiSpec = loadOpenApiSpec();
  app.get('/openapi.json', (_req: Request, res: Response) => {
    res.json(openApiSpec);
  });

  // Production checklist: unpaid HEAD requests must never execute a paid route.
  app.head('/search', (_req: Request, res: Response) => {
    res.set('Allow', 'POST').sendStatus(405);
  });
  app.head('/fetch', (_req: Request, res: Response) => {
    res.set('Allow', 'POST').sendStatus(405);
  });

  // Production checklist: throttle paid routes before payment verification and upstream forwarding.
  const throttlePaidRoutes = async (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST' || (req.path !== '/search' && req.path !== '/fetch')) {
      next();
      return;
    }
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const rateKey = `${clientIp}:${req.path}`;
    const check = await rateLimiter.check(rateKey);
    res.set('X-RateLimit-Remaining', String(check.remaining));
    if (!check.allowed) {
      res.set('Retry-After', String(check.retryAfterSeconds));
      res.status(429).json({
        error: 'rate_limit_exceeded',
        message: 'Too many requests to paid route. Retry later.',
      });
      return;
    }
    next();
  };

  app.use((req, res, next) => {
    throttlePaidRoutes(req, res, next).catch(next);
  });

  // x402 payment middleware (returns 402 with signed quote when unpaid, verifies payment token + DPoP on retry)
  app.use((req, res, next) => {
    payments(req, res, next).catch(next);
  });

  // Paid route: POST /search
  app.post('/search', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!tinyfishClient) {
        res.status(503).json({
          error: 'forwarding_disabled',
          message: 'Endpoint is running in quote-only preview mode.',
        });
        return;
      }
      const body = (req.body ?? {}) as TinyFishSearchParams;
      if (typeof body.query !== 'string' || body.query.trim().length === 0) {
        res.status(400).json({
          error: 'invalid_request',
          message: 'Request body must include a non-empty "query" string.',
        });
        return;
      }
      const upstream = await tinyfishClient.search(body);
      res.status(upstream.status).json(upstream.body);
    } catch (err) {
      next(err);
    }
  });

  // Paid route: POST /fetch
  app.post('/fetch', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!tinyfishClient) {
        res.status(503).json({
          error: 'forwarding_disabled',
          message: 'Endpoint is running in quote-only preview mode.',
        });
        return;
      }
      const body = (req.body ?? {}) as TinyFishFetchBody;
      if (!Array.isArray(body.urls) || body.urls.length === 0) {
        res.status(400).json({
          error: 'invalid_request',
          message: 'Request body must include a non-empty "urls" array.',
        });
        return;
      }
      if (body.urls.length > config.maxFetchUrls) {
        res.status(400).json({
          error: 'too_many_urls',
          message: `This pay-per-request route accepts up to ${config.maxFetchUrls} URL(s) per request.`,
        });
        return;
      }
      if (!body.urls.every((u) => typeof u === 'string' && u.trim().length > 0)) {
        res.status(400).json({
          error: 'invalid_request',
          message: 'Every entry in "urls" must be a non-empty URL string.',
        });
        return;
      }
      const upstream = await tinyfishClient.fetch(body);
      res.status(upstream.status).json(upstream.body);
    } catch (err) {
      next(err);
    }
  });

  // Error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({ error: 'internal_error', message });
  });

  return { app, jwks, server: resourceServer };
}
