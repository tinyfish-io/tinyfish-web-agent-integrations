import type { OpenClawConfig, OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";
import {
  asRecord,
  enableTinyFishPlugin,
  resolveTinyFishScopeConfig,
  setTinyFishScopeApiKey,
  TINYFISH_API_KEY_ENV_VAR,
  TINYFISH_KEY_PATHS,
  TINYFISH_PLUGIN_ID,
} from "./config.js";
import {
  TINYFISH_DOMAIN_TYPES,
  TINYFISH_MAX_PAGE,
  TINYFISH_MAX_RECENCY_MINUTES,
  TINYFISH_MAX_SEARCH_COUNT,
} from "./limits.js";

export type TinyFishWebSearchProvider = Parameters<
  OpenClawPluginApi["registerWebSearchProvider"]
>[0];
export type TinyFishWebFetchProvider = Parameters<OpenClawPluginApi["registerWebFetchProvider"]>[0];

const SIGNUP_URL = "https://agent.tinyfish.ai/api-keys";
const PLACEHOLDER = "sk-...";

const loadSearch = () => import("./search.js");
const loadFetch = () => import("./fetch.js");

const DomainListSchema = {
  type: "array",
  items: { type: "string" },
  maxItems: 50,
} as const;

export const TinyFishSearchSchema = {
  type: "object",
  properties: {
    query: {
      type: "string",
      description:
        "Search query (max 2000 characters). Prefer include_domains/exclude_domains over site: operators.",
    },
    count: {
      type: "integer",
      description: `Number of results to return (1-${TINYFISH_MAX_SEARCH_COUNT}).`,
      minimum: 1,
      maximum: TINYFISH_MAX_SEARCH_COUNT,
    },
    domain_type: {
      type: "string",
      enum: [...TINYFISH_DOMAIN_TYPES],
      description:
        'What to search: "web" (default), "news" for news articles, or "research_paper" for academic papers.',
    },
    recency_minutes: {
      type: "integer",
      description:
        "Only results from the past N minutes, for example 1440 for the last day. Not combinable with after_date/before_date.",
      minimum: 1,
      maximum: TINYFISH_MAX_RECENCY_MINUTES,
    },
    after_date: { type: "string", description: "Only results after this date (YYYY-MM-DD)." },
    before_date: { type: "string", description: "Only results before this date (YYYY-MM-DD)." },
    pub_year_min: {
      type: "integer",
      description: 'Earliest publication year, inclusive. Only with domain_type "research_paper".',
      minimum: 0,
      maximum: 9999,
    },
    pub_year_max: {
      type: "integer",
      description: 'Latest publication year, inclusive. Only with domain_type "research_paper".',
      minimum: 0,
      maximum: 9999,
    },
    include_domains: {
      ...DomainListSchema,
      description:
        'Only return results from these domains, for example ["github.com", "arxiv.org"].',
    },
    exclude_domains: {
      ...DomainListSchema,
      description: 'Remove results from these domains, for example ["pinterest.com"].',
    },
    location: {
      type: "string",
      description: 'Country code for geo-targeted results, for example "US" or "DE".',
    },
    language: { type: "string", description: 'Result language code, for example "en" or "ja".' },
    page: {
      type: "integer",
      description: `Result page, starting at 0 (max ${TINYFISH_MAX_PAGE}).`,
      minimum: 0,
      maximum: TINYFISH_MAX_PAGE,
    },
    purpose: {
      type: "string",
      description:
        "Optional short statement of why you are searching; TinyFish uses it to rank results.",
    },
  },
  required: ["query"],
  additionalProperties: false,
} as const;

export function createTinyFishWebSearchProvider(): TinyFishWebSearchProvider {
  return {
    id: TINYFISH_PLUGIN_ID,
    label: "TinyFish Search",
    hint: "Ranked web, news and research-paper results with domain and date filters",
    onboardingScopes: ["text-inference"],
    credentialLabel: "TinyFish API key",
    envVars: [TINYFISH_API_KEY_ENV_VAR],
    placeholder: PLACEHOLDER,
    signupUrl: SIGNUP_URL,
    docsUrl: "https://docs.tinyfish.ai/tinysearch/api/search",
    autoDetectOrder: 80,
    credentialPath: TINYFISH_KEY_PATHS.webSearch,
    inactiveSecretPaths: [TINYFISH_KEY_PATHS.webSearch],
    getCredentialValue: (searchConfig) => asRecord(searchConfig?.[TINYFISH_PLUGIN_ID])?.apiKey,
    setCredentialValue: (searchConfigTarget, value) => {
      const scoped = asRecord(searchConfigTarget[TINYFISH_PLUGIN_ID]) ?? {};
      scoped.apiKey = value;
      searchConfigTarget[TINYFISH_PLUGIN_ID] = scoped;
    },
    getConfiguredCredentialValue: (config) =>
      resolveTinyFishScopeConfig(config, "webSearch")?.apiKey,
    setConfiguredCredentialValue: (configTarget, value) =>
      setTinyFishScopeApiKey(configTarget, "webSearch", value),
    getConfiguredCredentialFallback: (config) => {
      const value = resolveTinyFishScopeConfig(config, "webFetch")?.apiKey;
      return value === undefined ? undefined : { path: TINYFISH_KEY_PATHS.webFetch, value };
    },
    applySelectionConfig: (config: OpenClawConfig) => {
      const enabled = enableTinyFishPlugin(config);
      if (enabled === config || enabled.tools?.web?.fetch?.provider) {
        return enabled;
      }
      return {
        ...enabled,
        tools: {
          ...enabled.tools,
          web: {
            ...enabled.tools?.web,
            fetch: { ...enabled.tools?.web?.fetch, provider: TINYFISH_PLUGIN_ID },
          },
        },
      };
    },
    createTool: (ctx) => ({
      description:
        "Search the web with TinyFish. Returns ranked results with titles, snippets and URLs. Supports news and research-paper search, recency and date windows, and include/exclude domain filters.",
      parameters: TinyFishSearchSchema,
      execute: async (args, executionContext) => {
        executionContext?.signal?.throwIfAborted();
        const { runTinyFishSearch } = await loadSearch();
        return await runTinyFishSearch({
          cfg: ctx.config,
          searchConfig: ctx.searchConfig,
          args,
          ...(executionContext?.signal ? { signal: executionContext.signal } : {}),
        });
      },
    }),
  };
}

export function createTinyFishWebFetchProvider(): TinyFishWebFetchProvider {
  return {
    id: TINYFISH_PLUGIN_ID,
    label: "TinyFish",
    hint: "Fetch pages as clean markdown through TinyFish, including JavaScript-rendered pages.",
    credentialLabel: "TinyFish API key",
    envVars: [TINYFISH_API_KEY_ENV_VAR],
    placeholder: PLACEHOLDER,
    signupUrl: SIGNUP_URL,
    docsUrl: "https://docs.tinyfish.ai/tinyfetch/api/fetch",
    autoDetectOrder: 80,
    credentialPath: TINYFISH_KEY_PATHS.webFetch,
    inactiveSecretPaths: [TINYFISH_KEY_PATHS.webFetch],
    getCredentialValue: () => undefined,
    setCredentialValue: () => {},
    getConfiguredCredentialValue: (config) =>
      resolveTinyFishScopeConfig(config, "webFetch")?.apiKey,
    setConfiguredCredentialValue: (configTarget, value) =>
      setTinyFishScopeApiKey(configTarget, "webFetch", value),
    getConfiguredCredentialFallback: (config) => {
      const value = resolveTinyFishScopeConfig(config, "webSearch")?.apiKey;
      return value === undefined ? undefined : { path: TINYFISH_KEY_PATHS.webSearch, value };
    },
    applySelectionConfig: (config: OpenClawConfig) => enableTinyFishPlugin(config),
    createTool: ({ config }) => ({
      description: "Fetch a page as markdown through TinyFish.",
      parameters: {},
      execute: async (args, executionContext) => {
        executionContext?.signal?.throwIfAborted();
        const sourceMaxChars = (executionContext as { sourceMaxChars?: unknown } | undefined)
          ?.sourceMaxChars;
        const { runTinyFishFetch } = await loadFetch();
        return await runTinyFishFetch({
          cfg: config,
          url: typeof args.url === "string" ? args.url : "",
          extractMode: args.extractMode === "text" ? "text" : "markdown",
          ...(typeof args.maxChars === "number" ? { maxChars: args.maxChars } : {}),
          ...(typeof sourceMaxChars === "number" && sourceMaxChars > 0 ? { sourceMaxChars } : {}),
          ...(executionContext?.signal ? { signal: executionContext.signal } : {}),
        });
      },
    }),
  };
}
