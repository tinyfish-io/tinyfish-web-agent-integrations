import { createHash } from "node:crypto";
import type { OpenClawConfig } from "openclaw/plugin-sdk/plugin-entry";
import {
  truncateSanitizedExternalContent,
  wrapWebContent,
} from "openclaw/plugin-sdk/security-runtime";
import {
  asRecord,
  missingKeyMessage,
  readPositiveNumber,
  resolveTinyFishApiKey,
  TINYFISH_PLUGIN_ID,
  TINYFISH_SEARCH_ENDPOINT,
} from "./config.js";
import { requestTinyFishJson } from "./http.js";
import {
  TINYFISH_DOMAIN_TYPES,
  TINYFISH_MAX_PAGE,
  TINYFISH_MAX_RECENCY_MINUTES,
  TINYFISH_MAX_SEARCH_COUNT,
} from "./limits.js";

const TINYFISH_MAX_QUERY_CHARS = 2_000;
const TINYFISH_MAX_PURPOSE_CHARS = 2_000;
const TINYFISH_MAX_DOMAIN_FILTER_CHARS = 1_000;
const DEFAULT_SEARCH_COUNT = 5;
const DEFAULT_SEARCH_TIMEOUT_SECONDS = 30;
const DEFAULT_CACHE_TTL_MINUTES = 15;
const CACHE_MAX_ENTRIES = 100;
const SEARCH_RESPONSE_MAX_BYTES = 4 * 1024 * 1024;
const SEARCH_CONTENT_MAX_CHARS = 20_000;
const RESULT_URL_MAX_CHARS = 2_048;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const PUBLISHED_RE = /^\d{4}-\d{2}-\d{2}(?:[T ][\d:.+Z-]{0,20})?$/u;
const DOMAIN_RE =
  /^[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?)+$/u;
const DOCS_URL = "https://docs.tinyfish.ai/tinysearch/api/search";

type SearchError = { error: string; message: string; docs: string };
type CacheEntry = { expiresAt: number; payload: Record<string, unknown> };

const SEARCH_CACHE = new Map<string, CacheEntry>();

function invalid(error: string, message: string): SearchError {
  return { error, message, docs: DOCS_URL };
}

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function readTrimmedString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readInteger(
  args: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
): number | undefined | SearchError {
  const value = args[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  const parsed = typeof value === "string" && value.trim() ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isInteger(parsed) || parsed < min || parsed > max) {
    return invalid(`invalid_${key}`, `${key} must be an integer from ${min} to ${max}.`);
  }
  return parsed;
}

export function normalizeDomainList(value: unknown, key: string): string | undefined | SearchError {
  if (value === undefined || value === null) {
    return undefined;
  }
  const raw =
    typeof value === "string"
      ? value.split(",")
      : Array.isArray(value) && value.every((entry) => typeof entry === "string")
        ? (value as string[]).flatMap((entry) => entry.split(","))
        : undefined;
  if (!raw) {
    return invalid(`invalid_${key}`, `${key} must be an array of domain names.`);
  }
  const domains: string[] = [];
  for (const entry of raw) {
    let domain = entry.trim().toLowerCase();
    if (!domain) {
      continue;
    }
    domain = domain.replace(/^[a-z][a-z0-9+.-]*:\/\//u, "").replace(/[/?#].*$/u, "");
    domain = domain.replace(/:\d+$/u, "").replace(/\.$/u, "");
    if (!DOMAIN_RE.test(domain)) {
      return invalid(
        `invalid_${key}`,
        `${key} entries must be domain names such as "github.com" (got "${entry.trim().slice(0, 100)}").`,
      );
    }
    if (!domains.includes(domain)) {
      domains.push(domain);
    }
  }
  return domains.length > 0 ? domains.join(",") : undefined;
}

const FRESHNESS_MINUTES: Record<string, number> = {
  day: 1_440,
  week: 10_080,
  month: 43_200,
  year: 525_600,
};

function splitGenericDomainFilter(
  value: unknown,
): { include: string[]; exclude: string[] } | undefined | SearchError {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
    return invalid("invalid_domain_filter", "domain_filter must be an array of domain names.");
  }
  const include: string[] = [];
  const exclude: string[] = [];
  for (const entry of value as string[]) {
    const trimmed = entry.trim();
    if (trimmed.startsWith("-")) {
      exclude.push(trimmed.slice(1));
    } else if (trimmed) {
      include.push(trimmed);
    }
  }
  return { include, exclude };
}

function mergeDomainInputs(primary: unknown, extra: string[] | undefined): unknown {
  if (!extra || extra.length === 0) {
    return primary;
  }
  if (primary === undefined || primary === null) {
    return extra;
  }
  if (typeof primary === "string") {
    return [primary, ...extra];
  }
  return Array.isArray(primary) ? [...primary, ...extra] : primary;
}

function isSearchError(value: unknown): value is SearchError {
  return Boolean(value && typeof value === "object" && "error" in (value as object));
}

export type TinyFishSearchRequest = {
  count: number;
  params: Record<string, string>;
};

export function buildTinyFishSearchRequest(
  args: Record<string, unknown>,
  defaultCount: number,
): TinyFishSearchRequest | SearchError {
  const query = readTrimmedString(args, "query");
  if (!query) {
    return invalid("missing_query", "query is required.");
  }
  if (query.length > TINYFISH_MAX_QUERY_CHARS) {
    return invalid(
      "invalid_query",
      `query must be at most ${TINYFISH_MAX_QUERY_CHARS} characters.`,
    );
  }
  const count = readInteger(args, "count", 1, TINYFISH_MAX_SEARCH_COUNT);
  const page = readInteger(args, "page", 0, TINYFISH_MAX_PAGE);
  const explicitRecency = readInteger(args, "recency_minutes", 1, TINYFISH_MAX_RECENCY_MINUTES);
  const pubYearMin = readInteger(args, "pub_year_min", 0, 9999);
  const pubYearMax = readInteger(args, "pub_year_max", 0, 9999);
  const domainFilter = splitGenericDomainFilter(args.domain_filter);
  if (isSearchError(domainFilter)) {
    return domainFilter;
  }
  const includeDomains = normalizeDomainList(
    mergeDomainInputs(args.include_domains, domainFilter?.include),
    "include_domains",
  );
  const excludeDomains = normalizeDomainList(
    mergeDomainInputs(args.exclude_domains, domainFilter?.exclude),
    "exclude_domains",
  );
  for (const value of [
    count,
    page,
    explicitRecency,
    pubYearMin,
    pubYearMax,
    includeDomains,
    excludeDomains,
  ]) {
    if (isSearchError(value)) {
      return value;
    }
  }

  const rawFreshness = readTrimmedString(args, "freshness")?.toLowerCase();
  const freshnessMinutes =
    rawFreshness && Object.hasOwn(FRESHNESS_MINUTES, rawFreshness)
      ? FRESHNESS_MINUTES[rawFreshness]
      : undefined;
  if (rawFreshness && freshnessMinutes === undefined) {
    return invalid(
      "invalid_freshness",
      'freshness must be one of "day", "week", "month", or "year".',
    );
  }
  if (freshnessMinutes !== undefined && explicitRecency !== undefined) {
    return invalid(
      "conflicting_time_filters",
      "Use either freshness or recency_minutes, not both.",
    );
  }
  const recency = (explicitRecency as number | undefined) ?? freshnessMinutes;

  const rawDomainType = readTrimmedString(args, "domain_type")?.toLowerCase();
  const domainType = TINYFISH_DOMAIN_TYPES.find((entry) => entry === rawDomainType);
  if (rawDomainType && !domainType) {
    return invalid(
      "invalid_domain_type",
      'domain_type must be one of "web", "news", or "research_paper".',
    );
  }

  const afterDate = readTrimmedString(args, "after_date") ?? readTrimmedString(args, "date_after");
  const beforeDate =
    readTrimmedString(args, "before_date") ?? readTrimmedString(args, "date_before");
  if (afterDate && !isValidIsoDate(afterDate)) {
    return invalid("invalid_after_date", "after_date must be a YYYY-MM-DD date.");
  }
  if (beforeDate && !isValidIsoDate(beforeDate)) {
    return invalid("invalid_before_date", "before_date must be a YYYY-MM-DD date.");
  }
  if (afterDate && beforeDate && afterDate > beforeDate) {
    return invalid("invalid_date_range", "after_date must be on or before before_date.");
  }
  if (recency !== undefined && (afterDate || beforeDate)) {
    return invalid(
      "conflicting_time_filters",
      "freshness/recency_minutes cannot be combined with a date range. Use one time filter.",
    );
  }
  if (domainType === "research_paper" && (recency !== undefined || afterDate || beforeDate)) {
    return invalid(
      "unsupported_time_filter",
      "research_paper searches do not support freshness, recency or date ranges. Use pub_year_min and pub_year_max.",
    );
  }
  if ((pubYearMin !== undefined || pubYearMax !== undefined) && domainType !== "research_paper") {
    return invalid(
      "unsupported_year_filter",
      'pub_year_min and pub_year_max require domain_type "research_paper".',
    );
  }
  if (typeof pubYearMin === "number" && typeof pubYearMax === "number" && pubYearMin > pubYearMax) {
    return invalid("invalid_year_range", "pub_year_min must not be greater than pub_year_max.");
  }
  if (
    ((includeDomains as string | undefined)?.length ?? 0) +
      ((excludeDomains as string | undefined)?.length ?? 0) >
    TINYFISH_MAX_DOMAIN_FILTER_CHARS
  ) {
    return invalid(
      "invalid_domain_filters",
      `include_domains and exclude_domains together must be at most ${TINYFISH_MAX_DOMAIN_FILTER_CHARS} characters.`,
    );
  }

  const location = readTrimmedString(args, "location") ?? readTrimmedString(args, "country");
  const language = readTrimmedString(args, "language");
  for (const [key, value] of [
    ["location", location],
    ["language", language],
  ] as const) {
    if (value && !/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})?$/u.test(value)) {
      return invalid(`invalid_${key}`, `${key} must be a short code such as "US" or "en".`);
    }
  }
  const purpose = readTrimmedString(args, "purpose");
  if (purpose && purpose.length > TINYFISH_MAX_PURPOSE_CHARS) {
    return invalid(
      "invalid_purpose",
      `purpose must be at most ${TINYFISH_MAX_PURPOSE_CHARS} characters.`,
    );
  }

  const params: Record<string, string> = { query };
  if (location) params.location = location.toUpperCase();
  if (language) params.language = language.toLowerCase();
  if (includeDomains) params.include_domains = includeDomains as string;
  if (excludeDomains) params.exclude_domains = excludeDomains as string;
  if (recency !== undefined) params.recency_minutes = String(recency);
  if (afterDate) params.after_date = afterDate;
  if (beforeDate) params.before_date = beforeDate;
  if (domainType && domainType !== "web") params.domain_type = domainType;
  if (pubYearMin !== undefined) params.pub_year_min = String(pubYearMin).padStart(4, "0");
  if (pubYearMax !== undefined) params.pub_year_max = String(pubYearMax).padStart(4, "0");
  if (page !== undefined && page !== 0) params.page = String(page);
  if (purpose) params.purpose = purpose;

  return {
    count: (count as number | undefined) ?? defaultCount,
    params,
  };
}

function normalizeResultUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > RESULT_URL_MAX_CHARS) {
    return undefined;
  }
  try {
    const url = new URL(value);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.href.length > RESULT_URL_MAX_CHARS
    ) {
      return undefined;
    }
    return url.href === `${value}/` ? value : url.href;
  } catch {
    return undefined;
  }
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function describePaper(entry: Record<string, unknown>): string | undefined {
  const parts: string[] = [];
  const authors = Array.isArray(entry.authors)
    ? entry.authors.filter((author): author is string => typeof author === "string").slice(0, 6)
    : [];
  if (authors.length > 0) parts.push(`Authors: ${authors.join(", ")}`);
  const venue = readString(entry, "venue");
  if (venue) parts.push(`Venue: ${venue}`);
  if (typeof entry.year === "number" && Number.isInteger(entry.year))
    parts.push(`Year: ${entry.year}`);
  if (typeof entry.cited_by_count === "number" && Number.isInteger(entry.cited_by_count)) {
    parts.push(`Cited by: ${entry.cited_by_count}`);
  }
  const pdfUrl = normalizeResultUrl(entry.pdf_url);
  if (pdfUrl) parts.push(`PDF: ${pdfUrl}`);
  return parts.length > 0 ? parts.join("; ") : undefined;
}

function hashKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}

function resolveCacheTtlMs(searchConfig?: Record<string, unknown>): number {
  const minutes = searchConfig?.cacheTtlMinutes;
  const value =
    typeof minutes === "number" && Number.isFinite(minutes)
      ? Math.max(0, minutes)
      : DEFAULT_CACHE_TTL_MINUTES;
  return Math.round(value * 60_000);
}

function readCache(key: string): Record<string, unknown> | undefined {
  const entry = SEARCH_CACHE.get(key);
  if (!entry) {
    return undefined;
  }
  if (entry.expiresAt <= Date.now()) {
    SEARCH_CACHE.delete(key);
    return undefined;
  }
  return { ...entry.payload, cached: true };
}

function writeCache(key: string, payload: Record<string, unknown>, ttlMs: number): void {
  if (ttlMs <= 0) {
    return;
  }
  SEARCH_CACHE.delete(key);
  SEARCH_CACHE.set(key, { expiresAt: Date.now() + ttlMs, payload });
  while (SEARCH_CACHE.size > CACHE_MAX_ENTRIES) {
    const oldest = SEARCH_CACHE.keys().next().value;
    if (oldest === undefined) break;
    SEARCH_CACHE.delete(oldest);
  }
}

export function clearTinyFishSearchCache(): void {
  SEARCH_CACHE.clear();
}

export async function runTinyFishSearch(params: {
  cfg?: OpenClawConfig;
  searchConfig?: Record<string, unknown>;
  args: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  params.signal?.throwIfAborted();
  const apiKey = resolveTinyFishApiKey(params.cfg, "webSearch");
  if (!apiKey) {
    return {
      error: "missing_tinyfish_api_key",
      message: missingKeyMessage("web_search"),
      docs: "https://docs.tinyfish.ai/authentication",
    };
  }
  const configuredCount = readPositiveNumber(params.searchConfig?.maxResults);
  const defaultCount = Math.min(
    TINYFISH_MAX_SEARCH_COUNT,
    Math.floor(configuredCount ?? DEFAULT_SEARCH_COUNT),
  );
  const request = buildTinyFishSearchRequest(params.args, defaultCount);
  if (isSearchError(request)) {
    return request;
  }

  const cacheTtlMs = resolveCacheTtlMs(params.searchConfig);
  const cacheKey = JSON.stringify([
    "tinyfish-search",
    hashKey(apiKey),
    request.count,
    Object.entries(request.params).toSorted(([a], [b]) => a.localeCompare(b)),
  ]);
  if (cacheTtlMs > 0) {
    const cached = readCache(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const timeoutSeconds = Math.floor(
    readPositiveNumber(params.searchConfig?.timeoutSeconds) ?? DEFAULT_SEARCH_TIMEOUT_SECONDS,
  );
  const url = new URL(TINYFISH_SEARCH_ENDPOINT);
  for (const [key, value] of Object.entries(request.params)) {
    url.searchParams.set(key, value);
  }
  const start = Date.now();
  const payload = await requestTinyFishJson({
    url: url.toString(),
    method: "GET",
    apiKey,
    timeoutMs: Math.max(1, timeoutSeconds) * 1000,
    maxResponseBytes: SEARCH_RESPONSE_MAX_BYTES,
    label: "TinyFish Search",
    source: "web_search",
    ...(params.signal ? { signal: params.signal } : {}),
  });

  const rawResults = Array.isArray(payload.results) ? payload.results : [];
  let remaining = SEARCH_CONTENT_MAX_CHARS;
  let truncated = false;
  const wrapBounded = (value: string): string => {
    const bounded = truncateSanitizedExternalContent(value, Math.max(0, remaining));
    truncated ||= bounded.truncated;
    remaining -= bounded.text.length;
    return bounded.text ? wrapWebContent(bounded.text, "web_search") : "";
  };
  const results: Array<Record<string, unknown>> = [];
  for (const raw of rawResults) {
    if (results.length >= request.count) {
      break;
    }
    const entry = asRecord(raw);
    if (!entry) continue;
    const resultUrl = normalizeResultUrl(entry.url);
    if (!resultUrl) continue;
    const title = readString(entry, "title") ?? "";
    const snippet = readString(entry, "snippet");
    const paper =
      request.params.domain_type === "research_paper" ? describePaper(entry) : undefined;
    const description = [snippet, paper].filter(Boolean).join("\n");
    const date = readString(entry, "date");
    const siteName = readString(entry, "site_name") ?? readString(entry, "publisher");
    results.push({
      title: title ? wrapBounded(title) : "",
      url: resultUrl,
      description: description ? wrapBounded(description) : "",
      ...(date && PUBLISHED_RE.test(date) ? { published: date } : {}),
      ...(siteName ? { siteName: siteName.slice(0, 200) } : {}),
    });
  }

  const result: Record<string, unknown> = {
    query: request.params.query,
    provider: TINYFISH_PLUGIN_ID,
    count: results.length,
    tookMs: Date.now() - start,
    externalContent: {
      untrusted: true,
      source: "web_search",
      wrapped: true,
      provider: TINYFISH_PLUGIN_ID,
    },
    results,
    ...(truncated ? { truncated: true } : {}),
  };
  writeCache(cacheKey, result, cacheTtlMs);
  return result;
}
