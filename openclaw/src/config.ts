import type { OpenClawConfig } from "openclaw/plugin-sdk/plugin-entry";
import { resolvePluginConfigObject } from "openclaw/plugin-sdk/plugin-config-runtime";
import { normalizeSecretInput } from "openclaw/plugin-sdk/secret-input";
import { assertPluginCapabilitySecretAvailable } from "openclaw/plugin-sdk/secret-input-runtime";
import { resolveReadOnlyEnvSecretRef } from "openclaw/plugin-sdk/secret-ref-readonly";

export const TINYFISH_PLUGIN_ID = "tinyfish";
export const TINYFISH_PLUGIN_VERSION = "0.1.0";
export const TINYFISH_API_KEY_ENV_VAR = "TINYFISH_API_KEY";

export const TINYFISH_SEARCH_ENDPOINT = "https://api.search.tinyfish.ai/";
export const TINYFISH_FETCH_ENDPOINT = "https://api.fetch.tinyfish.ai/";

export type TinyFishScope = "webSearch" | "webFetch";

export const TINYFISH_KEY_PATHS: Record<TinyFishScope, string> = {
  webSearch: "plugins.entries.tinyfish.config.webSearch.apiKey",
  webFetch: "plugins.entries.tinyfish.config.webFetch.apiKey",
};

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function resolveTinyFishScopeConfig(
  cfg: OpenClawConfig | undefined,
  scope: TinyFishScope,
): Record<string, unknown> | undefined {
  return asRecord(resolvePluginConfigObject(cfg, TINYFISH_PLUGIN_ID)?.[scope]);
}

export function resolveTinyFishApiKey(
  cfg: OpenClawConfig | undefined,
  scope: TinyFishScope,
): string | undefined {
  const sibling: TinyFishScope = scope === "webSearch" ? "webFetch" : "webSearch";
  const selected =
    resolveTinyFishScopeConfig(cfg, scope)?.apiKey !== undefined
      ? scope
      : resolveTinyFishScopeConfig(cfg, sibling)?.apiKey !== undefined
        ? sibling
        : scope;
  const path = TINYFISH_KEY_PATHS[selected];
  assertPluginCapabilitySecretAvailable(path);
  const resolved = resolveReadOnlyEnvSecretRef({
    value: resolveTinyFishScopeConfig(cfg, selected)?.apiKey,
    path,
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
  return normalizeSecretInput(process.env[TINYFISH_API_KEY_ENV_VAR]) || undefined;
}

export function missingKeyMessage(tool: "web_search" | "web_fetch"): string {
  const scope = tool === "web_search" ? "webSearch" : "webFetch";
  return `${tool} (tinyfish) needs a TinyFish API key. Set ${TINYFISH_API_KEY_ENV_VAR} in the Gateway environment, or configure plugins.entries.tinyfish.config.${scope}.apiKey.`;
}

export function readPositiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

export function readNonNegativeInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

type EnableCarrier = {
  plugins?: {
    enabled?: boolean;
    deny?: string[];
    allow?: string[];
    entries?: Record<string, { enabled?: boolean } & Record<string, unknown>>;
  };
};

export function enableTinyFishPlugin<T extends EnableCarrier>(cfg: T): T {
  if (cfg.plugins?.enabled === false || cfg.plugins?.deny?.includes(TINYFISH_PLUGIN_ID)) {
    return cfg;
  }
  const allow = cfg.plugins?.allow;
  return {
    ...cfg,
    plugins: {
      ...cfg.plugins,
      ...(Array.isArray(allow) && !allow.includes(TINYFISH_PLUGIN_ID)
        ? { allow: [...allow, TINYFISH_PLUGIN_ID] }
        : {}),
      entries: {
        ...cfg.plugins?.entries,
        [TINYFISH_PLUGIN_ID]: {
          ...cfg.plugins?.entries?.[TINYFISH_PLUGIN_ID],
          enabled: true,
        },
      },
    },
  };
}

export function setTinyFishScopeApiKey(
  configTarget: OpenClawConfig,
  scope: TinyFishScope,
  value: unknown,
): void {
  const target = configTarget as EnableCarrier & Record<string, unknown>;
  const plugins = (target.plugins ??= {});
  const entries = (plugins.entries ??= {});
  const entry = (entries[TINYFISH_PLUGIN_ID] ??= {});
  const pluginConfig = (asRecord(entry.config) ?? (entry.config = {})) as Record<string, unknown>;
  const scoped = (asRecord(pluginConfig[scope]) ?? (pluginConfig[scope] = {})) as Record<
    string,
    unknown
  >;
  scoped.apiKey = value;
}
