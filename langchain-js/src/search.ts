import type { SearchQueryParams, SearchQueryResponse } from "@tiny-fish/sdk";
import type { CallbackManagerForToolRun } from "@langchain/core/callbacks/manager";
import { StructuredTool, type ToolParams, type ToolRunnableConfig } from "@langchain/core/tools";
import { z } from "zod";

import { type TinyFishClientOptions, abortable, lazyClient } from "./client.js";

export type TinyFishDomainType = "web" | "news" | "research_paper";

export interface TinyFishSearchParams extends ToolParams, TinyFishClientOptions {
  /** Most results to return to the model, 1 to 10. Default 10. */
  maxResults?: number;
  /** Country code for results, such as `US`. */
  location?: string;
  /** Language code for results, such as `en`. */
  language?: string;
  /** Only return results from these domains. The model cannot change this. */
  includeDomains?: string[];
  /** Never return results from these domains. */
  excludeDomains?: string[];
  /** Why the agent searches. Helps ranking. */
  purpose?: string;
}

const schema = z.object({
  query: z.string().min(1).describe("What to search for. Plain language works."),
  domainType: z
    .enum(["web", "news", "research_paper"])
    .optional()
    .describe("'web' (default), 'news' for dated articles, or 'research_paper' for papers"),
  recencyMinutes: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Only results from the last N minutes: 1440 is a day, 10080 a week. Not for papers"),
});

const joinDomains = (domains: string[] | undefined): string | undefined => {
  const cleaned = (domains ?? []).map((d) => d.trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned.join(",") : undefined;
};

/** Markdown the model can cite: numbered `[title](url)`, publisher and date, then the snippet. */
export const formatSearchResults = (response: SearchQueryResponse, maxResults = 10): string => {
  const results = (response.results ?? []).slice(0, maxResults);
  if (results.length === 0) return "No results found.";
  return results
    .map((r) => {
      const meta = [(r as { publisher?: string | null }).publisher, r.date].filter(Boolean);
      const head = `${r.position}. [${r.title}](${r.url})${meta.length ? ` · ${meta.join(" · ")}` : ""}`;
      return r.snippet ? `${head}\n${r.snippet}` : head;
    })
    .join("\n\n");
};

/**
 * Web search with TinyFish Search: ranked web, news or research-paper results with exact URLs.
 * Pair it with `TinyFishFetch` to read the pages before citing them.
 */
export class TinyFishSearch extends StructuredTool<typeof schema> {
  static lc_name(): string {
    return "TinyFishSearch";
  }

  name = "tinyfish_search";

  description =
    "Search the web with TinyFish. Returns ranked results as markdown, each with title, exact URL and snippet. Read promising pages with tinyfish_fetch before quoting them, and cite the exact URLs.";

  schema = schema;

  private readonly getClient;

  private readonly maxResults: number;

  private readonly fixed: Partial<SearchQueryParams>;

  constructor(params: TinyFishSearchParams = {}) {
    // LangChain keeps these fields on the tool, where logging would print the key
    const { apiKey: _apiKey, ...fields } = params;
    super(fields);
    const requested = params.maxResults ?? 10;
    if (!Number.isInteger(requested) || requested < 1 || requested > 10) {
      throw new Error("maxResults must be an integer from 1 to 10.");
    }
    this.maxResults = requested;
    this.getClient = lazyClient(params);
    this.fixed = {
      location: params.location,
      language: params.language,
      purpose: params.purpose,
      include_domains: joinDomains(params.includeDomains),
      exclude_domains: joinDomains(params.excludeDomains),
    };
  }

  protected async _call(
    input: z.infer<typeof schema>,
    _runManager?: CallbackManagerForToolRun,
    config?: ToolRunnableConfig,
  ): Promise<string> {
    const params: SearchQueryParams = {
      ...this.fixed,
      query: input.query,
      domain_type: input.domainType,
      // The API rejects recency filters for papers (400), so it is dropped there
      recency_minutes: input.domainType === "research_paper" ? undefined : input.recencyMinutes,
    };
    for (const key of Object.keys(params) as (keyof SearchQueryParams)[]) {
      if (params[key] === undefined) delete params[key];
    }
    const client = this.getClient();
    const response = await abortable(() => client.search.query(params), config?.signal);
    return formatSearchResults(response, this.maxResults);
  }
}
