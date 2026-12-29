import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { AGENT_URL, FETCH_URL, SEARCH_URL, TinyFishApiError, createClient } from "./client.js";
import type { TinyFishClientOptions } from "./client.js";

/** True for an absolute http(s) URL with a host, written out in full. */
function isHttpUrl(value: string): boolean {
  // new URL() repairs "https:example.com", "https:/example.com" and padded input, but the string
  // is sent as written, so it must already start with the scheme and "//" and hold no whitespace.
  if (!/^https?:\/\/[^\s/\\?#]/i.test(value) || /\s/.test(value)) return false;
  try {
    const { protocol, hostname } = new URL(value);
    return (protocol === "http:" || protocol === "https:") && hostname !== "";
  } catch {
    return false;
  }
}

// Not z.string().url(): that accepts file: and javascript: URLs, and emits `format: "uri"`, which
// Mastra strips only for the providers it has a schema layer for.
const httpUrl = z.string().refine(isHttpUrl, "Must be a full http:// or https:// URL");

const searchInput = z.object({
  query: z.string().min(1).max(2000).describe("The search query."),
  domainType: z
    .enum(["web", "news", "research_paper"])
    .optional()
    .describe(
      '"web" (default), "news" for news articles, or "research_paper" for academic papers. ' +
        "Date and recency filters do not apply to research_paper.",
    ),
  location: z.string().optional().describe('Country code for geo-targeted results, e.g. "US" or "DE".'),
  language: z.string().optional().describe('Language code for results, e.g. "en" or "de".'),
  includeDomains: z.array(z.string()).optional().describe("Only return results from these domains."),
  excludeDomains: z.array(z.string()).optional().describe("Never return results from these domains."),
  recencyMinutes: z
    .number()
    .int()
    .min(1)
    .max(5256000)
    .optional()
    .describe("Only results from the past N minutes. Do not combine with afterDate or beforeDate."),
  afterDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Only results after this date (YYYY-MM-DD)."),
  beforeDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Only results before this date (YYYY-MM-DD)."),
  page: z.number().int().min(0).max(10).optional().describe("Result page, starting from 0."),
  fetchPageContent: z
    .boolean()
    .optional()
    .describe(
      "Also return each result's page text (under fetch, or fetch_error if the page could not be read), " +
        "so no separate fetch is needed. Slower; use it when snippets are not enough.",
    ),
});

const searchResult = z
  .object({
    position: z.number().optional(),
    title: z.string().optional(),
    url: z.string(),
    snippet: z.string().optional(),
    site_name: z.string().optional(),
    date: z.string().optional(),
    publisher: z.string().optional(),
    fetch: z.record(z.string(), z.unknown()).nullable().optional(),
    fetch_error: z.unknown().optional(),
  })
  .passthrough();

/** Fetch configuration sent with a search, JSON-encoded. At most 256 characters once encoded. */
export type TinyFishSearchFetchConfig = Record<string, unknown>;

export interface TinyFishSearchToolOptions extends TinyFishClientOptions {
  /**
   * Also read each result's page and return it under `fetch` (or `fetch_error`). `true` uses the
   * default fetch settings; an object is sent as the fetch configuration, such as
   * `{ format: "html" }`. Unset (the default) or `false`: off, and the model is not offered the
   * input. `true` or an object: on, and the model can turn it off for one call.
   */
  fetchPageContent?: boolean | TinyFishSearchFetchConfig;
  /** Truncate each result's page text to this many characters. Default 20000; `null` keeps full pages. */
  maxContentLength?: number | null;
}

/** The Search API's limit on the JSON-encoded `fetch` parameter. */
export const MAX_FETCH_CONFIG_LENGTH = 256;

/** JSON-encode the fetch setting for the query string, or throw if the API would reject it. */
export function encodeFetchConfig(value: boolean | TinyFishSearchFetchConfig): string | undefined {
  if (value === false) return undefined;
  if (value === true) return "{}";
  // Only a plain object literal: a Date, Map, class instance or anything with toJSON would encode
  // as something other than the object it looks like (a string, {}, an array)
  const proto = value === null || typeof value !== "object" ? undefined : Object.getPrototypeOf(value);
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
}

const fetchInput = z.object({
  urls: z.array(httpUrl).min(1).max(10).describe("Up to 10 http(s) URLs to read."),
  format: z.enum(["markdown", "html", "json"]).optional().describe('"markdown" (default), "html" or "json".'),
  links: z.boolean().optional().describe("Also return the links found on each page."),
});

const fetchPage = z.object({
  url: z.string(),
  finalUrl: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  text: z.unknown(),
  truncated: z.boolean().optional(),
  links: z.array(z.string()).optional(),
});

const agentInput = z.object({
  url: httpUrl.describe("The website the agent starts on, a full http:// or https:// URL."),
  goal: z
    .string()
    .min(1)
    .describe("What to do on the site, in plain language. Name the exact fields to return."),
  outputSchema: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Optional JSON Schema object the result must follow."),
});

const agentOutput = z.object({
  runId: z.string().nullable(),
  status: z.string(),
  result: z.unknown(),
  error: z.unknown(),
  numOfSteps: z.number().nullable(),
});

export interface TinyFishFetchToolOptions extends TinyFishClientOptions {
  /** Truncate each page's content to this many characters. Default 20000; `null` keeps full pages. */
  maxContentLength?: number | null;
}

export interface TinyFishAgentToolOptions extends TinyFishClientOptions {
  /** "stealth" for sites with bot protection. */
  browserProfile?: "lite" | "stealth";
  /** Run through a proxy in this country, e.g. "US". */
  proxyCountryCode?: string;
  /** Run with your saved Browser Context Profile (signed-in sites). */
  useProfile?: boolean;
  /** A specific Browser Context Profile; implies useProfile. */
  profileId?: string;
  /** Stop the agent after this many steps (1-500). */
  maxSteps?: number;
  /** Milliseconds to wait for the run before cancelling it. Default 900000 (15 minutes). */
  timeoutMs?: number;
  /** Milliseconds between status checks while the run is going. Default 3000. */
  pollIntervalMs?: number;
}

const AGENT_TIMEOUT_MS = 900_000;
const POLL_INTERVAL_MS = 3_000;
const TERMINAL_STATUSES = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

interface AgentRun {
  run_id: string | null;
  status: string;
  result: unknown;
  error: unknown;
  num_of_steps?: number | null;
}

/** Resolves after ms, or rejects with the signal's reason when it aborts first. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Poll failures worth retrying: rate limits, server errors, network errors and per-request timeouts. */
function isTransient(error: unknown): boolean {
  if (error instanceof TinyFishApiError) return error.status === 429 || error.status >= 500;
  return error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError");
}

/**
 * Caps a page's content at maxContentLength characters. JSON content over the cap is returned
 * as its truncated JSON text, so one large page cannot flood the model's context.
 */
function limit(text: unknown, maxContentLength: number | null): { text: unknown; truncated?: boolean } {
  if (maxContentLength === null || text == null) return { text };
  const raw = typeof text === "string" ? text : JSON.stringify(text);
  if (raw.length <= maxContentLength) return { text };
  // Do not cut between the two halves of a surrogate pair (an emoji, say).
  const code = raw.charCodeAt(maxContentLength - 1);
  const end = code >= 0xd800 && code <= 0xdbff ? maxContentLength - 1 : maxContentLength;
  return { text: raw.slice(0, end), truncated: true };
}

export function createTinyFishSearchTool(options: TinyFishSearchToolOptions = {}) {
  const client = createClient(options);
  const maxContentLength = options.maxContentLength === undefined ? 20_000 : options.maxContentLength;
  // Checked here so a bad developer setting fails when the tool is built, not mid-conversation.
  const developerFetch =
    options.fetchPageContent === undefined ? undefined : encodeFetchConfig(options.fetchPageContent);
  const configuredFetch = typeof options.fetchPageContent === "object" ? developerFetch : undefined;
  // Opt-in: unless the developer turns it on, the model is not offered the input.
  const fetchLocked = options.fetchPageContent === undefined || options.fetchPageContent === false;
  return createTool({
    id: "tinyfish-search",
    description:
      "Search the web, news or research papers with TinyFish and get ranked results (title, url, snippet). " +
      (fetchLocked
        ? "Use it to find pages about a topic; use the TinyFish fetch tool (tinyfishFetch) to read the pages you found."
        : "Use it to find pages about a topic; set fetchPageContent to also get each result's page text, or use the " +
          "TinyFish fetch tool (tinyfishFetch) to read the pages you found."),
    // Same runtime shape without the field; zod drops it if a model sends it anyway.
    inputSchema: fetchLocked
      ? (searchInput.omit({ fetchPageContent: true }) as unknown as typeof searchInput)
      : searchInput,
    outputSchema: z.object({ query: z.string(), results: z.array(searchResult), request_id: z.string().optional() }),
    execute: async (input, context) => {
      if (input.recencyMinutes !== undefined && (input.afterDate || input.beforeDate)) {
        throw new Error("Use either recencyMinutes or afterDate/beforeDate, not both.");
      }
      // The API rejects date and recency filters for research papers with a 400, so leave them out.
      const dateFilters = input.domainType !== "research_paper";
      const params = new URLSearchParams({ query: input.query, page: String(input.page ?? 0) });
      if (input.domainType && input.domainType !== "web") params.set("domain_type", input.domainType);
      if (input.location) params.set("location", input.location);
      if (input.language) params.set("language", input.language);
      if (dateFilters && input.recencyMinutes !== undefined) params.set("recency_minutes", String(input.recencyMinutes));
      if (dateFilters && input.afterDate) params.set("after_date", input.afterDate);
      if (dateFilters && input.beforeDate) params.set("before_date", input.beforeDate);
      if (input.includeDomains?.length) params.set("include_domains", input.includeDomains.join(","));
      if (input.excludeDomains?.length) params.set("exclude_domains", input.excludeDomains.join(","));
      // The model's choice wins for this call; turning it on keeps the developer's configuration.
      const fetchParam = fetchLocked
        ? undefined
        : input.fetchPageContent === undefined
          ? developerFetch
          : input.fetchPageContent
            ? (configuredFetch ?? "{}")
            : undefined;
      if (fetchParam !== undefined) params.set("fetch", fetchParam);

      const data = await client.request<{
        query?: string;
        results?: z.infer<typeof searchResult>[];
        request_id?: string;
      }>("Search", `${SEARCH_URL}?${params}`, {
        method: "GET",
        // Reading the pages takes longer, so a search with page content gets the fetch tool's 120 s.
        timeoutMs: fetchParam === undefined ? 30_000 : 120_000,
        signal: context?.abortSignal,
      });
      const results = data.results ?? [];
      return {
        query: data.query ?? input.query,
        results:
          fetchParam === undefined
            ? results
            : results.map((result) =>
                result.fetch && typeof result.fetch === "object"
                  ? { ...result, fetch: { ...result.fetch, ...limit(result.fetch.text, maxContentLength) } }
                  : result,
              ),
        ...(fetchParam !== undefined && typeof data.request_id === "string" ? { request_id: data.request_id } : {}),
      };
    },
  });
}

export function createTinyFishFetchTool(options: TinyFishFetchToolOptions = {}) {
  const client = createClient(options);
  const maxContentLength = options.maxContentLength === undefined ? 20_000 : options.maxContentLength;
  return createTool({
    id: "tinyfish-fetch",
    description:
      "Read up to 10 URLs in one call with TinyFish, including pages that need JavaScript, and get each page's " +
      'title and content as markdown, HTML or JSON. Pages that could not be read are listed under "errors". ' +
      "Use it when you already have the URLs.",
    inputSchema: fetchInput,
    outputSchema: z.object({
      results: z.array(fetchPage),
      errors: z.array(z.object({ url: z.string(), error: z.string() }).passthrough()),
    }),
    execute: async (input, context) => {
      const body: Record<string, unknown> = { urls: input.urls, format: input.format ?? "markdown" };
      if (input.links) body.links = true;
      const data = await client.request<{
        results?: Array<{ url: string; final_url?: string | null; title?: string | null; text?: unknown; links?: string[] }>;
        errors?: Array<{ url: string; error: string }>;
      }>("Fetch", FETCH_URL, {
        method: "POST",
        body: JSON.stringify(body),
        timeoutMs: 120_000,
        signal: context?.abortSignal,
      });

      return {
        results: (data.results ?? []).map((page) => ({
          url: page.url,
          finalUrl: page.final_url,
          title: page.title,
          ...limit(page.text, maxContentLength),
          ...(input.links ? { links: page.links ?? [] } : {}),
        })),
        errors: data.errors ?? [],
      };
    },
  });
}

export function createTinyFishAgentTool(options: TinyFishAgentToolOptions = {}) {
  const client = createClient(options);
  return createTool({
    id: "tinyfish-agent",
    description:
      "Give TinyFish a goal and a URL. A web agent runs a real browser to click, fill forms and work through " +
      "multi-step flows on that site, then returns a structured result. Use it for tasks that search or page " +
      "reading cannot do: forms, filters, pagination, data behind interaction. Runs can take minutes.",
    inputSchema: agentInput,
    outputSchema: agentOutput,
    execute: async (input, context) => {
      const body: Record<string, unknown> = { url: input.url, goal: input.goal, api_integration: "mastra" };
      if (input.outputSchema) body.output_schema = input.outputSchema;
      if (options.browserProfile) body.browser_profile = options.browserProfile;
      if (options.proxyCountryCode) {
        body.proxy_config = { enabled: true, country_code: options.proxyCountryCode.toUpperCase() };
      }
      if (options.useProfile || options.profileId) {
        body.use_profile = true;
        if (options.profileId) body.profile_id = options.profileId;
      }
      if (options.maxSteps) body.agent_config = { max_steps: options.maxSteps };

      // run-async returns a run id at once, so the run can be cancelled on abort or timeout. The
      // synchronous endpoint holds the response until the run ends, and Node's fetch stops waiting
      // for response headers after 300 s.
      const signal = context?.abortSignal;
      const timeoutMs = options.timeoutMs ?? AGENT_TIMEOUT_MS;
      const pollIntervalMs = options.pollIntervalMs ?? POLL_INTERVAL_MS;
      const deadline = Date.now() + timeoutMs;
      const started = await client.request<{ run_id: string | null; error: unknown }>(
        "Agent",
        `${AGENT_URL}/v1/automation/run-async`,
        { method: "POST", body: JSON.stringify(body), timeoutMs: Math.min(timeoutMs, 60_000), signal },
      );
      if (!started.run_id) {
        return {
          runId: null,
          status: "FAILED",
          result: null,
          error: started.error ?? "TinyFish did not return a run id.",
          numOfSteps: null,
        };
      }
      const runId = started.run_id;
      const runUrl = `${AGENT_URL}/v1/runs/${encodeURIComponent(runId)}`;

      const cancel = async (): Promise<boolean> => {
        try {
          await client.request("Agent", `${runUrl}/cancel`, { method: "POST", timeoutMs: 30_000 });
          return true;
        } catch {
          return false;
        }
      };

      for (;;) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          const cancelled = await cancel();
          throw new Error(
            `TinyFish run ${runId} did not finish within ${Math.round(timeoutMs / 1000)} s; ` +
              (cancelled ? "it was cancelled." : "the cancel request failed, so it may still be running."),
          );
        }
        let run: AgentRun;
        try {
          await sleep(Math.min(pollIntervalMs, remaining), signal);
          run = await client.request<AgentRun>("Agent", runUrl, {
            method: "GET",
            timeoutMs: Math.min(remaining, 30_000),
            signal,
          });
        } catch (error) {
          if (signal?.aborted) {
            await cancel();
            throw signal.reason ?? error;
          }
          if (isTransient(error)) continue;
          // Do not leave a run billing that nobody is waiting for.
          await cancel();
          throw error;
        }
        if (TERMINAL_STATUSES.has(run.status)) {
          return {
            runId: run.run_id ?? runId,
            status: run.status,
            result: run.result ?? null,
            error: run.error ?? null,
            numOfSteps: run.num_of_steps ?? null,
          };
        }
      }
    },
  });
}

/** All three TinyFish tools, keyed for `new Agent({ tools })`. */
export function createTinyFishTools(
  options: TinyFishSearchToolOptions & TinyFishFetchToolOptions & TinyFishAgentToolOptions = {},
) {
  return {
    tinyfishSearch: createTinyFishSearchTool(options),
    tinyfishFetch: createTinyFishFetchTool(options),
    tinyfishAgent: createTinyFishAgentTool(options),
  };
}
