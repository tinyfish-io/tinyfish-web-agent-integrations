import { redactSensitiveText } from "openclaw/plugin-sdk/security-runtime";
import { asOptionalRecord } from "openclaw/plugin-sdk/string-coerce-runtime";
import { TINYFISH_SIGNUP_URL } from "./tinyfish-config.js";
import {
  readResponseTextWithLimit,
  TinyFishApiError,
  wrapExternalContent,
  wrapWebContent,
} from "./tinyfish-runtime.js";

const ERROR_BODY_LIMIT_BYTES = 8 * 1024;
const ERROR_DETAIL_MAX_CHARS = 500;
const ERROR_CODE = /^[A-Za-z0-9_.-]{1,64}$/;

const STATUS_HINTS: Record<number, string> = {
  401: `Check the TinyFish API key, or create a new one at ${TINYFISH_SIGNUP_URL}.`,
  402: "The TinyFish account is out of free allowance or wallet credit. Top up at https://agent.tinyfish.ai?source=openclaw.",
  429: "TinyFish rate limit reached.",
};

function parseErrorBody(body: string): { code?: string; message?: string } {
  try {
    const error = asOptionalRecord(asOptionalRecord(JSON.parse(body))?.error);
    return {
      ...(typeof error?.code === "string" && ERROR_CODE.test(error.code)
        ? { code: error.code }
        : {}),
      ...(typeof error?.message === "string" ? { message: error.message.trim() } : {}),
    };
  } catch {
    return {};
  }
}

function redact(text: string, secrets: Record<string, string>): string {
  let out = text;
  for (const secret of Object.values(secrets)) {
    if (secret.length >= 8) {
      out = out.split(secret).join("[redacted]");
    }
  }
  return redactSensitiveText(out);
}

export async function tinyFishHttpError(params: {
  service: "Search" | "Fetch" | "Agent";
  response: Response;
  headers: Record<string, string>;
  signal?: AbortSignal;
}): Promise<TinyFishApiError> {
  const { response } = params;
  const body = await readResponseTextWithLimit(
    response,
    ERROR_BODY_LIMIT_BYTES,
    `TinyFish ${params.service}`,
  ).catch(() => "");
  const parsed = parseErrorBody(body);
  const detail = redact(
    parsed.message || body.trim() || response.statusText || "request failed",
    params.headers,
  ).slice(0, ERROR_DETAIL_MAX_CHARS);
  const retryAfter = response.headers.get("retry-after")?.trim();
  const hint = [
    STATUS_HINTS[response.status],
    response.status === 429 && retryAfter ? `Retry after ${retryAfter} seconds.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const wrappedDetail =
    params.service === "Search"
      ? wrapWebContent(detail, "web_search")
      : params.service === "Fetch"
        ? wrapWebContent(detail, "web_fetch")
        : wrapExternalContent(detail, { source: "browser", includeWarning: false });
  return new TinyFishApiError(
    `TinyFish ${params.service} failed (${response.status}): ${wrappedDetail}${hint ? ` ${hint}` : ""}`,
    {
      status: response.status,
      ...(parsed.code ? { code: parsed.code } : {}),
      ...(retryAfter && /^\d+$/.test(retryAfter) ? { retryAfterMs: Number(retryAfter) * 1000 } : {}),
    },
  );
}
