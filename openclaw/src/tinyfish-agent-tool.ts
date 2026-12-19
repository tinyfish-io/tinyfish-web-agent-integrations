import type {
  AnyAgentTool,
  OpenClawConfig,
  OpenClawPluginApi,
} from "openclaw/plugin-sdk/plugin-entry";
import {
  readTinyFishAgentRun,
  resolveTinyFishAgentMaxWaitMs,
  runTinyFishAgent,
} from "./tinyfish-agent-client.js";
import { assertTinyFishTargetAllowed } from "./tinyfish-target.js";
import {
  missingTinyFishApiKeyMessage,
  readTinyFishScopeConfig,
  resolveTinyFishApiKey,
  TINYFISH_AGENT_STATUS_TOOL_NAME,
  TINYFISH_AGENT_TOOL_NAME,
} from "./tinyfish-config.js";

const PROXY_COUNTRIES = ["US", "GB", "CA", "DE", "FR", "JP", "AU"] as const;
const GOAL_MAX_CHARS = 2_000;
const APPROVAL_GOAL_MAX_CHARS = 380;
const APPROVAL_TIMEOUT_MS = 120_000;
const EXECUTION_SLACK_MS = 30_000;

const TinyFishAgentSchema = {
  type: "object",
  properties: {
    url: { type: "string", description: "Website URL to start on." },
    goal: {
      type: "string",
      maxLength: GOAL_MAX_CHARS,
      description:
        'Plain-language task, including what to return and its shape, for example "Return the first 5 product names and prices as JSON".',
    },
    browser_profile: {
      type: "string",
      enum: ["lite", "stealth"],
      description: 'Use "stealth" for sites with bot protection. Default "lite".',
    },
    proxy_country_code: {
      type: "string",
      enum: [...PROXY_COUNTRIES],
      description: "Route through a proxy in this country.",
    },
    use_profile: {
      type: "boolean",
      description:
        "Run signed in with the user's default TinyFish browser profile (saved website sign-ins).",
    },
    profile_id: {
      type: "string",
      description: "Run signed in with this TinyFish browser profile. Find ids with the TinyFish list_profiles tool when it is available.",
    },
  },
  required: ["url", "goal"],
  additionalProperties: false,
} satisfies Record<string, unknown>;

const TinyFishAgentStatusSchema = {
  type: "object",
  properties: {
    run_id: { type: "string", description: "runId returned by tinyfish_agent." },
    cancel: { type: "boolean", description: "Stop the run before reading its status." },
  },
  required: ["run_id"],
  additionalProperties: false,
} satisfies Record<string, unknown>;

function readString(params: Record<string, unknown>, key: string): string {
  const value = params[key];
  return typeof value === "string" ? value.trim() : "";
}

const GATED_TINYFISH_MCP_TOOLS: Record<string, string> = {
  start_profile_setup_session: "Start a TinyFish browser profile setup session.",
  save_profile_setup_session: "Save a signed-in TinyFish browser profile.",
  cancel_profile_setup_session: "Cancel a TinyFish browser profile setup session.",
  run_deep_research_async: "Start a TinyFish deep research run.",
  create_monitor: "Create a recurring TinyFish monitor.",
  pause_monitor: "Pause a TinyFish monitor.",
  resume_monitor: "Resume a TinyFish monitor.",
  cancel_monitor: "Cancel a TinyFish monitor.",
};

const TINYFISH_MCP_TOOL_RE = /^(?:(?:mcp__)?tinyfish__)?([a-z0-9_]+)$/;

export function currentTinyFishConfig(api: OpenClawPluginApi): OpenClawConfig {
  return (api.runtime?.config?.current?.() as OpenClawConfig | undefined) ?? api.config;
}

function toolResult(payload: Record<string, unknown>) {
  return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
}

export function createTinyFishAgentTools(api: OpenClawPluginApi): AnyAgentTool[] {
  const agent = {
    name: TINYFISH_AGENT_TOOL_NAME,
    label: "TinyFish Web Agent",
    resultContentSource: "network" as const,
    description:
      "Hand a whole website task to a TinyFish web agent: it navigates, clicks, fills forms and extracts data across pages in a cloud browser, then returns the result as JSON. Use it when web_fetch cannot read a page (bot protection, sign-in, content behind clicks or forms), when no local browser is available, or to get structured data from a site in one call. Set browser_profile to stealth for sites that block bots. Ask the user before buying, posting, sending, or changing account settings. Uses TinyFish credits.",
    parameters: TinyFishAgentSchema,
    getExecutionTimeoutMs: () =>
      APPROVAL_TIMEOUT_MS + resolveTinyFishAgentMaxWaitMs(currentTinyFishConfig(api)) + EXECUTION_SLACK_MS,
    execute: async (
      _toolCallId: string,
      rawParams: Record<string, unknown>,
      signal?: AbortSignal,
      onUpdate?: (update: ReturnType<typeof toolResult>) => void,
    ) => {
      const url = readString(rawParams, "url");
      const goal = readString(rawParams, "goal");
      if (!url || !goal) {
        throw new Error("tinyfish_agent needs both url and goal.");
      }
      if (goal.length > GOAL_MAX_CHARS) {
        throw new Error(`goal must be at most ${GOAL_MAX_CHARS} characters.`);
      }
      const browserProfile = readString(rawParams, "browser_profile");
      const proxyCountryCode = readString(rawParams, "proxy_country_code").toUpperCase();
      const profileId = readString(rawParams, "profile_id");
      return toolResult(
        await runTinyFishAgent({
          cfg: currentTinyFishConfig(api),
          url,
          goal,
          ...(browserProfile === "stealth" || browserProfile === "lite" ? { browserProfile } : {}),
          ...(PROXY_COUNTRIES.some((code) => code === proxyCountryCode)
            ? { proxyCountryCode }
            : {}),
          ...(rawParams.use_profile === true ? { useProfile: true } : {}),
          ...(profileId ? { profileId } : {}),
          ...(signal ? { signal } : {}),
          onProgress: ({ runId, status: runStatus, streamingUrl }) =>
            onUpdate?.(
              toolResult({
                runId,
                status: runStatus,
                ...(streamingUrl ? { streamingUrl } : {}),
              }),
            ),
        }),
      );
    },
  };
  const status = {
    name: TINYFISH_AGENT_STATUS_TOOL_NAME,
    label: "TinyFish Web Agent Status",
    resultContentSource: "network" as const,
    description:
      "Read the status and result of a TinyFish web agent run by runId, or cancel it. Use after tinyfish_agent reports a run is still running. Free.",
    parameters: TinyFishAgentStatusSchema,
    execute: async (
      _toolCallId: string,
      rawParams: Record<string, unknown>,
      signal?: AbortSignal,
    ) =>
      toolResult(
        await readTinyFishAgentRun({
          cfg: currentTinyFishConfig(api),
          runId: readString(rawParams, "run_id"),
          ...(rawParams.cancel === true ? { cancel: true } : {}),
          ...(signal ? { signal } : {}),
        }),
      ),
  };
  return [agent as AnyAgentTool, status as AnyAgentTool];
}

export function tinyFishAgentApprovalMode(api: OpenClawPluginApi): "ask" | "signed-in" | "allow" {
  const configured = readTinyFishScopeConfig(currentTinyFishConfig(api), "webAgent")?.approval;
  return configured === "ask" || configured === "allow" ? configured : "signed-in";
}

export function buildTinyFishMcpApproval(toolName: string) {
  const match = TINYFISH_MCP_TOOL_RE.exec(toolName);
  const action = match?.[1];
  const summary = action ? GATED_TINYFISH_MCP_TOOLS[action] : undefined;
  if (!action || !summary) {
    return undefined;
  }
  return {
    requireApproval: {
      title: `Run TinyFish MCP tool ${action}`.slice(0, 80),
      description: summary,
      severity: "warning" as const,
      allowedDecisions: ["allow-once" as const, "deny" as const],
      timeoutMs: APPROVAL_TIMEOUT_MS,
      timeoutReason: `Nobody approved TinyFish ${action} in time, so it did not run.`,
    },
  };
}

export function buildTinyFishAgentApproval(api: OpenClawPluginApi, params: Record<string, unknown>) {
  let host: string;
  try {
    host = assertTinyFishTargetAllowed(readString(params, "url"), "agent").hostname;
  } catch (error) {
    return {
      block: true,
      blockReason: error instanceof Error ? error.message : "tinyfish_agent URL is not allowed.",
    };
  }
  if (!resolveTinyFishApiKey(currentTinyFishConfig(api), "webAgent")) {
    return { block: true, blockReason: missingTinyFishApiKeyMessage(TINYFISH_AGENT_TOOL_NAME) };
  }
  const goal = readString(params, "goal");
  if (goal.length > GOAL_MAX_CHARS) {
    return { block: true, blockReason: `goal must be at most ${GOAL_MAX_CHARS} characters.` };
  }
  const signedIn = params.use_profile === true || readString(params, "profile_id") !== "";
  const mode = tinyFishAgentApprovalMode(api);
  if (mode === "allow" || (mode === "signed-in" && !signedIn)) {
    return undefined;
  }
  if (goal.length > APPROVAL_GOAL_MAX_CHARS) {
    return {
      block: true,
      blockReason: `goal must be at most ${APPROVAL_GOAL_MAX_CHARS} characters when approval is required so the full goal can be shown.`,
    };
  }
  return {
    requireApproval: {
      title: `Run TinyFish web agent on ${host}`.slice(0, 80),
      description: `${signedIn ? "Signed in with your saved TinyFish profile. " : ""}Uses TinyFish credits. Goal: ${goal}`,
      severity: "warning" as const,
      allowedDecisions: ["allow-once" as const, "deny" as const],
      timeoutMs: APPROVAL_TIMEOUT_MS,
      timeoutReason:
        "Nobody approved the TinyFish web agent run in time, so it did not start and nothing was charged.",
    },
  };
}
