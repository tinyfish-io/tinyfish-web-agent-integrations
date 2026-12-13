import { TinyFish } from "@tiny-fish/sdk";

import { VERSION } from "./version.js";

export interface TinyFishClientOptions {
  /** TinyFish API key. Defaults to the `TINYFISH_API_KEY` environment variable. */
  apiKey?: string;
  /** An existing TinyFish client to reuse instead of creating one. */
  client?: TinyFish;
  /**
   * Most time one request may take, in milliseconds, retries included. Default 120000. Ignored
   * when you pass your own `client`.
   */
  timeoutMs?: number;
}

export const CLIENT_NAME = "ai-sdk";

export const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * Tags this client's requests for attribution with `X-TF-Client-Name` / `X-TF-Client-Version`.
 * The SDK otherwise reads those from `process.env`, which would tag every TinyFish client in the
 * process, so the headers are set on this client only.
 */
class TaggedTinyFish extends TinyFish {
  protected override _buildHeaders(): Record<string, string> {
    return {
      ...super._buildHeaders(),
      "X-TF-Client-Name": CLIENT_NAME,
      "X-TF-Client-Version": VERSION,
    };
  }
}

/**
 * Returns a getter that creates the client on first use, so building the tools (for example at
 * module scope in a Next.js route) never needs the API key; only running them does.
 */
export const lazyClient = (
  options: TinyFishClientOptions & {
    /** Retries on 408, 429, 5xx and connection errors. Omit for the SDK default (2). */
    maxRetries?: number;
  },
): (() => TinyFish) => {
  let client: TinyFish | undefined = options.client;
  return () => {
    client ??= new TaggedTinyFish({
      ...(options.apiKey ? { apiKey: options.apiKey } : {}),
      timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
    });
    return client;
  };
};

/**
 * Settles with `promise`, or rejects as soon as `signal` aborts. The SDK takes no per-call signal,
 * so an aborted request may still finish in the background, but the tool call returns at once.
 */
export const abortable = <T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> => {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
};
