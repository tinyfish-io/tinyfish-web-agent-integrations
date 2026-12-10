import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { AGENT_URL, FETCH_URL, SEARCH_URL, createClient } from "./client.js";
import type { TinyFishClientOptions } from "./client.js";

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
  })
  .passthrough();

const fetchInput = z.object({
  urls: z.array(z.string().url()).min(1).max(10).describe("Up to 10 http(s) URLs to read."),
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
  url: z.string().url().describe("The website the agent starts on."),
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
  /** Milliseconds to wait for the run. Default 900000 (15 minutes). */
  timeoutMs?: number;
}

/**
 * Caps a page's content at maxContentLength characters. JSON content over the cap is returned
 * as its truncated JSON text, so one large page cannot flood the model's context.
 */
function limit(text: unknown, maxContentLength: number | null): { text: unknown; truncated?: boolean } {
  if (maxContentLength === null || text == null) return { text };
  const raw = typeof text === "string" ? text : JSON.stringify(text);
  if (raw.length <= maxContentLength) return { text };
  return { text: raw.slice(0, maxContentLength), truncated: true };
}

export function createTinyFishSearchTool(options: TinyFishClientOptions = {}) {
  const client = createClient(options);
  return createTool({
    id: "tinyfish-search",
    description:
      "Search the web, news or research papers with TinyFish and get ranked results (title, url, snippet). " +
      "Use it to find pages about a topic; use tinyfish-fetch to read the pages you found.",
    inputSchema: searchInput,
    outputSchema: z.object({ query: z.string(), results: z.array(searchResult) }),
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

      const data = await client.request<{ query?: string; results?: z.infer<typeof searchResult>[] }>(
        "Search",
        `${SEARCH_URL}?${params}`,
        { method: "GET", timeoutMs: 30_000, signal: context?.abortSignal },
      );
      return { query: data.query ?? input.query, results: data.results ?? [] };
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

      const run = await client.request<{
        run_id: string | null;
        status: string;
        result: unknown;
        error: unknown;
        num_of_steps: number | null;
      }>("Agent", AGENT_URL, {
        method: "POST",
        body: JSON.stringify(body),
        timeoutMs: options.timeoutMs ?? 900_000,
        signal: context?.abortSignal,
      });

      return {
        runId: run.run_id,
        status: run.status,
        result: run.result,
        error: run.error,
        numOfSteps: run.num_of_steps,
      };
    },
  });
}

/** All three TinyFish tools, keyed for `new Agent({ tools })`. */
export function createTinyFishTools(options: TinyFishFetchToolOptions & TinyFishAgentToolOptions = {}) {
  return {
    tinyfishSearch: createTinyFishSearchTool(options),
    tinyfishFetch: createTinyFishFetchTool(options),
    tinyfishAgent: createTinyFishAgentTool(options),
  };
}
