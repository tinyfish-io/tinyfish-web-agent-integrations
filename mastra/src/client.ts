import { VERSION } from "./version.js";

export const SEARCH_URL = "https://api.search.tinyfish.ai";
export const FETCH_URL = "https://api.fetch.tinyfish.ai";
export const AGENT_URL = "https://agent.tinyfish.ai/v1/automation/run";
export const BROWSER_URL = "https://api.browser.tinyfish.ai";

/** Lets TinyFish tell traffic from this package apart from raw API calls. */
export const CLIENT_HEADERS = {
  "X-TF-Client-Name": "mastra",
  "X-TF-Client-Version": VERSION,
} as const;

export interface TinyFishClientOptions {
  /** TinyFish API key. Defaults to the TINYFISH_API_KEY environment variable. */
  apiKey?: string;
  /** Custom fetch, for tests or proxies. Defaults to the global fetch. */
  fetch?: typeof globalThis.fetch;
}

export class TinyFishApiError extends Error {
  constructor(
    readonly service: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(`TinyFish ${service} error ${status}: ${body.slice(0, 300)}`);
    this.name = "TinyFishApiError";
  }
}

export interface TinyFishClient {
  request<T>(service: string, url: string, init: RequestInit & { timeoutMs?: number }): Promise<T>;
}

export function createClient(options: TinyFishClientOptions = {}): TinyFishClient {
  const doFetch = options.fetch ?? globalThis.fetch;
  return {
    async request<T>(service: string, url: string, init: RequestInit & { timeoutMs?: number }) {
      const apiKey = options.apiKey ?? process.env.TINYFISH_API_KEY;
      if (!apiKey) {
        throw new Error(
          "TinyFish API key missing: pass `apiKey` or set TINYFISH_API_KEY (create one at https://agent.tinyfish.ai/api-keys).",
        );
      }
      const { timeoutMs, ...rest } = init;
      const signals = [rest.signal, timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined].filter(
        (signal): signal is AbortSignal => signal != null,
      );
      const headers = new Headers({ "X-API-Key": apiKey, "Content-Type": "application/json", ...CLIENT_HEADERS });
      new Headers(rest.headers).forEach((value, key) => headers.set(key, value));
      const response = await doFetch(url, {
        ...rest,
        headers,
        signal: signals.length > 1 ? AbortSignal.any(signals) : signals[0],
      });
      if (!response.ok) {
        throw new TinyFishApiError(service, response.status, await response.text());
      }
      return (response.status === 204 ? undefined : await response.json()) as T;
    },
  };
}
