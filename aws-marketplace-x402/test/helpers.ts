import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { SignJWT, exportJWK, type JWK } from 'jose';
import { PAYMENT_TOKEN_ISSUER } from '@aws/fiat-extension-for-x402';

export interface MockMarketplaceIssuer {
  jwksUrl: string;
  issuer: string;
  close(): Promise<void>;
  signPaymentToken(opts: {
    quoteToken: string;
    audience: string;
    paymentId?: string;
    subject?: string;
    dpopJkt?: string;
    ttlSeconds?: number;
  }): Promise<{ paymentToken: string; paymentId: string }>;
}

export async function startMockMarketplaceIssuer(): Promise<MockMarketplaceIssuer> {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pubJwk = await exportJWK(publicKey);
  const kid = 'mock-awsmp-key-1';
  const jwks = {
    keys: [
      {
        ...pubJwk,
        kid,
        alg: 'ES256',
        use: 'sig',
      },
    ],
  };

  const srv: Server = createServer((req, res) => {
    if (req.url === '/.well-known/jwks.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(jwks));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind mock JWKS server');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    jwksUrl: baseUrl,
    issuer: PAYMENT_TOKEN_ISSUER,
    close: () => new Promise<void>((resolve, reject) => srv.close((e) => (e ? reject(e) : resolve()))),
    async signPaymentToken(opts) {
      const paymentId = opts.paymentId ?? `awsmp-${randomUUID()}`;
      const now = Math.floor(Date.now() / 1000);
      const claims: Record<string, unknown> = {
        payment_id: paymentId,
        quote_token: opts.quoteToken,
      };
      if (opts.dpopJkt) {
        claims.cnf = { jkt: opts.dpopJkt };
      }
      const paymentToken = await new SignJWT(claims)
        .setProtectedHeader({ alg: 'ES256', kid, typ: 'JWT' })
        .setIssuer(PAYMENT_TOKEN_ISSUER)
        .setSubject(opts.subject ?? 'aws-buyer-account-123456789012')
        .setAudience(opts.audience)
        .setIssuedAt(now)
        .setExpirationTime(now + (opts.ttlSeconds ?? 300))
        .sign(privateKey);
      return { paymentToken, paymentId };
    },
  };
}

export async function createBuyerDpopKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = (await exportJWK(publicKey)) as JWK;
  // RFC 7638 thumbprint for EC key: canonical JSON {crv,kty,x,y}
  const canonical = JSON.stringify({
    crv: jwk.crv,
    kty: jwk.kty,
    x: jwk.x,
    y: jwk.y,
  });
  const jkt = createHash('sha256').update(canonical).digest('base64url');

  async function signProof(opts: { method: string; url: string; paymentToken: string; jti?: string }) {
    const ath = createHash('sha256').update(opts.paymentToken).digest('base64url');
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
      htm: opts.method.toUpperCase(),
      htu: opts.url,
      ath,
    })
      .setProtectedHeader({ alg: 'ES256', typ: 'dpop+jwt', jwk })
      .setJti(opts.jti ?? randomUUID())
      .setIssuedAt(now)
      .sign(privateKey);
  }

  return { jwk, jkt, signProof };
}

export function decodePaymentRequiredHeader(headerValue: string): {
  x402Version: number;
  error?: string;
  resource?: { url: string; description?: string };
  accepts: Array<{
    scheme: string;
    network: string;
    asset: string;
    amount: string;
    payTo: string;
    extra?: { quoteToken?: string; [k: string]: unknown };
  }>;
} {
  return JSON.parse(Buffer.from(headerValue, 'base64').toString('utf8'));
}

export function buildPaymentSignatureHeader(opts: {
  accepted: Record<string, unknown>;
  resource: Record<string, unknown>;
  paymentToken: string;
  paymentId: string;
}): string {
  const payload = {
    x402Version: 2,
    resource: opts.resource,
    accepted: opts.accepted,
    payload: {
      paymentToken: opts.paymentToken,
      paymentId: opts.paymentId,
    },
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

export function generateTestEcPem(): string {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}
