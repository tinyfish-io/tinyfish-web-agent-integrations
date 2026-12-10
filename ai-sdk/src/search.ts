import type { SearchQueryParams } from "@tiny-fish/sdk";
import { tool } from "ai";
import { z } from "zod";

import { type TinyFishClientOptions, abortable, lazyClient } from "./client.js";

const RECENCY_MINUTES = { day: 1440, week: 10_080, month: 43_200, year: 525_600 } as const;

export type TinyFishTimeRange = keyof typeof RECENCY_MINUTES;
export type TinyFishDomainType = "web" | "news" | "research_paper";

export interface TinyFishSearchOptions extends TinyFishClientOptions {
  /** Most results to return to the model, 1 to 10. Default 10. */
  maxResults?: number;
  /** Default country code for results, such as `US` or `GB`. The model can override it. */
  location?: string;
  /** Language code for results, such as `en`. */
  language?: string;
  /** Default result type. The model can override it. Default `web`. */
  domainType?: TinyFishDomainType;
  /** Only return results from these domains. The model cannot widen this list. */
  includeDomains?: string[];
  /** Never return results from these domains. Combined with any the model adds. */
  excludeDomains?: string[];
  /** Why the search is being run. Helps TinyFish tailor results. */
  purpose?: string;
}

export interface TinyFishSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  siteName: string;
  date?: string;
}

export interface TinyFishSearchOutput {
  query: string;
  results: TinyFishSearchResultItem[];
}

const joinDomains = (domains: string[] | undefined): string | undefined =>
  domains && domains.length > 0 ? domains.join(",") : undefined;

const inputSchema = z.object({
  query: z.string().min(1).describe("What to search the web for"),
  timeRange: z
    .enum(["day", "week", "month", "year"])
    .optional()
    .describe("Only return results published within this period. Not used with 'research_paper'"),
  domainType: z
    .enum(["web", "news", "research_paper"])
    .optional()
    .describe("'web' for general results, 'news' for news articles, 'research_paper' for papers"),
  location: z
    .string()
    .length(2)
    .optional()
    .describe("Two-letter country code to localize results, such as 'US' or 'DE'"),
  includeDomains: z
    .array(z.string())
    .optional()
    .describe("Only return results from these domains, such as ['github.com']"),
  excludeDomains: z
    .array(z.string())
    .optional()
    .describe("Never return results from these domains"),
  page: z.number().int().min(0).max(10).optional().describe("Result page, starting at 0"),
});

/**
 * Search the live web with TinyFish Search. Returns ranked results with titles, URLs and snippets.
 * Pair it with `tinyfishFetch` to read the full pages.
 */
export const tinyfishSearch = (options: TinyFishSearchOptions = {}) => {
  const getClient = lazyClient(options);
  const requested = options.maxResults ?? 10;
  // NaN, Infinity or a fraction would otherwise reach slice() and return no results or a fraction
  const maxResults = Number.isFinite(requested)
    ? Math.min(Math.max(Math.floor(requested), 1), 10)
    : 10;

  return tool({
    description:
      "Search the web for current information with TinyFish. Returns ranked results with title, URL, snippet and publish date. Use the tinyfishFetch tool to read a result in full.",
    inputSchema,
    execute: async (input, { abortSignal }): Promise<TinyFishSearchOutput> => {
      const location = input.location ?? options.location;
      const domainType = input.domainType ?? options.domainType;
      const params: SearchQueryParams = {
        query: input.query,
        domain_type: domainType,
        exclude_domains: joinDomains([
          ...(options.excludeDomains ?? []),
          ...(input.excludeDomains ?? []),
        ]),
        // A developer allow-list always wins, so the model cannot search outside it
        include_domains: joinDomains(options.includeDomains ?? input.includeDomains),
        language: options.language,
        location: location?.toUpperCase(),
        page: input.page,
        purpose: options.purpose,
        // The API rejects date and recency filters for papers (400), so the range is dropped there
        recency_minutes:
          input.timeRange && domainType !== "research_paper"
            ? RECENCY_MINUTES[input.timeRange]
            : undefined,
      };

      for (const key of Object.keys(params) as (keyof SearchQueryParams)[]) {
        if (params[key] === undefined) delete params[key];
      }

      const response = await abortable(getClient().search.query(params), abortSignal);

      return {
        query: response.query,
        results: response.results.slice(0, maxResults).map((result) => ({
          title: result.title,
          url: result.url,
          snippet: result.snippet,
          siteName: result.site_name,
          ...(result.date ? { date: result.date } : {}),
        })),
      };
    },
  });
};
