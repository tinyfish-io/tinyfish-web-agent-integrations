import type { FetchGetContentsParams } from "@tiny-fish/sdk";
import { tool } from "ai";
import { z } from "zod";

import { type TinyFishClientOptions, getClient } from "./client.js";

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
  /** Why the pages are being read. Helps TinyFish tailor extraction. */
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
  highlights?: string[];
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
  query: z
    .string()
    .optional()
    .describe(
      "Optional question. When set, each page also returns the passages most relevant to it as highlights",
    ),
});

const present = (value: string | null | undefined): string | undefined =>
  value != null && value !== "" ? value : undefined;

/**
 * Read web pages with TinyFish Fetch. Pages are rendered in a real browser, so JavaScript-heavy
 * sites work, and come back as clean Markdown (or HTML). Failures are reported per URL.
 */
export const tinyfishFetch = (options: TinyFishFetchOptions = {}) => {
  const client = getClient(options);
  const format = options.format ?? "markdown";
  const maxCharacters = options.maxCharacters ?? 20_000;

  return tool({
    description:
      "Read the full content of web pages with TinyFish. Renders each page in a real browser, including JavaScript-heavy sites, and returns clean text. Pass a query to also get the most relevant passages.",
    inputSchema,
    execute: async ({ urls, query }): Promise<TinyFishFetchOutput> => {
      const params: FetchGetContentsParams = { urls, format };
      if (options.ttl !== undefined) params.ttl = options.ttl;
      if (options.perUrlTimeoutMs !== undefined)
        params.per_url_timeout_ms = options.perUrlTimeoutMs;
      if (options.purpose !== undefined) params.purpose = options.purpose;
      if (query && format === "markdown") params.highlights = { query };

      const response = await client.fetch.getContents(params);

      const pages = (response.results ?? []).map((result): TinyFishFetchPage => {
        const fullText = typeof result.text === "string" ? result.text : undefined;
        const truncated =
          fullText !== undefined && maxCharacters > 0 && fullText.length > maxCharacters;
        const highlights =
          "highlights" in result && Array.isArray(result.highlights)
            ? [...result.highlights].sort((a, b) => a.rank - b.rank).map((h) => h.text)
            : undefined;

        return {
          url: result.url,
          ...(present(result.final_url) ? { finalUrl: result.final_url! } : {}),
          ...(present(result.title) ? { title: result.title! } : {}),
          ...(present(result.description) ? { description: result.description! } : {}),
          ...(present(result.published_date) ? { publishedDate: result.published_date! } : {}),
          ...(fullText !== undefined
            ? { text: truncated ? fullText.slice(0, maxCharacters) : fullText }
            : {}),
          ...(truncated ? { truncated: true } : {}),
          ...(highlights && highlights.length > 0 ? { highlights } : {}),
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
