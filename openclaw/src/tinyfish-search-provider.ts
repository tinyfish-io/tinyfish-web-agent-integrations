import { createLazyRuntimeModule } from "openclaw/plugin-sdk/lazy-runtime";
import {
  createWebSearchProviderContractFields,
  enablePluginInConfig,
  WEB_SEARCH_QUERY_COUNT_PROPERTIES,
  type WebSearchProviderPlugin,
} from "openclaw/plugin-sdk/provider-web-search-contract";
import {
  readConfiguredTinyFishApiKey,
  TINYFISH_API_KEY_ENV_VAR,
  TINYFISH_DOCS_URL,
  TINYFISH_FETCH_CREDENTIAL_PATH,
  TINYFISH_FREE_PROVIDER_ID,
  TINYFISH_PLUGIN_ID,
  TINYFISH_SEARCH_CREDENTIAL_PATH,
  TINYFISH_SIGNUP_URL,
} from "./tinyfish-config.js";

const loadSearchRuntime = createLazyRuntimeModule(
  () => import("./tinyfish-search-provider.runtime.js"),
);

const TinyFishSearchSchema = {
  type: "object",
  properties: {
    ...WEB_SEARCH_QUERY_COUNT_PROPERTIES,
    freshness: {
      type: "string",
      enum: ["day", "week", "month", "year"],
      description: 'Only results from the last "day", "week", "month", or "year".',
    },
    date_after: {
      type: "string",
      description: "Only results published on or after this date (YYYY-MM-DD).",
    },
    date_before: {
      type: "string",
      description: "Only results published on or before this date (YYYY-MM-DD).",
    },
    domain_filter: {
      type: "array",
      items: { type: "string" },
      description:
        'Domains to search, for example ["github.com"]. Prefix a domain with "-" to exclude it.',
    },
    include_domains: {
      type: "array",
      items: { type: "string" },
      description: "Only return results from these domains, for example [\"github.com\"].",
    },
    exclude_domains: {
      type: "array",
      items: { type: "string" },
      description: "Never return results from these domains.",
    },
    type: {
      type: "string",
      enum: ["web", "news", "research_paper"],
      description: 'Result type: "web" (default), "news", or "research_paper".',
    },
    country: {
      type: "string",
      description: 'Two-letter country code for localized results, for example "US" or "DE".',
    },
    language: {
      type: "string",
      description: 'Language code for results, for example "en" or "ja".',
    },
  },
  additionalProperties: false,
} satisfies Record<string, unknown>;

export function createTinyFishWebSearchProvider(): WebSearchProviderPlugin {
  return {
    id: TINYFISH_PLUGIN_ID,
    label: "TinyFish Search",
    hint: "Web, news and research-paper search built for agents, with domain and date filters",
    autoDetectOrder: 85,
    onboardingScopes: ["text-inference"],
    credentialLabel: "TinyFish API key",
    envVars: [TINYFISH_API_KEY_ENV_VAR],
    placeholder: "TinyFish API key",
    signupUrl: TINYFISH_SIGNUP_URL,
    docsUrl: TINYFISH_DOCS_URL,
    credentialPath: TINYFISH_SEARCH_CREDENTIAL_PATH,
    ...createWebSearchProviderContractFields({
      credentialPath: TINYFISH_SEARCH_CREDENTIAL_PATH,
      searchCredential: { type: "scoped", scopeId: TINYFISH_PLUGIN_ID },
      configuredCredential: { pluginId: TINYFISH_PLUGIN_ID },
    }),
    applySelectionConfig: (config) => {
      const enabled = enablePluginInConfig(config, TINYFISH_PLUGIN_ID);
      if (!enabled.enabled || enabled.config.tools?.web?.fetch?.provider) {
        return enabled.config;
      }
      return {
        ...enabled.config,
        tools: {
          ...enabled.config.tools,
          web: {
            ...enabled.config.tools?.web,
            fetch: { ...enabled.config.tools?.web?.fetch, provider: TINYFISH_PLUGIN_ID },
          },
        },
      };
    },
    getConfiguredCredentialFallback: (config) => {
      const value = readConfiguredTinyFishApiKey(config, "webFetch");
      return value === undefined ? undefined : { path: TINYFISH_FETCH_CREDENTIAL_PATH, value };
    },
    createTool: (ctx) => ({
      description:
        "Search the web with TinyFish. Returns ranked results with titles, snippets and URLs. Supports domain filters, date filters, and news or research-paper results.",
      parameters: TinyFishSearchSchema,
      execute: async (args, context) => {
        context?.signal?.throwIfAborted();
        const { executeTinyFishSearch } = await loadSearchRuntime();
        return await executeTinyFishSearch(ctx, args, context?.signal);
      },
    }),
  };
}

export function createTinyFishFreeWebSearchProvider(): WebSearchProviderPlugin {
  return {
    id: TINYFISH_FREE_PROVIDER_ID,
    label: "TinyFish Search (Free)",
    hint: "Free web search from TinyFish, no API key or account needed",
    onboardingScopes: ["text-inference"],
    requiresCredential: false,
    envVars: [],
    placeholder: "(no key needed)",
    signupUrl: TINYFISH_SIGNUP_URL,
    docsUrl: TINYFISH_DOCS_URL,
    credentialPath: "",
    ...createWebSearchProviderContractFields({
      credentialPath: "",
      searchCredential: { type: "scoped", scopeId: TINYFISH_FREE_PROVIDER_ID },
      selectionPluginId: TINYFISH_PLUGIN_ID,
    }),
    createTool: (ctx) => ({
      description:
        "Search the web with TinyFish's free tier (no API key). Returns ranked results with titles, snippets and URLs. Supports domain filters, date filters, and news or research-paper results.",
      parameters: TinyFishSearchSchema,
      execute: async (args, context) => {
        context?.signal?.throwIfAborted();
        const { executeTinyFishSearch } = await loadSearchRuntime();
        return await executeTinyFishSearch(ctx, args, context?.signal, { keyless: true });
      },
    }),
  };
}
