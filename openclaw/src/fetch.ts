import type { OpenClawConfig } from "openclaw/plugin-sdk/plugin-entry";
import {
  truncateSanitizedExternalContent,
  wrapExternalContent,
} from "openclaw/plugin-sdk/security-runtime";
import { isBlockedHostnameOrIp, SsrFBlockedError } from "openclaw/plugin-sdk/ssrf-runtime";
import {
  asRecord,
  missingKeyMessage,
  readNonNegativeInteger,
  readPositiveNumber,
  resolveTinyFishApiKey,
  resolveTinyFishScopeConfig,
  TINYFISH_FETCH_ENDPOINT,
} from "./config.js";
import { requestTinyFishJson } from "./http.js";

const DEFAULT_FETCH_TIMEOUT_SECONDS = 60;
const MAX_PER_URL_TIMEOUT_MS = 110_000;
const FETCH_RESPONSE_MAX_BYTES = 32 * 1024 * 1024;
const DEFAULT_FETCH_MAX_CHARS = 50_000;
const METADATA_MAX_CHARS = 4_000;
const RESULT_URL_MAX_CHARS = 2_048;
const FETCH_ERROR_CODE_RE = /^[a-z_]{1,64}$/u;

export function assertTinyFishFetchTargetAllowed(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SsrFBlockedError("Invalid URL supplied to TinyFish fetch");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SsrFBlockedError(
      `Blocked non-HTTP(S) protocol in TinyFish fetch URL: ${parsed.protocol}`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new SsrFBlockedError("Blocked TinyFish fetch URL with embedded credentials");
  }
  if (isBlockedHostnameOrIp(parsed.hostname)) {
    throw new SsrFBlockedError(
      `Blocked hostname or private/internal IP in TinyFish fetch URL: ${parsed.hostname}`,
    );
  }
  return parsed;
}

function normalizeFinalUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > RESULT_URL_MAX_CHARS) {
    return undefined;
  }
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

// Every scan stops at the next opener or line end, so hostile input stays linear.
export function markdownToPlainText(markdown: string): string {
  return markdown
    .replace(/^[ \t]{0,3}```[^\n]*\n?/gmu, "")
    .replace(/!?\[([^[\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/gu, "$1")
    .replace(/\[([^[\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/gu, "$1")
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gmu, "")
    .replace(/^[ \t]{0,3}>[ \t]?/gmu, "")
    .replace(/^[ \t]*[-*+][ \t]+/gmu, "- ")
    .replace(/(\*\*|__)(.*?)\1/gu, "$2")
    .replace(/`([^`]*)`/gu, "$1")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

function truncateRaw(text: string, maxChars: number): { text: string; truncated: boolean } {
  return text.length <= maxChars
    ? { text, truncated: false }
    : { text: text.slice(0, maxChars), truncated: true };
}

export async function runTinyFishFetch(params: {
  cfg?: OpenClawConfig;
  url: string;
  extractMode: "markdown" | "text";
  maxChars?: number;
  sourceMaxChars?: number;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  params.signal?.throwIfAborted();
  assertTinyFishFetchTargetAllowed(params.url);
  const apiKey = resolveTinyFishApiKey(params.cfg, "webFetch");
  if (!apiKey) {
    throw new Error(missingKeyMessage("web_fetch"));
  }
  const fetchConfig = resolveTinyFishScopeConfig(params.cfg, "webFetch");
  const timeoutSeconds = Math.floor(
    readPositiveNumber(fetchConfig?.timeoutSeconds) ?? DEFAULT_FETCH_TIMEOUT_SECONDS,
  );
  const timeoutMs = Math.max(1, timeoutSeconds) * 1000;
  const perUrlTimeoutMs = Math.min(MAX_PER_URL_TIMEOUT_MS, Math.max(1_000, timeoutMs - 5_000));
  const ttl = readNonNegativeInteger(fetchConfig?.maxAgeSeconds);

  const start = Date.now();
  const payload = await requestTinyFishJson({
    url: TINYFISH_FETCH_ENDPOINT,
    method: "POST",
    apiKey,
    timeoutMs,
    maxResponseBytes: FETCH_RESPONSE_MAX_BYTES,
    label: "TinyFish Fetch",
    source: "web_fetch",
    body: {
      urls: [params.url],
      format: "markdown",
      per_url_timeout_ms: perUrlTimeoutMs,
      ...(ttl !== undefined ? { ttl } : {}),
    },
    ...(params.signal ? { signal: params.signal } : {}),
  });

  const result = Array.isArray(payload.results) ? asRecord(payload.results[0]) : undefined;
  if (!result) {
    const failure = Array.isArray(payload.errors) ? asRecord(payload.errors[0]) : undefined;
    const code =
      typeof failure?.error === "string" && FETCH_ERROR_CODE_RE.test(failure.error)
        ? failure.error
        : "unknown_error";
    const status =
      typeof failure?.status === "number" && Number.isInteger(failure.status)
        ? failure.status
        : undefined;
    throw new Error(
      `TinyFish Fetch could not read this URL: ${code}${status !== undefined ? ` (HTTP ${status})` : ""}.`,
    );
  }
  const markdown = typeof result.text === "string" ? result.text : "";
  if (!markdown.trim()) {
    throw new Error("TinyFish Fetch returned no content.");
  }
  const capRaw = params.cfg?.tools?.web?.fetch?.maxCharsCap;
  const maxChars = Math.floor(
    Math.min(
      readPositiveNumber(params.maxChars) ?? DEFAULT_FETCH_MAX_CHARS,
      readPositiveNumber(capRaw) ?? DEFAULT_FETCH_MAX_CHARS,
    ),
  );
  const limit = params.sourceMaxChars ?? maxChars;
  // Conversion never grows text, so nothing past the output limit can be returned anyway.
  const cut = params.extractMode === "text" && markdown.length > limit;
  const rawText =
    params.extractMode === "text" ? markdownToPlainText(markdown.slice(0, limit)) : markdown;
  const page = {
    url: params.url,
    finalUrl: normalizeFinalUrl(result.final_url) ?? params.url,
    status: 200,
    extractor: "tinyfish",
    extractMode: params.extractMode,
    rawLength: rawText.length,
    tookMs: Date.now() - start,
  };
  const title =
    typeof result.title === "string" && result.title.trim() ? result.title.trim() : undefined;

  if (params.sourceMaxChars !== undefined) {
    const source = truncateRaw(rawText, params.sourceMaxChars);
    return {
      ...page,
      ...(title ? { title: title.slice(0, METADATA_MAX_CHARS) } : {}),
      text: source.text,
      truncated: source.truncated || cut,
    };
  }

  const bounded = truncateSanitizedExternalContent(rawText, maxChars);
  const text = wrapExternalContent(bounded.text, { source: "web_fetch", includeWarning: false });
  return {
    ...page,
    ...(title
      ? {
          title: wrapExternalContent(
            truncateSanitizedExternalContent(title, METADATA_MAX_CHARS).text,
            {
              source: "web_fetch",
              includeWarning: false,
            },
          ),
        }
      : {}),
    externalContent: { untrusted: true, source: "web_fetch", wrapped: true },
    truncated: bounded.truncated || cut,
    length: text.length,
    text,
  };
}
