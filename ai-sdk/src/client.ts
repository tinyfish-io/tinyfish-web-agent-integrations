import { TinyFish } from "@tiny-fish/sdk";

import { VERSION } from "./version.js";

export interface TinyFishClientOptions {
  /** TinyFish API key. Defaults to the `TINYFISH_API_KEY` environment variable. */
  apiKey?: string;
  /** An existing TinyFish client to reuse instead of creating one. */
  client?: TinyFish;
}

export const CLIENT_NAME = "ai-sdk";

/**
 * Tag requests for attribution. The SDK reads `TF_CLIENT_NAME` and `TF_CLIENT_VERSION` on each
 * request and sends them as `X-TF-Client-Name` / `X-TF-Client-Version`. Values already set win.
 */
const tagRequests = (): void => {
  const env = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env;
  if (!env) return;
  env.TF_CLIENT_NAME ??= CLIENT_NAME;
  env.TF_CLIENT_VERSION ??= VERSION;
};

/**
 * Returns a getter that creates the client on first use, so building the tools (for example at
 * module scope in a Next.js route) never needs the API key; only running them does.
 */
export const lazyClient = (
  options: TinyFishClientOptions,
): (() => TinyFish) => {
  let client: TinyFish | undefined = options.client;
  return () => {
    tagRequests();
    client ??= new TinyFish(options.apiKey ? { apiKey: options.apiKey } : {});
    return client;
  };
};
