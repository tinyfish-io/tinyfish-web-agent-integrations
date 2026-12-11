import { ensureRecord } from "openclaw/plugin-sdk/collection-input-runtime";
import { createLazyRuntimeModule } from "openclaw/plugin-sdk/lazy-runtime";
import { readPositiveIntegerParam } from "openclaw/plugin-sdk/param-readers";
import {
  enablePluginInConfig,
  type WebFetchProviderPlugin,
} from "openclaw/plugin-sdk/provider-web-fetch-contract";
import {
  readConfiguredTinyFishApiKey,
  TINYFISH_API_KEY_ENV_VAR,
  TINYFISH_DOCS_URL,
  TINYFISH_FETCH_CREDENTIAL_PATH,
  TINYFISH_PLUGIN_ID,
  TINYFISH_SEARCH_CREDENTIAL_PATH,
  TINYFISH_SIGNUP_URL,
} from "./tinyfish-config.js";

const loadFetchClient = createLazyRuntimeModule(() => import("./tinyfish-fetch-client.js"));

export function createTinyFishWebFetchProvider(): WebFetchProviderPlugin {
  return {
    id: TINYFISH_PLUGIN_ID,
    label: "TinyFish Fetch",
    hint: "Reads JavaScript-heavy pages in a real browser and returns clean Markdown",
    autoDetectOrder: 60,
    credentialLabel: "TinyFish API key",
    envVars: [TINYFISH_API_KEY_ENV_VAR],
    placeholder: "TinyFish API key",
    signupUrl: TINYFISH_SIGNUP_URL,
    docsUrl: TINYFISH_DOCS_URL,
    credentialPath: TINYFISH_FETCH_CREDENTIAL_PATH,
    inactiveSecretPaths: [TINYFISH_FETCH_CREDENTIAL_PATH],
    getCredentialValue: (fetchConfig) => {
      const scoped = fetchConfig?.[TINYFISH_PLUGIN_ID];
      return scoped && typeof scoped === "object" && !Array.isArray(scoped)
        ? (scoped as { apiKey?: unknown }).apiKey
        : undefined;
    },
    setCredentialValue: (fetchConfigTarget, value) => {
      ensureRecord(fetchConfigTarget, TINYFISH_PLUGIN_ID).apiKey = value;
    },
    getConfiguredCredentialValue: (config) => readConfiguredTinyFishApiKey(config, "webFetch"),
    getConfiguredCredentialFallback: (config) => {
      const value = readConfiguredTinyFishApiKey(config, "webSearch");
      return value === undefined ? undefined : { path: TINYFISH_SEARCH_CREDENTIAL_PATH, value };
    },
    setConfiguredCredentialValue: (configTarget, value) => {
      const entries = ((configTarget.plugins ??= {}).entries ??= {});
      const pluginConfig = ((entries[TINYFISH_PLUGIN_ID] ??= {}).config ??= {});
      ensureRecord(pluginConfig, "webFetch").apiKey = value;
    },
    applySelectionConfig: (config) => enablePluginInConfig(config, TINYFISH_PLUGIN_ID).config,
    createTool: ({ config }) => ({
      description: "Fetch a page with TinyFish, rendering JavaScript when the page needs it.",
      parameters: {},
      execute: async (args, executionContext) => {
        executionContext?.signal?.throwIfAborted();
        const { runTinyFishFetch } = await loadFetchClient();
        return await runTinyFishFetch({
          cfg: config,
          url: typeof args.url === "string" ? args.url : "",
          extractMode: args.extractMode === "text" ? "text" : "markdown",
          maxChars: readPositiveIntegerParam(args, "maxChars"),
          sourceMaxChars: executionContext?.sourceMaxChars,
          ...(executionContext?.signal ? { signal: executionContext.signal } : {}),
        });
      },
    }),
  };
}
