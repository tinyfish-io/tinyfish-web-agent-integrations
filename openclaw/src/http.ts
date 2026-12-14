import {
  redactSensitiveText,
  truncateSanitizedExternalContent,
  wrapWebContent,
} from "openclaw/plugin-sdk/security-runtime";
import { fetchWithSsrFGuard, SsrFBlockedError } from "openclaw/plugin-sdk/ssrf-runtime";
import { asRecord, TINYFISH_PLUGIN_VERSION } from "./config.js";

const ERROR_BODY_MAX_BYTES = 8 * 1024;
const ERROR_DETAIL_MAX_CHARS = 1_000;
const API_KEY_HEADER = "X-API-Key";

export class TinyFishApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "TinyFishApiError";
    this.status = status;
    this.code = code;
  }
}

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<string> {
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
        throw new Error(`response exceeds ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}

export function redactApiKey(text: string, apiKey: string): string {
  const withoutKey = apiKey ? text.split(apiKey).join("[redacted]") : text;
  return redactSensitiveText(withoutKey);
}

const ERROR_CODE_RE = /^[A-Za-z0-9_.-]{1,64}$/u;

function parseJsonRecord(text: string): Record<string, unknown> | undefined {
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function describeErrorBody(text: string, fallback: string): { detail: string; code?: string } {
  const error = asRecord(parseJsonRecord(text)?.error);
  const code =
    typeof error?.code === "string" && ERROR_CODE_RE.test(error.code) ? error.code : undefined;
  const message = typeof error?.message === "string" ? error.message : undefined;
  if (code || message) {
    return { detail: [code, message].filter(Boolean).join(": "), code };
  }
  return { detail: text.trim() || fallback };
}

export type TinyFishRequest = {
  url: string;
  method: "GET" | "POST";
  apiKey: string;
  body?: Record<string, unknown>;
  timeoutMs: number;
  maxResponseBytes: number;
  label: "TinyFish Search" | "TinyFish Fetch";
  source: "web_search" | "web_fetch";
  signal?: AbortSignal;
};

export async function requestTinyFishJson(
  params: TinyFishRequest,
): Promise<Record<string, unknown>> {
  params.signal?.throwIfAborted();
  const endpoint = new URL(params.url);
  const headers: Record<string, string> = {
    Accept: "application/json",
    [API_KEY_HEADER]: params.apiKey,
    "User-Agent": `tinyfish-openclaw-plugin/${TINYFISH_PLUGIN_VERSION}`,
    "X-TF-Client-Name": "openclaw",
    "X-TF-Client-Version": TINYFISH_PLUGIN_VERSION,
    ...(params.body ? { "Content-Type": "application/json" } : {}),
  };
  const guarded = await fetchWithSsrFGuard({
    url: params.url,
    mode: "trusted_env_proxy",
    requireHttps: true,
    maxRedirects: 0,
    timeoutMs: params.timeoutMs,
    ...(params.signal ? { signal: params.signal } : {}),
    policy: {
      hostnameAllowlist: [endpoint.hostname],
      allowRfc2544BenchmarkRange: true,
      allowIpv6UniqueLocalRange: true,
    },
    capture: { sensitiveRequestHeaderNames: [API_KEY_HEADER] },
    auditContext: `tinyfish-${params.source}`,
    init: {
      method: params.method,
      headers,
      ...(params.body ? { body: JSON.stringify(params.body) } : {}),
    },
  }).catch((error: unknown) => {
    params.signal?.throwIfAborted();
    if (error instanceof SsrFBlockedError) {
      throw error;
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${params.label} request to ${endpoint.hostname} failed: ${redactApiKey(detail, params.apiKey).slice(0, 300)}`,
      { cause: error },
    );
  });
  const { response, release } = guarded;
  try {
    if (!response.ok) {
      const bodyText = await readBodyWithLimit(response, ERROR_BODY_MAX_BYTES).catch(() => "");
      const { detail, code } = describeErrorBody(
        bodyText,
        response.statusText.trim() || "request failed",
      );
      const safeDetail = wrapWebContent(
        truncateSanitizedExternalContent(
          redactApiKey(detail, params.apiKey),
          ERROR_DETAIL_MAX_CHARS,
        ).text,
        params.source,
      );
      throw new TinyFishApiError(
        `${params.label} API error (${response.status}): ${safeDetail}`,
        response.status,
        code,
      );
    }
    const text = await readBodyWithLimit(response, params.maxResponseBytes).catch(
      (error: unknown) => {
        throw new Error(
          `${params.label} API ${error instanceof Error ? error.message : "read failed"}`,
        );
      },
    );
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch (cause) {
      throw new Error(`${params.label} API returned malformed JSON`, { cause });
    }
    const record = asRecord(payload);
    if (!record) {
      throw new Error(`${params.label} API returned an unexpected response shape`);
    }
    params.signal?.throwIfAborted();
    return record;
  } finally {
    await release();
  }
}
