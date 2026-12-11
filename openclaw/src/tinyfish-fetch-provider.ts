import { createLazyRuntimeModule } from "openclaw/plugin-sdk/lazy-runtime";
import {
  enablePluginInConfig,
  ensureRecord,
  setPluginScopeApiKey,
  type WebFetchProviderPlugin,
} from "./tinyfish-runtime.js";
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
    setConfiguredCredentialValue: (configTarget, value) =>
      setPluginScopeApiKey(configTarget, TINYFISH_PLUGIN_ID, "webFetch", value),
    applySelectionConfig: (config) => enablePluginInConfig(config, TINYFISH_PLUGIN_ID).config,
    createTool: ({ config }) => ({
      description: "Fetch a page with TinyFish, rendering JavaScript when the page needs it.",
      parameters: {},
      execute: async (args, executionContext) => {
        executionContext?.signal?.throwIfAborted();
        const sourceMaxChars = (executionContext as { sourceMaxChars?: unknown } | undefined)
          ?.sourceMaxChars;
        const { runTinyFishFetch } = await loadFetchClient();
        return await runTinyFishFetch({
          cfg: config,
          url: typeof args.url === "string" ? args.url : "",
          extractMode: args.extractMode === "text" ? "text" : "markdown",
          ...(typeof args.maxChars === "number" && args.maxChars > 0
            ? { maxChars: Math.floor(args.maxChars) }
            : {}),
          ...(typeof sourceMaxChars === "number" && sourceMaxChars > 0 ? { sourceMaxChars } : {}),
          ...(executionContext?.signal ? { signal: executionContext.signal } : {}),
        });
      },
    }),
  };
}
