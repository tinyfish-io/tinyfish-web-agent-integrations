import type { OpenClawConfig } from "openclaw/plugin-sdk/config-contracts";
import {
  ProviderHttpError,
  readProviderJsonObjectResponse,
} from "openclaw/plugin-sdk/provider-http";
import {
  truncateText,
  withStrictWebToolsEndpoint,
  wrapExternalContent,
} from "openclaw/plugin-sdk/provider-web-fetch";
import { isRecord } from "openclaw/plugin-sdk/string-coerce-runtime";
import {
  missingTinyFishApiKeyMessage,
  readTinyFishScopeConfig,
  resolveTinyFishApiKey,
  tinyFishHeaders,
} from "./tinyfish-config.js";
import { tinyFishHttpError } from "./tinyfish-errors.js";
import { assertTinyFishTargetAllowed } from "./tinyfish-target.js";

const TINYFISH_AGENT_ORIGIN = "https://agent.tinyfish.ai";
const REQUEST_TIMEOUT_SECONDS = 30;
const RESPONSE_MAX_BYTES = 8 * 1024 * 1024;
const POLL_INTERVAL_MS = 3_000;
const DEFAULT_MAX_WAIT_SECONDS = 300;
const MAX_WAIT_SECONDS_CAP = 900;
const RESULT_MAX_CHARS = 20_000;
const TERMINAL_STATUSES = new Set(["COMPLETED", "FAILED", "CANCELLED"]);
const RUN_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export type TinyFishAgentRunParams = {
  cfg?: OpenClawConfig;
  url: string;
  goal: string;
  browserProfile?: "lite" | "stealth";
  proxyCountryCode?: string;
  useProfile?: boolean;
  profileId?: string;
  signal?: AbortSignal;
  onProgress?: (run: { runId: string; status: string; streamingUrl?: string }) => void;
  pollIntervalMs?: number;
};

function requireApiKey(cfg: OpenClawConfig | undefined): string {
  const apiKey = resolveTinyFishApiKey(cfg, "webAgent");
  if (!apiKey) {
    throw new Error(missingTinyFishApiKeyMessage("tinyfish_agent"));
  }
  return apiKey;
}

async function agentRequest(params: {
  apiKey: string;
  method: "GET" | "POST";
  path: string;
  body?: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const headers = {
    ...tinyFishHeaders(params.apiKey),
    ...(params.body ? { "Content-Type": "application/json" } : {}),
  };
  return await withStrictWebToolsEndpoint(
    {
      url: `${TINYFISH_AGENT_ORIGIN}${params.path}`,
      timeoutSeconds: REQUEST_TIMEOUT_SECONDS,
      ...(params.signal ? { signal: params.signal } : {}),
      init: {
        method: params.method,
        headers,
        ...(params.body ? { body: JSON.stringify(params.body) } : {}),
      },
    },
    async ({ response }) => {
      if (!response.ok) {
        throw await tinyFishHttpError({
          service: "Agent",
          response,
          headers,
          ...(params.signal ? { signal: params.signal } : {}),
        });
      }
      return await readProviderJsonObjectResponse(response, "TinyFish Agent failed", {
        maxBytes: RESPONSE_MAX_BYTES,
      });
    },
  );
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function wrapUntrusted(value: unknown, maxChars: number): { text: string; truncated: boolean } {
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  const bounded = truncateText(raw ?? "", maxChars);
  return {
    text: wrapExternalContent(bounded.text, { source: "browser", includeWarning: false }),
    truncated: bounded.truncated,
  };
}

function absoluteSetupUrl(hint: unknown): Record<string, unknown> | undefined {
  if (!isRecord(hint)) {
    return undefined;
  }
  const setupUrl = typeof hint.setup_url === "string" ? hint.setup_url : undefined;
  return {
    ...(typeof hint.message === "string"
      ? { message: wrapUntrusted(hint.message, 500).text }
      : {}),
    ...(setupUrl?.startsWith("/")
      ? { setupUrl: `${TINYFISH_AGENT_ORIGIN}${setupUrl}` }
      : httpUrl(setupUrl)
        ? { setupUrl: httpUrl(setupUrl) }
        : {}),
  };
}

function httpUrl(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

export function summarizeTinyFishRun(run: Record<string, unknown>): Record<string, unknown> {
  const status = typeof run.status === "string" ? run.status.toUpperCase() : "UNKNOWN";
  const error = isRecord(run.error) ? run.error : undefined;
  const errorMessage =
    typeof run.error === "string"
      ? run.error
      : typeof error?.message === "string"
        ? error.message
        : undefined;
  const result =
    run.result === undefined || run.result === null
      ? undefined
      : wrapUntrusted(run.result, RESULT_MAX_CHARS);
  const profileHint = absoluteSetupUrl(run.profile_hint) ?? absoluteSetupUrl(error?.profile_hint);
  const streamingUrl = httpUrl(run.streaming_url);
  return {
    runId: typeof run.run_id === "string" ? run.run_id : undefined,
    status,
    ...(result ? { result: result.text } : {}),
    ...(result?.truncated ? { truncated: true } : {}),
    ...(errorMessage ? { error: wrapUntrusted(errorMessage, 2_000).text } : {}),
    ...(profileHint ? { profileHint } : {}),
    ...(streamingUrl ? { streamingUrl } : {}),
    externalContent: { untrusted: true, source: "browser", wrapped: true, provider: "tinyfish" },
  };
}

export function resolveTinyFishAgentMaxWaitMs(cfg: OpenClawConfig | undefined): number {
  const configured = readTinyFishScopeConfig(cfg, "webAgent")?.maxWaitSeconds;
  const seconds =
    typeof configured === "number" && Number.isFinite(configured) && configured > 0
      ? Math.min(configured, MAX_WAIT_SECONDS_CAP)
      : DEFAULT_MAX_WAIT_SECONDS;
  return seconds * 1000;
}

const RECOVERY_NOTE =
  "Check this run with tinyfish_agent_status before doing anything else; do not start the task again.";

async function stopRun(apiKey: string, runId: string): Promise<Record<string, unknown>> {
  try {
    await agentRequest({ apiKey, method: "POST", path: `/v1/runs/${runId}/cancel` });
    return summarizeTinyFishRun(
      await agentRequest({ apiKey, method: "GET", path: `/v1/runs/${runId}` }),
    );
  } catch {
    return {
      runId,
      status: "UNKNOWN",
      error: "Could not confirm the run stopped, so it may still be active and billing.",
      note: RECOVERY_NOTE,
    };
  }
}

async function waitForRun(params: {
  apiKey: string;
  runId: string;
  maxWaitMs: number;
  pollIntervalMs: number;
  onPoll?: (status: string) => void;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const deadline = Date.now() + params.maxWaitMs;
  let latest: Record<string, unknown> = { run_id: params.runId, status: "PENDING" };
  while (Date.now() < deadline) {
    await sleep(params.pollIntervalMs, params.signal);
    try {
      latest = await agentRequest({
        apiKey: params.apiKey,
        method: "GET",
        path: `/v1/runs/${params.runId}`,
        ...(params.signal ? { signal: params.signal } : {}),
      });
    } catch (error) {
      if (params.signal?.aborted) {
        throw error;
      }
      const status = isRecord(error) && typeof error.status === "number" ? error.status : undefined;
      if (status !== undefined && status >= 400 && status < 500 && status !== 429) {
        return {
          runId: params.runId,
          status: "UNKNOWN",
          error: error instanceof Error ? error.message : "TinyFish Agent status check failed.",
          note: RECOVERY_NOTE,
        };
      }
      continue;
    }
    const status = String(latest.status ?? "").toUpperCase();
    if (TERMINAL_STATUSES.has(status)) {
      return summarizeTinyFishRun(latest);
    }
    params.onPoll?.(status || "RUNNING");
  }
  return {
    ...summarizeTinyFishRun(latest),
    note: `Still running on TinyFish after ${Math.round(params.maxWaitMs / 1000)}s. Call tinyfish_agent_status with this runId to get the result; do not start the task again.`,
  };
}

async function startRun(
  request: Parameters<typeof agentRequest>[0],
): Promise<Record<string, unknown>> {
  try {
    return await agentRequest(request);
  } catch (error) {
    if (error instanceof ProviderHttpError) {
      throw error;
    }
    throw new Error(
      "TinyFish Agent did not confirm the run started, so it may be running. Check recent runs at https://agent.tinyfish.ai before trying again, and ask the user if you can't tell.",
      { cause: error },
    );
  }
}

export async function runTinyFishAgent(
  params: TinyFishAgentRunParams,
): Promise<Record<string, unknown>> {
  params.signal?.throwIfAborted();
  assertTinyFishTargetAllowed(params.url, "agent");
  const apiKey = requireApiKey(params.cfg);
  const started = await startRun({
    apiKey,
    method: "POST",
    path: "/v1/automation/run-async",
    body: {
      url: params.url,
      goal: params.goal,
      browser_profile: params.browserProfile ?? "lite",
      api_integration: "openclaw",
      ...(params.proxyCountryCode
        ? { proxy_config: { enabled: true, country_code: params.proxyCountryCode } }
        : {}),
      ...(params.useProfile || params.profileId ? { use_profile: true } : {}),
      ...(params.profileId ? { profile_id: params.profileId } : {}),
    },
    ...(params.signal ? { signal: params.signal } : {}),
  });
  const runId = typeof started.run_id === "string" ? started.run_id : "";
  if (!RUN_ID_PATTERN.test(runId)) {
    throw new Error("TinyFish Agent did not return a run id.");
  }
  const streamingUrl = httpUrl(started.streaming_url);
  let reported = "";
  const report = (status: string) => {
    if (status === reported) {
      return;
    }
    reported = status;
    params.onProgress?.({ runId, status, ...(streamingUrl ? { streamingUrl } : {}) });
  };
  report("PENDING");

  try {
    return await waitForRun({
      apiKey,
      runId,
      maxWaitMs: resolveTinyFishAgentMaxWaitMs(params.cfg),
      pollIntervalMs: params.pollIntervalMs ?? POLL_INTERVAL_MS,
      onPoll: report,
      ...(params.signal ? { signal: params.signal } : {}),
    });
  } catch (error) {
    if (!params.signal?.aborted) {
      throw error;
    }
    return await stopRun(apiKey, runId);
  }
}

export async function readTinyFishAgentRun(params: {
  cfg?: OpenClawConfig;
  runId: string;
  cancel?: boolean;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  params.signal?.throwIfAborted();
  if (!RUN_ID_PATTERN.test(params.runId)) {
    throw new Error("run_id is not a valid TinyFish run id.");
  }
  const apiKey = requireApiKey(params.cfg);
  if (params.cancel) {
    await agentRequest({
      apiKey,
      method: "POST",
      path: `/v1/runs/${params.runId}/cancel`,
      ...(params.signal ? { signal: params.signal } : {}),
    });
  }
  return summarizeTinyFishRun(
    await agentRequest({
      apiKey,
      method: "GET",
      path: `/v1/runs/${params.runId}`,
      ...(params.signal ? { signal: params.signal } : {}),
    }),
  );
}
