import type { FetchGetContentsParams } from "@tiny-fish/sdk";
import { tool } from "ai";
import { z } from "zod";

import { type TinyFishClientOptions, abortable, lazyClient } from "./client.js";

export interface TinyFishFetchOptions extends TinyFishClientOptions {
  /** Page content format. Default `markdown`. */
  format?: "markdown" | "html";
  /**
   * Most characters of page text to return per page, to keep the model's context small.
   * Longer pages are cut and marked `truncated: true`. Default 20000. Set 0 for no limit.
   */
  maxCharacters?: number;
  /** Accept a cached copy up to this many seconds old. 0 asks for a live fetch. */
  ttl?: number;
  /** Time budget per URL in milliseconds, up to 110000. A slow page fails alone. */
  perUrlTimeoutMs?: number;
  /** Why the pages are being read. Sent with the request for TinyFish's analytics; it does not change the page text. */
  purpose?: string;
}

export interface TinyFishFetchPage {
  url: string;
  finalUrl?: string;
  title?: string;
  description?: string;
  publishedDate?: string;
  text?: string;
  truncated?: boolean;
}

export interface TinyFishFetchFailure {
  url: string;
  /** Error code, such as `page_not_found`, `bot_blocked` or `timeout`. */
  error: string;
}

export interface TinyFishFetchOutput {
  pages: TinyFishFetchPage[];
  errors: TinyFishFetchFailure[];
}

const inputSchema = z.object({
  urls: z.array(z.string().min(1)).min(1).max(10).describe("Up to 10 page URLs to read"),
});

const present = (value: string | null | undefined): string | undefined =>
  value != null && value !== "" ? value : undefined;

/** Cut text to at most `max` UTF-16 code units without splitting a surrogate pair (such as an emoji). */
export const truncate = (text: string, max: number): string => {
  const code = text.charCodeAt(max - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
};

/**
 * Read web pages with TinyFish Fetch. Pages are rendered in a real browser, so JavaScript-heavy
 * sites work, and come back as clean Markdown (or HTML). Failures are reported per URL.
 */
export const tinyfishFetch = (options: TinyFishFetchOptions = {}) => {
  const getClient = lazyClient(options);
  const format = options.format ?? "markdown";
  const maxCharacters = options.maxCharacters ?? 20_000;

  return tool({
    description:
      "Read the full content of web pages with TinyFish. Renders each page in a real browser, including JavaScript-heavy sites, and returns clean text.",
    inputSchema,
    execute: async ({ urls }, { abortSignal }): Promise<TinyFishFetchOutput> => {
      const params: FetchGetContentsParams = { urls, format };
      if (options.ttl !== undefined) params.ttl = options.ttl;
      if (options.perUrlTimeoutMs !== undefined)
        params.per_url_timeout_ms = options.perUrlTimeoutMs;
      if (options.purpose !== undefined) params.purpose = options.purpose;

      const response = await abortable(getClient().fetch.getContents(params), abortSignal);

      const pages = (response.results ?? []).map((result): TinyFishFetchPage => {
        const fullText = typeof result.text === "string" ? result.text : undefined;
        const truncated =
          fullText !== undefined && maxCharacters > 0 && fullText.length > maxCharacters;

        return {
          url: result.url,
          ...(present(result.final_url) ? { finalUrl: result.final_url! } : {}),
          ...(present(result.title) ? { title: result.title! } : {}),
          ...(present(result.description) ? { description: result.description! } : {}),
          ...(present(result.published_date) ? { publishedDate: result.published_date! } : {}),
          ...(fullText !== undefined
            ? { text: truncated ? truncate(fullText, maxCharacters) : fullText }
            : {}),
          ...(truncated ? { truncated: true } : {}),
        };
      });

      const errors = (response.errors ?? []).map((error): TinyFishFetchFailure => ({
        url: error.url,
        error: error.error,
      }));

      return { pages, errors };
    },
  });
};
