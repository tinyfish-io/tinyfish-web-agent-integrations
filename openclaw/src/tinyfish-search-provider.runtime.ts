import type { OpenClawConfig } from "openclaw/plugin-sdk/config-contracts";
import { sha256Hex } from "openclaw/plugin-sdk/node-crypto-runtime";
import {
  buildSearchCacheKey,
  DEFAULT_SEARCH_COUNT,
  externalContentStamp,
  parseIsoDateRange,
  readCachedSearchPayload,
  readPositiveIntegerParam,
  readStringArrayParam,
  readStringParam,
  resolveSearchCacheTtlMs,
  resolveSearchTimeoutSeconds,
  resolveSiteName,
  type SearchConfigRecord,
  withTrustedWebSearchEndpoint,
  wrapWebContent,
  writeCachedSearchPayload,
} from "openclaw/plugin-sdk/provider-web-search";
import { readResponseWithLimit } from "openclaw/plugin-sdk/response-limit-runtime";
import {
  asOptionalObjectRecord,
  isRecord,
  normalizeOptionalLowercaseString,
} from "openclaw/plugin-sdk/string-coerce-runtime";
import {
  TINYFISH_FREE_PROVIDER_ID,
  TINYFISH_MCP_ENDPOINT,
  TINYFISH_PLUGIN_ID,
  TINYFISH_PLUGIN_VERSION,
  TINYFISH_SIGNUP_URL,
  missingTinyFishApiKeyMessage,
  resolveTinyFishApiKey,
  tinyFishHeaders,
} from "./tinyfish-config.js";
import { tinyFishHttpError } from "./tinyfish-errors.js";

const TINYFISH_SEARCH_ENDPOINT = "https://api.search.tinyfish.ai";
const TINYFISH_MAX_SEARCH_COUNT = 10;
const TINYFISH_SEARCH_JSON_MAX_BYTES = 4 * 1024 * 1024;
const RESULT_TYPES = ["web", "news", "research_paper"] as const;
const FRESHNESS_MINUTES = {
  day: 24 * 60,
  week: 7 * 24 * 60,
  month: 31 * 24 * 60,
  year: 366 * 24 * 60,
} as const;

function invalidArgument(error: string, message: string) {
  return { error, message, docs: "https://docs.tinyfish.ai/tinysearch/api/search" };
}

function normalizeDomain(domain: string): string {
  return domain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .toLowerCase();
}

function readDomains(args: Record<string, unknown>, key: string): string[] {
  return (readStringArrayParam(args, key) ?? []).map(normalizeDomain).filter(Boolean);
}

function readDomainFilter(args: Record<string, unknown>): { include: string[]; exclude: string[] } {
  const include: string[] = [];
  const exclude: string[] = [];
  for (const entry of readStringArrayParam(args, "domain_filter") ?? []) {
    const trimmed = entry.trim();
    const target = trimmed.startsWith("-") ? exclude : include;
    const domain = normalizeDomain(trimmed.replace(/^-/, ""));
    if (domain) {
      target.push(domain);
    }
  }
  return { include, exclude };
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function paperDetails(row: Record<string, unknown>): string {
  const authors = Array.isArray(row.authors)
    ? row.authors.filter((author): author is string => typeof author === "string")
    : [];
  const parts = [
    authors.length > 3 ? `${authors.slice(0, 3).join(", ")} et al.` : authors.join(", "),
    text(row.venue),
    typeof row.year === "number" ? String(row.year) : "",
    typeof row.cited_by_count === "number" ? `cited by ${row.cited_by_count}` : "",
    text(row.pdf_url) && isHttpUrl(text(row.pdf_url)) ? `PDF: ${text(row.pdf_url)}` : "",
  ].filter(Boolean);
  return parts.join(" · ");
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const wrapped = (value: unknown) => (text(value) ? wrapWebContent(text(value), "web_search") : "");

function projectResults(payload: unknown, count: number) {
  const rows = asOptionalObjectRecord(payload)?.results;
  return (Array.isArray(rows) ? rows.filter(isRecord) : []).slice(0, count).flatMap((row) => {
    const url = text(row.url);
    if (!url || !isHttpUrl(url)) {
      return [];
    }
    const details = paperDetails(row);
    const description = [text(row.snippet), details].filter(Boolean).join("\n");
    return [
      {
        title: wrapped(row.title || url),
        url,
        description: wrapped(description),
        published: text(row.date) || undefined,
        siteName: text(row.site_name) || resolveSiteName(url) || undefined,
      },
    ];
  });
}

async function readJsonBody(res: Response, label: string): Promise<string> {
  const bytes = await readResponseWithLimit(res, TINYFISH_SEARCH_JSON_MAX_BYTES, {
    onOverflow: ({ maxBytes }) => new Error(`${label} response exceeds ${maxBytes} bytes`),
  });
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

async function searchTinyFishRest(params: {
  url: URL;
  apiKey: string;
  count: number;
  timeoutSeconds: number;
  signal?: AbortSignal;
}) {
  const headers = tinyFishHeaders(params.apiKey);
  return await withTrustedWebSearchEndpoint(
    {
      url: params.url.toString(),
      timeoutSeconds: params.timeoutSeconds,
      signal: params.signal,
      init: { method: "GET", headers },
    },
    async (res) => {
      if (!res.ok) {
        throw await tinyFishHttpError({
          service: "Search",
          response: res,
          headers,
          signal: params.signal,
        });
      }
      const text = await readJsonBody(res, "TinyFish Search");
      try {
        return projectResults(JSON.parse(text), params.count);
      } catch (cause) {
        throw new Error("TinyFish Search returned malformed JSON", { cause });
      }
    },
  );
}

const KEYLESS_NUMERIC_PARAMS = new Set(["recency_minutes", "pub_year_min", "pub_year_max"]);
const KEYLESS_UPGRADE_HINT = `Free TinyFish Search is shared and rate limited. For higher limits, page fetching and web agents, create an API key at ${TINYFISH_SIGNUP_URL}.`;

function parseMcpEnvelope(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const candidates = trimmed.startsWith("{")
    ? [trimmed]
    : trimmed
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim());
  for (const candidate of candidates.toReversed()) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (isRecord(parsed) && (parsed.result !== undefined || parsed.error !== undefined)) {
        return parsed;
      }
    } catch {
      continue;
    }
  }
  throw new Error("Free TinyFish Search returned a malformed response.");
}

async function searchTinyFishKeyless(params: {
  params: URLSearchParams;
  timeoutSeconds: number;
  signal?: AbortSignal;
}): Promise<unknown> {
  const args: Record<string, unknown> = {};
  for (const [key, value] of params.params) {
    args[key] = KEYLESS_NUMERIC_PARAMS.has(key) ? Number(value) : value;
  }
  const headers = {
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    "X-TinyFish-Access-Mode": "keyless",
    "X-TF-Client-Name": "openclaw",
    "X-TF-Client-Version": TINYFISH_PLUGIN_VERSION,
  };
  const envelope = await withTrustedWebSearchEndpoint(
    {
      url: TINYFISH_MCP_ENDPOINT,
      timeoutSeconds: params.timeoutSeconds,
      signal: params.signal,
      init: {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "search", arguments: args },
        }),
      },
    },
    async (res) => {
      if (!res.ok) {
        const error = await tinyFishHttpError({
          service: "Search",
          response: res,
          headers,
          signal: params.signal,
        });
        throw res.status === 429 || res.status === 401 || res.status === 403
          ? new Error(`${error.message} ${KEYLESS_UPGRADE_HINT}`, { cause: error })
          : error;
      }
      return parseMcpEnvelope(await readJsonBody(res, "Free TinyFish Search"));
    },
  );
  const rpcError = isRecord(envelope.error) ? envelope.error : undefined;
  const result = isRecord(envelope.result) ? envelope.result : undefined;
  const content = Array.isArray(result?.content) ? result.content.find(isRecord) : undefined;
  const body = typeof content?.text === "string" ? content.text : "";
  if (rpcError || result?.isError === true) {
    const detail = (typeof rpcError?.message === "string" ? rpcError.message : body).slice(0, 300);
    throw new Error(`Free TinyFish Search failed: ${detail || "request rejected"} ${KEYLESS_UPGRADE_HINT}`);
  }
  if (isRecord(result?.structuredContent)) {
    return result.structuredContent;
  }
  try {
    return JSON.parse(body);
  } catch (cause) {
    throw new Error("Free TinyFish Search returned malformed JSON", { cause });
  }
}

export async function executeTinyFishSearch(
  ctx: { config?: OpenClawConfig; searchConfig?: Record<string, unknown> },
  args: Record<string, unknown>,
  signal?: AbortSignal,
  options: { keyless?: boolean } = {},
): Promise<Record<string, unknown>> {
  const searchConfig = ctx.searchConfig as SearchConfigRecord | undefined;
  const apiKey = resolveTinyFishApiKey(ctx.config, "webSearch");
  const keyless = options.keyless === true;
  const providerId = keyless ? TINYFISH_FREE_PROVIDER_ID : TINYFISH_PLUGIN_ID;
  if (!keyless && !apiKey) {
    return {
      error: "missing_tinyfish_api_key",
      message: missingTinyFishApiKeyMessage("web_search"),
      docs: "https://docs.tinyfish.ai/authentication",
    };
  }

  const query = readStringParam(args, "query", { required: true });
  const count = Math.min(
    TINYFISH_MAX_SEARCH_COUNT,
    readPositiveIntegerParam(args, "count", {
      max: TINYFISH_MAX_SEARCH_COUNT,
      message: `count must be an integer from 1 to ${TINYFISH_MAX_SEARCH_COUNT}.`,
    }) ??
      (typeof searchConfig?.maxResults === "number" &&
      Number.isInteger(searchConfig.maxResults) &&
      searchConfig.maxResults > 0
        ? searchConfig.maxResults
        : undefined) ??
      DEFAULT_SEARCH_COUNT,
  );

  const rawType = normalizeOptionalLowercaseString(readStringParam(args, "type"));
  const type = RESULT_TYPES.find((candidate) => candidate === rawType);
  if (rawType && !type) {
    return invalidArgument("invalid_type", 'type must be "web", "news", or "research_paper".');
  }

  const rawFreshness = normalizeOptionalLowercaseString(readStringParam(args, "freshness"));
  const freshness =
    rawFreshness && rawFreshness in FRESHNESS_MINUTES
      ? (rawFreshness as keyof typeof FRESHNESS_MINUTES)
      : undefined;
  if (rawFreshness && !freshness) {
    return invalidArgument(
      "invalid_freshness",
      'freshness must be one of "day", "week", "month", or "year".',
    );
  }
  const rawDateAfter = readStringParam(args, "date_after");
  const rawDateBefore = readStringParam(args, "date_before");
  if (freshness && (rawDateAfter || rawDateBefore)) {
    return invalidArgument(
      "conflicting_time_filters",
      "freshness cannot be combined with date_after or date_before. Use one time-filter mode.",
    );
  }
  const dateRange = parseIsoDateRange({
    rawDateAfter,
    rawDateBefore,
    invalidDateAfterMessage: "date_after must be YYYY-MM-DD format.",
    invalidDateBeforeMessage: "date_before must be YYYY-MM-DD format.",
    invalidDateRangeMessage: "date_after must be earlier than or equal to date_before.",
  });
  if ("error" in dateRange) {
    return dateRange;
  }
  if (type === "research_paper" && freshness) {
    return invalidArgument(
      "unsupported_time_filter",
      "research_paper results filter by year; use date_after or date_before instead of freshness.",
    );
  }

  const domainFilter = readDomainFilter(args);
  const includeDomains = [...readDomains(args, "include_domains"), ...domainFilter.include];
  const excludeDomains = [...readDomains(args, "exclude_domains"), ...domainFilter.exclude];
  const country = readStringParam(args, "country")?.trim().toUpperCase();
  const language = readStringParam(args, "language")?.trim().toLowerCase();

  const url = new URL(TINYFISH_SEARCH_ENDPOINT);
  url.searchParams.set("query", query);
  if (type && type !== "web") {
    url.searchParams.set("domain_type", type);
  }
  if (freshness) {
    url.searchParams.set("recency_minutes", String(FRESHNESS_MINUTES[freshness]));
  }
  if (type === "research_paper") {
    if (dateRange.dateAfter) {
      url.searchParams.set("pub_year_min", dateRange.dateAfter.slice(0, 4));
    }
    if (dateRange.dateBefore) {
      url.searchParams.set("pub_year_max", dateRange.dateBefore.slice(0, 4));
    }
  } else {
    if (dateRange.dateAfter) {
      url.searchParams.set("after_date", dateRange.dateAfter);
    }
    if (dateRange.dateBefore) {
      url.searchParams.set("before_date", dateRange.dateBefore);
    }
  }
  if (includeDomains.length) {
    url.searchParams.set("include_domains", includeDomains.join(","));
  }
  if (excludeDomains.length) {
    url.searchParams.set("exclude_domains", excludeDomains.join(","));
  }
  if (country) {
    url.searchParams.set("location", country);
  }
  if (language) {
    url.searchParams.set("language", language);
  }

  const cacheKey = buildSearchCacheKey([
    providerId,
    keyless || !apiKey ? "keyless" : sha256Hex(apiKey),
    url.search,
    count,
  ]);
  const cacheTtlMs = resolveSearchCacheTtlMs(searchConfig);
  const cached = readCachedSearchPayload(cacheKey, cacheTtlMs);
  if (cached) {
    return cached;
  }

  const start = Date.now();
  const timeoutSeconds = resolveSearchTimeoutSeconds(searchConfig);
  const results =
    keyless || !apiKey
      ? projectResults(
          await searchTinyFishKeyless({ params: url.searchParams, timeoutSeconds, signal }),
          count,
        )
      : await searchTinyFishRest({ url, apiKey, count, timeoutSeconds, signal });

  signal?.throwIfAborted();
  const payload = {
    query,
    provider: providerId,
    count: results.length,
    tookMs: Date.now() - start,
    externalContent: externalContentStamp(providerId),
    results,
  };
  writeCachedSearchPayload(cacheKey, payload, cacheTtlMs);
  return payload;
}
