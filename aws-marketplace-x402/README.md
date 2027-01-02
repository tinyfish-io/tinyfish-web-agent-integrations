# TinyFish AWS Marketplace Agentic Commerce (x402) Endpoint

Prototype TypeScript seller endpoint for offering TinyFish live web search and page fetch on AWS Marketplace using Agentic Commerce (pay-per-request fiat billing via the x402 protocol).

Built on the official AWS Marketplace seller SDK (`@aws/fiat-extension-for-x402`) with `@x402/core` and `@x402/express`.

## How It Works

1. An AI agent sends `POST /search` or `POST /fetch` without payment.
2. The endpoint returns HTTP `402 Payment Required` with a signed x402 quote (`PAYMENT-REQUIRED` header) containing:
   - `scheme: "exact"`, `network: "aws:base"`
   - `aud`: `aws:marketplace`
   - `iss`: your registered `SERVICE_URL`
   - `settlement.product_id`: your AWS Marketplace Product ID (`prod-...`)
   - `price`: USD amount (defaults: `$0.005` for `/search`, `$0.001` for `/fetch`)
   - Short expiry (300 seconds default)
   - Signed with an EC P-256 (`ES256`) key (JWKS or AWS KMS)
3. The buyer agent pays the quote through Amazon Bedrock AgentCore payments and receives a payment token signed by AWS Marketplace.
4. The buyer agent retries the request with `PAYMENT-SIGNATURE` and `DPoP` headers.
5. The endpoint verifies the payment token and DPoP proof in-process, enforces single-use payment IDs and DPoP nonces, forwards the call to TinyFish (`https://agent.tinyfish.ai`) with `X-API-Key` and `X-TF-Client-Name: aws-marketplace-x402`, and returns the result with a `PAYMENT-RESPONSE` header.

Need a TinyFish API key for upstream forwarding or direct access? Get one at [TinyFish API Keys](https://agent.tinyfish.ai/api-keys?utm_source=aws-marketplace-x402&utm_medium=integration).

## Routes

| Method & Path | Paid | Default Price (USD) | Description |
|---|---|---|---|
| `GET /.well-known/jwks.json` | No | Free | Serves the EC P-256 public JWKS for quote verification (under 5 KB, no redirects) |
| `GET /health` | No | Free | Health check and current route/mode metadata |
| `GET /openapi.json` | No | Free | OpenAPI 3.0.3 spec for the x402 product |
| `POST /search` | Yes | `$0.005` | Live web search forwarded to `GET https://agent.tinyfish.ai/v1/search` |
| `POST /fetch` | Yes | `$0.001` | Web page fetch (1 URL per request by default) forwarded to `POST https://agent.tinyfish.ai/v1/fetch` |
| `HEAD /search`, `HEAD /fetch` | Refused | 405 | Explicitly rejected per AWS production checklist so unpaid `HEAD` never executes a paid route |

## Local Setup and Testing

Requires Node.js >= 20.19.

```bash
cd aws-marketplace-x402
npm install

# Generate a local EC P-256 dev keypair (gitignored; never commit private keys)
npm run keygen:dev

# Typecheck, build, and run unit + integration tests
npm run typecheck
npm run build
npm test
```

### Live Local Forwarding Test

Runs the full 402 -> signed payment token + DPoP proof -> retry flow against a local mock Marketplace JWKS and forwards a real search and real fetch to `https://agent.tinyfish.ai`:

```bash
TINYFISH_API_KEY=<your-key> npm run test:live
```

### Running Locally

Copy `.env.example` to `.env` and configure your values:

```bash
cp .env.example .env
npm run dev
```

### Safe Quote-Only Preview Mode

Set `QUOTE_ONLY_MODE=1` (or leave `TINYFISH_API_KEY` unset) to deploy a public preview that serves `/.well-known/jwks.json`, `/health`, `/openapi.json`, and signed HTTP `402` quotes on `POST /search` and `POST /fetch`, while refusing to forward paid calls (`503 forwarding_disabled`). This prevents giving away free TinyFish usage before the Marketplace product is created.

## Production Checklist

Before switching an AWS Marketplace Agentic Commerce listing from Limited to Public visibility:

1. **Shared payment replay store**: Replace `MemoryPaymentStore` in `src/stores.ts` with an atomic shared store across all instances (for example Upstash Redis `SET payment:<id> 1 EX <ttl> NX` or DynamoDB conditional `PutItem`).
2. **Shared DPoP nonce store**: Replace `MemoryDPoPNonceStore` with an atomic shared store that records `jti` inside `has()` for at least 71 seconds.
3. **Shared rate limiting**: Back `RateLimiter` with a shared store (or API Gateway / WAF throttling) on `POST /search` and `POST /fetch`.
4. **Key custody**:
   - **JWKS mode**: Load the EC P-256 PEM from a secrets manager or mounted secret file, never from git. Serve `/.well-known/jwks.json` directly over HTTPS with no redirects.
   - **KMS mode**: Set `QUOTE_SIGNING_MODE=kms` with an `ECC_NIST_P256` key in `us-east-1`. Grant the endpoint's IAM role `kms:Sign` and `kms:GetPublicKey` on the key ARN (`key/<id>`, not the alias ARN), and grant AWS Marketplace's assumed role `kms:GetPublicKey` only.
5. **Exact public URL**: `SERVICE_URL` must match the exact HTTPS endpoint URL registered in AWS Partner Central. Keep `trust proxy` enabled behind TLS-terminating proxies so DPoP `htu` checks match.
6. **Dedicated TinyFish API key**: Provision a dedicated TinyFish API key for AWS Marketplace traffic and keep `TINYFISH_CLIENT_NAME=aws-marketplace-x402` for PostHog attribution.
