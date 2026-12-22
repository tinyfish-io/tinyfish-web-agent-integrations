import { TinyFish } from "@tiny-fish/sdk";

import { VERSION } from "./version.js";

export interface TinyFishClientOptions {
  /** TinyFish API key. Defaults to the `TINYFISH_API_KEY` environment variable. */
  apiKey?: string;
  /** An existing TinyFish client to reuse instead of creating one. */
  client?: TinyFish;
  /** Most time one request may take, in milliseconds, retries included. Default 120000. */
  timeoutMs?: number;
}

export const CLIENT_NAME = "langchain-js";

/**
 * Tags this client's requests with `X-TF-Client-Name` / `X-TF-Client-Version`. The SDK otherwise
 * reads those from `process.env`, which would tag every TinyFish client in the process.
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

/** Creates the client on first use, so building a tool never needs the API key. */
export const lazyClient = (options: TinyFishClientOptions): (() => TinyFish) => {
  let client: TinyFish | undefined = options.client;
  return () => {
    client ??= new TaggedTinyFish({
      ...(options.apiKey ? { apiKey: options.apiKey } : {}),
      timeout: options.timeoutMs ?? 120_000,
    });
    return client;
  };
};

/**
 * Runs `request`, or rejects as soon as `signal` aborts. The SDK takes no per-call signal, so a
 * request already sent may still finish in the background.
 */
export const abortable = <T>(
  request: () => Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T> => {
  if (!signal) return request();
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    request()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
};
