import { TinyFish } from "@tiny-fish/sdk";

export interface TinyFishClientOptions {
  /** TinyFish API key. Defaults to the `TINYFISH_API_KEY` environment variable. */
  apiKey?: string;
  /** An existing TinyFish client to reuse instead of creating one. */
  client?: TinyFish;
}

export const getClient = (options: TinyFishClientOptions): TinyFish =>
  options.client ?? new TinyFish(options.apiKey ? { apiKey: options.apiKey } : {});
