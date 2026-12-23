import { type SearchQueryParams, searchQueryParamsSchema } from "@tiny-fish/sdk";
import { tool } from "ai";
import { z } from "zod";

import { type TinyFishClientOptions, abortable, lazyClient } from "./client.js";
import { truncate } from "./fetch.js";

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
  /**
   * Also read each result's page and return its text, so the model does not need a separate fetch.
   * `true` uses the default fetch settings; an object is sent as the fetch configuration, such as
   * `{ format: "html" }`. Unset (the default) or `false`: off, and the model is not offered the
   * input. `true` or an object: on, and the model can turn it off for one call.
   */
  fetchPageContent?: boolean | TinyFishSearchFetchConfig;
  /**
   * Most characters of page text to return per result when page content is fetched. Longer pages
   * are cut and marked `truncated: true`. Default 20000. Set 0 for no limit.
   */
  maxCharacters?: number;
}

/** Fetch configuration sent with a search, JSON-encoded. At most 256 characters once encoded. */
export type TinyFishSearchFetchConfig = Record<string, unknown>;

/** A result's page content, present when page content was fetched and the page could be read. */
export interface TinyFishSearchPageContent {
  finalUrl?: string;
  title?: string;
  description?: string;
  author?: string;
  publishedDate?: string;
  language?: string;
  text?: string;
  truncated?: boolean;
}

export interface TinyFishSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  siteName: string;
  date?: string;
  /** The page's content, when page content was fetched and the page could be read. */
  fetch?: TinyFishSearchPageContent;
  /** Why the page could not be read, as TinyFish returned it, such as `{ error, status }`. */
  fetchError?: unknown;
}

export interface TinyFishSearchOutput {
  query: string;
  results: TinyFishSearchResultItem[];
  /** TinyFish request id, when the response has one. Include it when reporting failed fetches. */
  requestId?: string;
}

/** The Search API's limit on the JSON-encoded `fetch` parameter. */
export const MAX_FETCH_CONFIG_LENGTH = 256;

/** JSON-encode the fetch setting for the query string, or throw if the API would reject it. */
export const encodeFetchConfig = (
  value: boolean | TinyFishSearchFetchConfig,
): string | undefined => {
  if (value === false) return undefined;
  if (value === true) return "{}";
  // Only a plain object literal: a Date, Map, class instance or anything with toJSON would encode
  // as something other than the object it looks like (a string, {}, an array)
  const proto =
    value === null || typeof value !== "object" ? undefined : Object.getPrototypeOf(value);
  if (
    proto === undefined ||
    (proto !== Object.prototype && proto !== null) ||
    typeof (value as { toJSON?: unknown }).toJSON === "function"
  ) {
    throw new TypeError("fetchPageContent must be true, false or a plain object");
  }
  let encoded: string;
  try {
    encoded = JSON.stringify(value);
  } catch (error) {
    throw new TypeError(`fetchPageContent could not be JSON-encoded: ${String(error)}`);
  }
  if (typeof encoded !== "string" || !encoded.startsWith("{")) {
    throw new TypeError("fetchPageContent must JSON-encode to an object");
  }
  if (encoded.length > MAX_FETCH_CONFIG_LENGTH) {
    throw new RangeError(
      `fetchPageContent is ${encoded.length} characters once JSON-encoded; TinyFish Search accepts at most ${MAX_FETCH_CONFIG_LENGTH}`,
    );
  }
  return encoded;
};

/** Raw search result fields this tool reads. The SDK's typed `search.query` drops `fetch`. */
interface RawSearchResult {
  title: string;
  url: string;
  snippet: string;
  site_name: string;
  date?: string;
  fetch?: Record<string, unknown> | null;
  fetch_error?: unknown;
}

interface RawSearchResponse {
  query: string;
  results: RawSearchResult[];
  request_id?: string;
}

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

const pageContent = (
  raw: Record<string, unknown>,
  maxCharacters: number,
): TinyFishSearchPageContent => {
  // With `{ format: "json" }` the text is an object; return it as JSON text so the cap applies
  const fullText =
    raw.text == null || typeof raw.text === "string"
      ? (raw.text ?? undefined)
      : JSON.stringify(raw.text);
  const truncated = fullText !== undefined && maxCharacters > 0 && fullText.length > maxCharacters;
  const fields = {
    finalUrl: text(raw.final_url),
    title: text(raw.title),
    description: text(raw.description),
    author: text(raw.author),
    publishedDate: text(raw.published_date),
    language: text(raw.language),
  };
  return {
    ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
    ...(fullText !== undefined
      ? { text: truncated ? truncate(fullText, maxCharacters) : fullText }
      : {}),
    ...(truncated ? { truncated: true } : {}),
  };
};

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
  fetchPageContent: z
    .boolean()
    .optional()
    .describe(
      "Also return each result's page text, so no separate fetch is needed. Slower; use it when snippets are not enough",
    ),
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
  const maxCharacters = options.maxCharacters ?? 20_000;
  // Checked here so a bad developer setting fails when the tool is built, not mid-conversation
  if (!Number.isInteger(maxCharacters) || maxCharacters < 0) {
    throw new RangeError("maxCharacters must be a whole number, 0 or greater");
  }
  const developerFetch =
    options.fetchPageContent === undefined
      ? undefined
      : encodeFetchConfig(options.fetchPageContent);
  const configuredFetch = typeof options.fetchPageContent === "object" ? developerFetch : undefined;
  // Opt-in: unless the developer turns it on, the model is not offered the input
  const fetchLocked = options.fetchPageContent === undefined || options.fetchPageContent === false;

  return tool({
    description: fetchLocked
      ? "Search the web for current information with TinyFish. Returns ranked results with title, URL, snippet and publish date. Use the tinyfishFetch tool to read a result in full."
      : "Search the web for current information with TinyFish. Returns ranked results with title, URL, snippet and publish date. Set fetchPageContent to also get each result's page text, or use the tinyfishFetch tool to read chosen results in full.",
    // Same runtime shape without the field; zod drops it if a model sends it anyway
    inputSchema: fetchLocked
      ? (inputSchema.omit({ fetchPageContent: true }) as unknown as typeof inputSchema)
      : inputSchema,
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

      // The model's choice wins for this call; turning it on keeps the developer's configuration
      const fetchParam = fetchLocked
        ? undefined
        : input.fetchPageContent === undefined
          ? developerFetch
          : input.fetchPageContent
            ? (configuredFetch ?? "{}")
            : undefined;

      const client = getClient();
      // Without page content the request is exactly what it was before. With it, the SDK's typed
      // search.query cannot be used: it rejects `fetch` and drops `fetch` from results. The same
      // client sends the request, so headers, timeout and retries are unchanged.
      const response: RawSearchResponse =
        fetchParam === undefined
          ? await abortable(client.search.query(params), abortSignal)
          : await abortable(
              client.get<RawSearchResponse>(client.productUrl("search"), {
                params: { ...searchQueryParamsSchema.parse(params), fetch: fetchParam },
              }),
              abortSignal,
            );

      return {
        query: response.query,
        results: (response.results ?? []).slice(0, maxResults).map((result) => ({
          title: result.title,
          url: result.url,
          snippet: result.snippet,
          siteName: result.site_name,
          ...(result.date ? { date: result.date } : {}),
          ...(result.fetch && typeof result.fetch === "object"
            ? { fetch: pageContent(result.fetch, maxCharacters) }
            : {}),
          ...(result.fetch_error != null ? { fetchError: result.fetch_error } : {}),
        })),
        ...(fetchParam !== undefined && typeof response.request_id === "string"
          ? { requestId: response.request_id }
          : {}),
      };
    },
  });
};
