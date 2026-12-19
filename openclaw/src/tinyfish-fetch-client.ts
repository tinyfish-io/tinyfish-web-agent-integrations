import type { OpenClawConfig } from "openclaw/plugin-sdk/plugin-entry";
import {
  markdownToText,
  resolvePositiveTimeoutSeconds,
  truncateText,
  readJsonObjectResponse,
  withTinyFishEndpoint,
  wrapExternalContent,
} from "./tinyfish-runtime.js";
import { isRecord } from "openclaw/plugin-sdk/string-coerce-runtime";
import {
  missingTinyFishApiKeyMessage,
  readTinyFishScopeConfig,
  resolveTinyFishApiKey,
  tinyFishHeaders,
} from "./tinyfish-config.js";
import { appleDocsDataUrl, renderAppleDocs } from "./tinyfish-apple-docs.js";
import { tinyFishHttpError } from "./tinyfish-errors.js";
import { assertTinyFishTargetAllowed } from "./tinyfish-target.js";

const TINYFISH_FETCH_ENDPOINT = "https://api.fetch.tinyfish.ai";
const DEFAULT_FETCH_TIMEOUT_SECONDS = 60;
const DEFAULT_FETCH_MAX_CHARS = 50_000;
const FETCH_RESPONSE_MAX_BYTES = 32 * 1024 * 1024;
const FETCH_METADATA_MAX_CHARS = 2_000;
const FETCH_FINAL_URL_MAX_CHARS = 2_048;
const MAX_PER_URL_TIMEOUT_MS = 110_000;
const REQUEST_OVERHEAD_SECONDS = 15;

const FETCH_ERROR_HINTS: Record<string, string> = {
  target_http_error: "the page returned an error status",
  page_not_found: "the page was not found",
  target_unreachable: "the site could not be reached",
  timeout: "the page took too long to load",
  proxy_error: "the proxy connection failed",
  bot_blocked: "the site served a bot challenge",
  empty_content: "the page loaded but had no readable text",
  login_required: "the page requires a sign-in",
  content_too_large: "the document is too large",
  invalid_url: "the URL was rejected before fetching",
  invalid_redirect_url: "the page redirected to a URL that was rejected",
};

const JS_PLACEHOLDER_MAX_CHARS = 600;
const JS_PLACEHOLDER =
  /\b(?:please\s+)?(?:turn\s+on|enable)\s+javascript\b|\bjavascript\s+is\s+(?:required|disabled|not\s+enabled)\b|\byou\s+need\s+to\s+enable\s+javascript\b/i;

const FETCH_NEXT_STEPS: Record<string, string> = {
  bot_blocked: ' Try tinyfish_agent on this URL with browser_profile "stealth".',
  login_required: " Try tinyfish_agent with use_profile if the user has saved a sign-in for this site.",
  empty_content: " Try tinyfish_agent with a goal that says what to read from the page.",
  timeout: " Try tinyfish_agent with a goal that says what to read from the page.",
};

function normalizeFinalUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value || value.length > FETCH_FINAL_URL_MAX_CHARS) {
    return undefined;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

const TRANSIENT_ERRORS = new Set(["proxy_error", "timeout", "target_unreachable"]);
const CACHE_FALLBACK_ERRORS = new Set(["bot_blocked", "empty_content", "target_http_error"]);

type TinyFishPage = {
  text?: string;
  title?: string;
  finalUrl?: unknown;
  errorCode?: string;
  errorStatus?: number;
};

async function requestTinyFishPage(params: {
  apiKey: string;
  url: string;
  perUrlTimeoutMs: number;
  ttl?: number;
  signal?: AbortSignal;
}): Promise<TinyFishPage> {
  const headers = { ...tinyFishHeaders(params.apiKey), "Content-Type": "application/json" };
  const data = await withTinyFishEndpoint(
    {
      url: TINYFISH_FETCH_ENDPOINT,
      timeoutSeconds: Math.ceil(params.perUrlTimeoutMs / 1000) + REQUEST_OVERHEAD_SECONDS,
      ...(params.signal ? { signal: params.signal } : {}),
      init: {
        method: "POST",
        headers,
        body: JSON.stringify({
          urls: [params.url],
          format: "markdown",
          per_url_timeout_ms: params.perUrlTimeoutMs,
          ...(params.ttl !== undefined ? { ttl: params.ttl } : {}),
        }),
      },
    },
    async (response) => {
      if (!response.ok) {
        throw await tinyFishHttpError({
          service: "Fetch",
          response,
          headers,
          ...(params.signal ? { signal: params.signal } : {}),
        });
      }
      return await readJsonObjectResponse(response, "TinyFish fetch failed", FETCH_RESPONSE_MAX_BYTES);
    },
  );
  const result = (Array.isArray(data.results) ? data.results : []).find(isRecord);
  if (result) {
    return {
      text: typeof result.text === "string" ? result.text : "",
      ...(typeof result.title === "string" && result.title ? { title: result.title } : {}),
      finalUrl: result.final_url,
    };
  }
  const failure = (Array.isArray(data.errors) ? data.errors : []).find(isRecord);
  return {
    errorCode: typeof failure?.error === "string" ? failure.error : "no_result",
    ...(typeof failure?.status === "number" ? { errorStatus: failure.status } : {}),
  };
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
  assertTinyFishTargetAllowed(params.url, "fetch");
  const apiKey = resolveTinyFishApiKey(params.cfg, "webFetch");
  if (!apiKey) {
    throw new Error(missingTinyFishApiKeyMessage("web_fetch"));
  }
  const fetchConfig = readTinyFishScopeConfig(params.cfg, "webFetch");
  const timeoutSeconds = resolvePositiveTimeoutSeconds(
    fetchConfig?.timeoutSeconds,
    DEFAULT_FETCH_TIMEOUT_SECONDS,
  );
  const perUrlTimeoutMs = Math.min(timeoutSeconds * 1000, MAX_PER_URL_TIMEOUT_MS);
  const cacheTtl =
    typeof fetchConfig?.cacheTtlSeconds === "number" && fetchConfig.cacheTtlSeconds >= 0
      ? Math.floor(fetchConfig.cacheTtlSeconds)
      : typeof fetchConfig?.maxAgeSeconds === "number" && fetchConfig.maxAgeSeconds >= 0
        ? Math.floor(fetchConfig.maxAgeSeconds)
        : undefined;

  const deadline = Date.now() + perUrlTimeoutMs;
  const remainingTimeoutMs = () => Math.max(0, Math.min(perUrlTimeoutMs, deadline - Date.now()));
  const baseRequest = { apiKey, ...(params.signal ? { signal: params.signal } : {}) };

  const appleDataUrl = appleDocsDataUrl(params.url);
  const appleDocs =
    appleDataUrl && remainingTimeoutMs() > 0
      ? await requestTinyFishPage({
          ...baseRequest,
          perUrlTimeoutMs: remainingTimeoutMs(),
          url: appleDataUrl,
          ...(cacheTtl !== undefined ? { ttl: cacheTtl } : {}),
        })
          .then((page) => (page.text ? renderAppleDocs(page.text) : undefined))
          .catch(() => undefined)
      : undefined;

  let result: TinyFishPage;
  if (appleDocs) {
    result = { text: appleDocs.markdown, title: appleDocs.title, finalUrl: params.url };
  } else {
    const mainBudgetMs = remainingTimeoutMs();
    if (mainBudgetMs <= 0) {
      throw new Error(
        `TinyFish fetch failed: ${FETCH_ERROR_HINTS.timeout}.${FETCH_NEXT_STEPS.timeout}`,
      );
    }
    result = await requestTinyFishPage({
      ...baseRequest,
      perUrlTimeoutMs: mainBudgetMs,
      url: params.url,
      ...(cacheTtl !== undefined ? { ttl: cacheTtl } : {}),
    });
    const retryable =
      result.errorCode !== undefined &&
      (TRANSIENT_ERRORS.has(result.errorCode) ||
        (cacheTtl !== undefined && CACHE_FALLBACK_ERRORS.has(result.errorCode)));
    const retryBudgetMs = remainingTimeoutMs();
    if (retryable && retryBudgetMs >= 1_000) {
      params.signal?.throwIfAborted();
      const second = await requestTinyFishPage({
        ...baseRequest,
        perUrlTimeoutMs: retryBudgetMs,
        url: params.url,
      });
      if (second.text) {
        result = second;
      }
    }
  }
  if (result.errorCode !== undefined) {
    const code = result.errorCode;
    const status = result.errorStatus !== undefined ? ` (HTTP ${result.errorStatus})` : "";
    throw new Error(
      `TinyFish fetch failed: ${FETCH_ERROR_HINTS[code] ?? code}${status}.${FETCH_NEXT_STEPS[code] ?? ""}`,
    );
  }
  const markdown = result.text ?? "";
  if (!markdown.trim()) {
    throw new Error("TinyFish fetch returned no content.");
  }
  if (markdown.length <= JS_PLACEHOLDER_MAX_CHARS && JS_PLACEHOLDER.test(markdown)) {
    throw new Error(
      `TinyFish fetch failed: the page only returned a JavaScript placeholder.${FETCH_NEXT_STEPS.empty_content}`,
    );
  }

  const capRaw = params.cfg?.tools?.web?.fetch?.maxCharsCap;
  const maxChars = Math.floor(
    Math.min(
      params.maxChars ?? DEFAULT_FETCH_MAX_CHARS,
      typeof capRaw === "number" && capRaw > 0 ? capRaw : DEFAULT_FETCH_MAX_CHARS,
    ),
  );
  const limit = params.sourceMaxChars ?? maxChars;
  // Conversion never grows text, so nothing past the output limit can be returned anyway.
  const cut = params.extractMode === "text" && markdown.length > limit;
  const rawText =
    params.extractMode === "text" ? markdownToText(markdown.slice(0, limit)) : markdown;
  const finalUrl = normalizeFinalUrl(result.finalUrl) ?? params.url;
  const page = {
    url: params.url,
    finalUrl,
    extractor: "tinyfish",
    extractMode: params.extractMode,
    rawLength: rawText.length,
  };
  const title = result.title || undefined;
  if (params.sourceMaxChars !== undefined) {
    const sourceBounded = truncateText(rawText, params.sourceMaxChars);
    return { ...page, title, text: sourceBounded.text, truncated: sourceBounded.truncated || cut };
  }

  const bounded = truncateText(rawText, maxChars);
  const wrappedText = wrapExternalContent(bounded.text, {
    source: "web_fetch",
    includeWarning: false,
  });
  let truncated = bounded.truncated || cut;
  const wrappedTitle = title
    ? (() => {
        const boundedTitle = truncateText(title, FETCH_METADATA_MAX_CHARS);
        truncated ||= boundedTitle.truncated;
        return wrapExternalContent(boundedTitle.text, {
          source: "web_fetch",
          includeWarning: false,
        });
      })()
    : undefined;
  return {
    ...page,
    ...(wrappedTitle ? { title: wrappedTitle } : {}),
    externalContent: { untrusted: true, source: "web_fetch", wrapped: true },
    truncated,
    length: wrappedText.length,
    text: wrappedText,
  };
}
