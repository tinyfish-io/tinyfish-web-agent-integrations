import type { OpenClawConfig } from "openclaw/plugin-sdk/config-contracts";
import { normalizeSecretInput } from "openclaw/plugin-sdk/secret-input";
import { resolveReadOnlyEnvSecretRef } from "openclaw/plugin-sdk/secret-ref-readonly";
import { asOptionalRecord } from "openclaw/plugin-sdk/string-coerce-runtime";

export const TINYFISH_PLUGIN_ID = "tinyfish";
export const TINYFISH_API_KEY_ENV_VAR = "TINYFISH_API_KEY";
export const TINYFISH_FREE_PROVIDER_ID = "tinyfish-free";
export const TINYFISH_MCP_ENDPOINT = "https://agent.tinyfish.ai/mcp";
export const TINYFISH_PLUGIN_VERSION = "0.1.0";
export const TINYFISH_SIGNUP_URL = "https://agent.tinyfish.ai/api-keys?source=openclaw";
export const TINYFISH_DOCS_URL = "https://docs.tinyfish.ai";
export const TINYFISH_SEARCH_CREDENTIAL_PATH = "plugins.entries.tinyfish.config.webSearch.apiKey";
export const TINYFISH_FETCH_CREDENTIAL_PATH = "plugins.entries.tinyfish.config.webFetch.apiKey";

export const TINYFISH_AGENT_CREDENTIAL_PATH = "plugins.entries.tinyfish.config.webAgent.apiKey";
export const TINYFISH_AGENT_TOOL_NAME = "tinyfish_agent";
export const TINYFISH_AGENT_STATUS_TOOL_NAME = "tinyfish_agent_status";

export type TinyFishScope = "webSearch" | "webFetch" | "webAgent";

const SCOPES: readonly TinyFishScope[] = ["webSearch", "webFetch", "webAgent"];

const CREDENTIAL_PATHS: Record<TinyFishScope, string> = {
  webSearch: TINYFISH_SEARCH_CREDENTIAL_PATH,
  webFetch: TINYFISH_FETCH_CREDENTIAL_PATH,
  webAgent: TINYFISH_AGENT_CREDENTIAL_PATH,
};

export function readTinyFishScopeConfig(
  cfg: OpenClawConfig | undefined,
  scope: TinyFishScope,
): Record<string, unknown> | undefined {
  const entry = asOptionalRecord(cfg?.plugins?.entries?.[TINYFISH_PLUGIN_ID]);
  return asOptionalRecord(asOptionalRecord(entry?.config)?.[scope]);
}

export function readConfiguredTinyFishApiKey(
  cfg: OpenClawConfig | undefined,
  scope: TinyFishScope,
): unknown {
  return readTinyFishScopeConfig(cfg, scope)?.apiKey;
}

export function resolveTinyFishApiKey(
  cfg: OpenClawConfig | undefined,
  scope: TinyFishScope,
): string | undefined {
  const selected =
    [scope, ...SCOPES.filter((candidate) => candidate !== scope)].find(
      (candidate) => readConfiguredTinyFishApiKey(cfg, candidate) !== undefined,
    ) ?? scope;
  const value = readConfiguredTinyFishApiKey(cfg, selected);
  if (value !== undefined) {
    const resolved = resolveReadOnlyEnvSecretRef({
      value,
      path: CREDENTIAL_PATHS[selected],
      cfg,
      expectedEnvId: TINYFISH_API_KEY_ENV_VAR,
      normalizeValue: normalizeSecretInput,
    });
    if (resolved.status === "available") {
      return resolved.value;
    }
    if (resolved.status === "blocked") {
      return undefined;
    }
  }
  return normalizeSecretInput(process.env[TINYFISH_API_KEY_ENV_VAR]) || undefined;
}

const TOOL_SCOPES = {
  web_search: "webSearch",
  web_fetch: "webFetch",
  tinyfish_agent: "webAgent",
} as const satisfies Record<string, TinyFishScope>;

export function missingTinyFishApiKeyMessage(tool: keyof typeof TOOL_SCOPES): string {
  const label = tool === TINYFISH_AGENT_TOOL_NAME ? tool : `${tool} (tinyfish)`;
  return `${label} needs a TinyFish API key. Create one at ${TINYFISH_SIGNUP_URL}, then set ${TINYFISH_API_KEY_ENV_VAR} in the Gateway environment or configure ${CREDENTIAL_PATHS[TOOL_SCOPES[tool]]}.`;
}

export function tinyFishHeaders(apiKey: string): Record<string, string> {
  return {
    Accept: "application/json",
    "X-API-Key": apiKey,
    "X-TF-Client-Name": "openclaw",
    "X-TF-Client-Version": TINYFISH_PLUGIN_VERSION,
  };
}
