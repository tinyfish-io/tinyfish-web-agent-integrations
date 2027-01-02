import type { DPoPNonceStore } from '@aws/fiat-extension-for-x402';

/**
 * Store used to enforce single-use payment tokens (prevent payment replay).
 *
 * Production deployments running more than one instance MUST replace
 * MemoryPaymentStore with an atomic shared store (for example Upstash Redis
 * using SET key 1 EX ttl NX, or DynamoDB PutItem with attribute_not_exists).
 */
export interface PaymentStore {
  /**
   * Atomically claim a payment_id until expiresAt (Unix timestamp in seconds).
   * Returns true if newly claimed, false if already claimed and not expired.
   */
  claim(paymentId: string, expiresAt: number): Promise<boolean>;
}

/**
 * Single-instance in-memory PaymentStore for local development and tests.
 */
export class MemoryPaymentStore implements PaymentStore {
  private readonly seen = new Map<string, number>();

  async claim(paymentId: string, expiresAt: number): Promise<boolean> {
    const now = Date.now() / 1000;
    for (const [id, exp] of this.seen) {
      if (exp <= now) {
        this.seen.delete(id);
      }
    }
    if (this.seen.has(paymentId)) {
      return false;
    }
    this.seen.set(paymentId, expiresAt);
    return true;
  }
}

/**
 * Single-instance in-memory DPoPNonceStore for local development and tests.
 *
 * Production deployments with multiple instances MUST use an atomic shared
 * store (for example Redis SET dpop:<jti> 1 EX 71 NX inside has()).
 */
export class MemoryDPoPNonceStore implements DPoPNonceStore {
  private readonly seen = new Map<string, number>();

  private prune(nowSeconds: number): void {
    for (const [id, exp] of this.seen) {
      if (exp <= nowSeconds) {
        this.seen.delete(id);
      }
    }
  }

  has(jti: string): boolean {
    const now = Date.now() / 1000;
    this.prune(now);
    const exp = this.seen.get(jti);
    return exp !== undefined && exp > now;
  }

  add(jti: string, expiresAt: number): void {
    const now = Date.now() / 1000;
    this.prune(now);
    this.seen.set(jti, expiresAt);
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Pluggable rate limiter for paid routes.
 *
 * Production deployments with multiple instances should back this with a
 * shared store such as Upstash Redis or API Gateway / WAF throttling.
 */
export interface RateLimiter {
  check(key: string): Promise<RateLimitResult>;
}

export class MemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAtMs: number }>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number
  ) {}

  async check(key: string): Promise<RateLimitResult> {
    const now = Date.now();
    const existing = this.buckets.get(key);

    if (!existing || existing.resetAtMs <= now) {
      this.buckets.set(key, { count: 1, resetAtMs: now + this.windowMs });
      return {
        allowed: true,
        remaining: Math.max(0, this.maxRequests - 1),
        retryAfterSeconds: 0,
      };
    }

    if (existing.count >= this.maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - existing.count),
      retryAfterSeconds: 0,
    };
  }
}
