import type { FetchGetContentsParams, FetchResponse } from "@tiny-fish/sdk";
import type { CallbackManagerForToolRun } from "@langchain/core/callbacks/manager";
import { StructuredTool, type ToolParams, type ToolRunnableConfig } from "@langchain/core/tools";
import { z } from "zod";

import { type TinyFishClientOptions, abortable, lazyClient } from "./client.js";

export const MAX_FETCH_URLS = 10;

export interface TinyFishFetchParams extends ToolParams, TinyFishClientOptions {
  /** Page content format. Default `markdown`. */
  format?: "markdown" | "html";
  /** Characters kept per page; longer pages are marked truncated. Default 20000, 0 keeps all. */
  maxCharacters?: number;
  /** Time budget per URL in milliseconds, up to 110000. A slow page fails alone. */
  perUrlTimeoutMs?: number;
}

const schema = z.object({
  urls: z
    .array(z.string().min(1))
    .min(1)
    .max(MAX_FETCH_URLS)
    .describe("1 to 10 http or https URLs to read"),
});

/** Cut text without splitting a surrogate pair (such as an emoji). */
const truncate = (text: string, max: number): string => {
  const code = text.charCodeAt(max - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
};

/** One block per page, then `Could not read <url>: <code>` for each failure. */
export const formatFetchResults = (
  response: FetchResponse,
  maxCharacters = 20_000,
): string => {
  const parts: string[] = [];
  const failed: [string, string][] = (response.errors ?? []).map((e) => [e.url, e.error]);
  for (const r of response.results ?? []) {
    let text = typeof r.text === "string" ? r.text : "";
    if (!text) {
      failed.unshift([r.url, "empty_content"]);
      continue;
    }
    let header = `URL: ${r.url}`;
    if (r.title) header += `\nTitle: ${r.title}`;
    if (maxCharacters > 0 && text.length > maxCharacters) {
      text = truncate(text, maxCharacters);
      header += "\n(truncated)";
    }
    parts.push(`${header}\n\n${text}`);
  }
  parts.push(...failed.map(([url, error]) => `Could not read ${url}: ${error}`));
  return parts.join("\n\n---\n\n") || "No pages.";
};

/**
 * Read web pages with TinyFish Fetch. Pages that need a browser are rendered in one, so
 * JavaScript-heavy sites work. Text comes back as clean markdown. Failures are listed per URL
 * instead of failing the call.
 */
export class TinyFishFetch extends StructuredTool<typeof schema> {
  static lc_name(): string {
    return "TinyFishFetch";
  }

  name = "tinyfish_fetch";

  description =
    "Read up to 10 web pages with TinyFish and get each page's main content as markdown. Failed URLs are listed with a reason; do not retry bot_blocked or login_required unchanged.";

  schema = schema;

  private readonly getClient;

  private readonly maxCharacters: number;

  private readonly request: Omit<FetchGetContentsParams, "urls">;

  constructor(params: TinyFishFetchParams = {}) {
    // LangChain keeps these fields on the tool, where logging would print the key
    const { apiKey: _apiKey, ...fields } = params;
    super(fields);
    this.getClient = lazyClient(params);
    this.maxCharacters = params.maxCharacters ?? 20_000;
    this.request = { format: params.format ?? "markdown" };
    if (params.perUrlTimeoutMs !== undefined) {
      this.request.per_url_timeout_ms = params.perUrlTimeoutMs;
    }
  }

  protected async _call(
    { urls }: z.infer<typeof schema>,
    _runManager?: CallbackManagerForToolRun,
    config?: ToolRunnableConfig,
  ): Promise<string> {
    const unique = [...new Set(urls.map((u) => u.trim()).filter(Boolean))];
    if (unique.length === 0) return "No pages.";
    const client = this.getClient();
    const response = await abortable(
      () => client.fetch.getContents({ ...this.request, urls: unique }),
      config?.signal,
    );
    return formatFetchResults(response, this.maxCharacters);
  }
}
