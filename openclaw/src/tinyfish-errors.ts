import { ProviderHttpError, readProviderResponseErrorText } from "openclaw/plugin-sdk/provider-http";
import { asOptionalRecord } from "openclaw/plugin-sdk/string-coerce-runtime";
import { TINYFISH_SIGNUP_URL } from "./tinyfish-config.js";

const ERROR_BODY_LIMIT_BYTES = 8 * 1024;
const ERROR_DETAIL_MAX_CHARS = 500;

const STATUS_HINTS: Record<number, string> = {
  401: `Check the TinyFish API key, or create a new one at ${TINYFISH_SIGNUP_URL}.`,
  402: "The TinyFish account is out of free allowance or wallet credit. Top up at https://agent.tinyfish.ai?source=openclaw.",
  429: "TinyFish rate limit reached.",
};

function parseErrorBody(body: string): { code?: string; message?: string } {
  try {
    const error = asOptionalRecord(asOptionalRecord(JSON.parse(body))?.error);
    return {
      code: typeof error?.code === "string" ? error.code : undefined,
      message: typeof error?.message === "string" ? error.message.trim() : undefined,
    };
  } catch {
    return {};
  }
}

export async function tinyFishHttpError(params: {
  service: "Search" | "Fetch" | "Agent";
  response: Response;
  headers: Record<string, string>;
  signal?: AbortSignal;
}): Promise<ProviderHttpError> {
  const { response } = params;
  const body = await readProviderResponseErrorText(
    response,
    ERROR_BODY_LIMIT_BYTES,
    params.headers,
    params.signal,
  ).catch(() => "");
  const parsed = parseErrorBody(body);
  const detail = (parsed.message || body.trim() || response.statusText || "request failed").slice(
    0,
    ERROR_DETAIL_MAX_CHARS,
  );
  const retryAfter = response.headers.get("retry-after")?.trim();
  const hint = [
    STATUS_HINTS[response.status],
    response.status === 429 && retryAfter ? `Retry after ${retryAfter} seconds.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const sentence = hint && !/[.!?]$/.test(detail) ? `${detail}.` : detail;
  return new ProviderHttpError(
    `TinyFish ${params.service} failed (${response.status}): ${sentence}${hint ? ` ${hint}` : ""}`,
    {
      status: response.status,
      ...(parsed.code ? { code: parsed.code } : {}),
      ...(retryAfter && /^\d+$/.test(retryAfter)
        ? { retryAfterMs: Number(retryAfter) * 1000 }
        : {}),
    },
  );
}
