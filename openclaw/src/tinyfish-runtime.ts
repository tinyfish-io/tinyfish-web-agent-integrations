import { createHash } from "node:crypto";
import type { OpenClawConfig, OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";
import {
  wrapExternalContent as wrapCoreExternalContent,
  wrapWebContent as wrapCoreWebContent,
} from "openclaw/plugin-sdk/security-runtime";
import { fetchWithSsrFGuard, SsrFBlockedError } from "openclaw/plugin-sdk/ssrf-runtime";

export type WebSearchProviderPlugin = Parameters<OpenClawPluginApi["registerWebSearchProvider"]>[0];
export type WebFetchProviderPlugin = Parameters<OpenClawPluginApi["registerWebFetchProvider"]>[0];
export type SearchConfigRecord = Record<string, unknown>;

export const DEFAULT_SEARCH_COUNT = 5;
const DEFAULT_SEARCH_TIMEOUT_SECONDS = 30;
const DEFAULT_SEARCH_CACHE_TTL_MINUTES = 15;
const SEARCH_CACHE_MAX_ENTRIES = 100;

export const WEB_SEARCH_QUERY_COUNT_PROPERTIES = {
  query: { type: "string", description: "Search query string." },
  count: {
    type: "integer",
    description: "Number of results to return (1-10).",
    minimum: 1,
    maximum: 10,
  },
} as const;

export class TinyFishApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly retryAfterMs?: number;

  constructor(message: string, options: { status: number; code?: string; retryAfterMs?: number }) {
    super(message);
    this.name = "TinyFishApiError";
    this.status = options.status;
    if (options.code !== undefined) {
      this.code = options.code;
    }
    if (options.retryAfterMs !== undefined) {
      this.retryAfterMs = options.retryAfterMs;
    }
  }
}

export async function withTinyFishEndpoint<T>(
  params: { url: string; timeoutSeconds: number; signal?: AbortSignal; init: RequestInit },
  run: (response: Response) => Promise<T>,
): Promise<T> {
  params.signal?.throwIfAborted();
  const endpoint = new URL(params.url);
  const sensitiveHeaders = Object.keys((params.init.headers ?? {}) as Record<string, string>).filter(
    (name) => name.toLowerCase() === "x-api-key" || name.toLowerCase() === "authorization",
  );
  let guarded: Awaited<ReturnType<typeof fetchWithSsrFGuard>>;
  try {
    guarded = await fetchWithSsrFGuard({
      url: params.url,
      mode: "trusted_env_proxy",
      requireHttps: true,
      maxRedirects: 0,
      timeoutMs: params.timeoutSeconds * 1000,
      ...(params.signal ? { signal: params.signal } : {}),
      policy: {
        hostnameAllowlist: [endpoint.hostname],
        allowRfc2544BenchmarkRange: true,
        allowIpv6UniqueLocalRange: true,
      },
      capture: { sensitiveRequestHeaderNames: sensitiveHeaders },
      auditContext: "tinyfish",
      init: params.init,
    });
  } catch (error) {
    params.signal?.throwIfAborted();
    if (error instanceof SsrFBlockedError) {
      throw error;
    }
    throw new Error(`Request to ${endpoint.hostname} failed.`, { cause: error });
  }
  try {
    return await run(guarded.response);
  } finally {
    await guarded.release();
  }
}

export async function readResponseTextWithLimit(
  response: Response,
  maxBytes: number,
  label: string,
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    return "";
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`${label} response exceeds ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}

export async function readJsonObjectResponse(
  response: Response,
  label: string,
  maxBytes: number,
): Promise<Record<string, unknown>> {
  const text = await readResponseTextWithLimit(response, maxBytes, label);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new Error(`${label} returned malformed JSON`, { cause });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} returned an unexpected response shape`);
  }
  return parsed as Record<string, unknown>;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

const searchCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();

export function buildSearchCacheKey(parts: ReadonlyArray<string | number>): string {
  return JSON.stringify(parts);
}

export function readCachedSearchPayload(
  key: string,
  ttlMs: number,
): Record<string, unknown> | undefined {
  if (ttlMs <= 0) {
    return undefined;
  }
  const entry = searchCache.get(key);
  if (!entry) {
    return undefined;
  }
  if (entry.expiresAt <= Date.now()) {
    searchCache.delete(key);
    return undefined;
  }
  return { ...entry.payload, cached: true };
}

export function writeCachedSearchPayload(
  key: string,
  payload: Record<string, unknown>,
  ttlMs: number,
): void {
  if (ttlMs <= 0) {
    return;
  }
  if (searchCache.size >= SEARCH_CACHE_MAX_ENTRIES) {
    const oldest = searchCache.keys().next();
    if (!oldest.done) {
      searchCache.delete(oldest.value);
    }
  }
  searchCache.set(key, { expiresAt: Date.now() + ttlMs, payload });
}

export function clearSearchCache(): void {
  searchCache.clear();
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function resolveSearchCacheTtlMs(searchConfig: SearchConfigRecord | undefined): number {
  return (
    (nonNegativeNumber(searchConfig?.cacheTtlMinutes) ?? DEFAULT_SEARCH_CACHE_TTL_MINUTES) * 60_000
  );
}

export function resolvePositiveTimeoutSeconds(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

export function resolveSearchTimeoutSeconds(searchConfig: SearchConfigRecord | undefined): number {
  return resolvePositiveTimeoutSeconds(searchConfig?.timeoutSeconds, DEFAULT_SEARCH_TIMEOUT_SECONDS);
}

export function resolveSiteName(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || undefined;
  } catch {
    return undefined;
  }
}

export function externalContentStamp(provider: string) {
  return { untrusted: true, source: "web_search", wrapped: true, provider } as const;
}

export function wrapWebContent(text: string, source: "web_search" | "web_fetch"): string {
  return wrapCoreWebContent(text, source);
}

export function wrapExternalContent(
  text: string,
  options: { source: "web_fetch" | "browser"; includeWarning?: boolean },
): string {
  return wrapCoreExternalContent(text, options);
}

export function truncateText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) {
    return { text, truncated: false };
  }
  let end = Math.max(0, maxChars);
  const last = text.charCodeAt(end - 1);
  if (end > 0 && last >= 0xd800 && last <= 0xdbff) {
    end -= 1;
  }
  return { text: text.slice(0, end), truncated: true };
}

// Every scan stops at the next opener or line end, so hostile input stays linear.
export function markdownToText(markdown: string): string {
  return markdown
    .replace(/^[ \t]{0,3}```[^\n]*\n?/gmu, "")
    .replace(/!?\[([^[\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/gu, "$1")
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gmu, "")
    .replace(/^[ \t]{0,3}>[ \t]?/gmu, "")
    .replace(/^[ \t]*[-*+][ \t]+/gmu, "- ")
    .replace(/(\*\*|__)(.*?)\1/gu, "$2")
    .replace(/`([^`]*)`/gu, "$1")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

export function readStringParam(
  args: Record<string, unknown>,
  key: string,
  options: { required: true },
): string;
export function readStringParam(args: Record<string, unknown>, key: string): string | undefined;
export function readStringParam(
  args: Record<string, unknown>,
  key: string,
  options?: { required?: boolean },
): string | undefined {
  const value = args[key];
  const text = typeof value === "string" ? value.trim() : "";
  if (!text && options?.required) {
    throw new Error(`${key} is required.`);
  }
  return text || undefined;
}

export function readStringArrayParam(
  args: Record<string, unknown>,
  key: string,
): string[] | undefined {
  const value = args[key];
  if (typeof value === "string") {
    return value.trim() ? [value.trim()] : undefined;
  }
  if (!Array.isArray(value)) {
    return undefined;
  }
  const items = value.filter((item): item is string => typeof item === "string" && !!item.trim());
  return items.length ? items : undefined;
}

export function readPositiveIntegerParam(
  args: Record<string, unknown>,
  key: string,
  options: { max?: number; message?: string } = {},
): number | undefined {
  const value = args[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  const parsed = typeof value === "string" && value.trim() ? Number(value) : value;
  if (
    typeof parsed !== "number" ||
    !Number.isInteger(parsed) ||
    parsed < 1 ||
    (options.max !== undefined && parsed > options.max)
  ) {
    throw new Error(options.message ?? `${key} must be a positive integer.`);
  }
  return parsed;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function parseIsoDateRange(params: {
  rawDateAfter?: string;
  rawDateBefore?: string;
  invalidDateAfterMessage: string;
  invalidDateBeforeMessage: string;
  invalidDateRangeMessage: string;
}):
  | { dateAfter?: string; dateBefore?: string }
  | { error: string; message: string; docs: string } {
  const docs = "https://docs.tinyfish.ai";
  if (params.rawDateAfter && !isIsoDate(params.rawDateAfter)) {
    return { error: "invalid_date", message: params.invalidDateAfterMessage, docs };
  }
  if (params.rawDateBefore && !isIsoDate(params.rawDateBefore)) {
    return { error: "invalid_date", message: params.invalidDateBeforeMessage, docs };
  }
  if (params.rawDateAfter && params.rawDateBefore && params.rawDateAfter > params.rawDateBefore) {
    return { error: "invalid_date_range", message: params.invalidDateRangeMessage, docs };
  }
  return {
    ...(params.rawDateAfter ? { dateAfter: params.rawDateAfter } : {}),
    ...(params.rawDateBefore ? { dateBefore: params.rawDateBefore } : {}),
  };
}

export function ensureRecord(target: Record<string, unknown>, key: string): Record<string, unknown> {
  const existing = target[key];
  if (existing && typeof existing === "object" && !Array.isArray(existing)) {
    return existing as Record<string, unknown>;
  }
  const created: Record<string, unknown> = {};
  target[key] = created;
  return created;
}

export function enablePluginInConfig(
  config: OpenClawConfig,
  pluginId: string,
): { config: OpenClawConfig; enabled: boolean } {
  if (config.plugins?.enabled === false || config.plugins?.deny?.includes(pluginId)) {
    return { config, enabled: false };
  }
  const allow = config.plugins?.allow;
  return {
    enabled: true,
    config: {
      ...config,
      plugins: {
        ...config.plugins,
        ...(Array.isArray(allow) && !allow.includes(pluginId) ? { allow: [...allow, pluginId] } : {}),
        entries: {
          ...config.plugins?.entries,
          [pluginId]: { ...config.plugins?.entries?.[pluginId], enabled: true },
        },
      },
    },
  };
}

export function setPluginScopeApiKey(
  configTarget: OpenClawConfig,
  pluginId: string,
  scope: string,
  value: unknown,
): void {
  const plugins = ensureRecord(configTarget as Record<string, unknown>, "plugins");
  const entry = ensureRecord(ensureRecord(plugins, "entries"), pluginId);
  ensureRecord(ensureRecord(entry, "config"), scope).apiKey = value;
}
