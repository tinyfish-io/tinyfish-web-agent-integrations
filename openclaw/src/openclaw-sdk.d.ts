declare module "openclaw/plugin-sdk/collection-input-runtime" {
  export function ensureRecord(target: Record<string, unknown>, key: string): Record<string, unknown>;
}

declare module "openclaw/plugin-sdk/node-crypto-runtime" {
  export function sha256Hex(value: string): string;
}

declare module "openclaw/plugin-sdk/response-limit-runtime" {
  export function readResponseWithLimit(
    response: Response,
    maxBytes: number,
    options?: { onOverflow?: (params: { maxBytes: number }) => Error },
  ): Promise<Uint8Array>;
}

declare module "openclaw/plugin-sdk/provider-http" {
  export class ProviderHttpError extends Error {
    constructor(
      message: string,
      options: { status?: number; code?: string; retryAfterMs?: number },
    );
  }
  export function readProviderResponseErrorText(
    response: Response,
    maxBytes: number,
    headers?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<string>;
  export function readProviderJsonObjectResponse(
    response: Response,
    label: string,
    options?: { maxBytes?: number },
  ): Promise<Record<string, unknown>>;
}

declare module "openclaw/plugin-sdk/provider-web-search" {
  export type SearchConfigRecord = Record<string, unknown> & {
    maxResults?: number;
    timeoutSeconds?: number;
    cacheTtlMinutes?: number;
  };
  export const DEFAULT_SEARCH_COUNT: number;
  export function buildSearchCacheKey(parts: Array<string | number | boolean | undefined>): string;
  export function readCachedSearchPayload(
    cacheKey: string,
    ttlMs?: number,
  ): Record<string, unknown> | undefined;
  export function writeCachedSearchPayload(
    cacheKey: string,
    payload: Record<string, unknown>,
    ttlMs: number,
  ): void;
  export function resolveSearchCacheTtlMs(searchConfig?: SearchConfigRecord): number;
  export function resolveSearchTimeoutSeconds(searchConfig?: SearchConfigRecord): number;
  export function resolveSiteName(url: string | undefined): string | undefined;
  export function externalContentStamp(provider: string): {
    untrusted: true;
    source: "web_search";
    wrapped: true;
    provider: string;
  };
  export function parseIsoDateRange(params: {
    rawDateAfter?: string;
    rawDateBefore?: string;
    invalidDateAfterMessage: string;
    invalidDateBeforeMessage: string;
    invalidDateRangeMessage: string;
  }):
    | { dateAfter?: string; dateBefore?: string }
    | { error: string; message: string; docs: string };
  export function readStringParam(
    params: Record<string, unknown>,
    key: string,
    options: { required: true },
  ): string;
  export function readStringParam(
    params: Record<string, unknown>,
    key: string,
    options?: { required?: boolean },
  ): string | undefined;
  export function readStringArrayParam(
    params: Record<string, unknown>,
    key: string,
  ): string[] | undefined;
  export function readPositiveIntegerParam(
    params: Record<string, unknown>,
    key: string,
    options?: { max?: number; message?: string },
  ): number | undefined;
  export function wrapWebContent(text: string, source: "web_search" | "web_fetch"): string;
  export function withTrustedWebSearchEndpoint<T>(
    params: {
      url: string;
      timeoutSeconds: number;
      signal?: AbortSignal;
      init: RequestInit;
    },
    run: (response: Response) => Promise<T>,
  ): Promise<T>;
}

declare module "openclaw/plugin-sdk/provider-web-fetch" {
  export function markdownToText(markdown: string): string;
  export function wrapExternalContent(
    content: string,
    options: {
      source: "api" | "browser" | "web_search" | "web_fetch" | "unknown";
      includeWarning?: boolean;
    },
  ): string;
  export function truncateText(
    text: string,
    maxChars: number,
  ): { text: string; truncated: boolean };
  export function resolvePositiveTimeoutSeconds(value: unknown, fallback: number): number;
  export function withStrictWebToolsEndpoint<T>(
    params: {
      url: string;
      timeoutSeconds: number;
      signal?: AbortSignal;
      init: RequestInit;
    },
    run: (result: { response: Response; finalUrl: string }) => Promise<T>,
  ): Promise<T>;
}

declare module "openclaw/plugin-sdk/provider-web-search-contract" {
  import type { OpenClawConfig } from "openclaw/plugin-sdk/config-contracts";
  import type { WebProviderPluginBase, WebToolDefinition } from "openclaw/plugin-sdk/tinyfish-local-web-types";
  export type WebSearchProviderPlugin = WebProviderPluginBase & {
    onboardingScopes?: readonly "text-inference"[];
    createTool: (ctx: {
      config?: OpenClawConfig;
      searchConfig?: Record<string, unknown>;
    }) => WebToolDefinition<{ signal?: AbortSignal }> | null;
  };
  export const WEB_SEARCH_QUERY_COUNT_PROPERTIES: {
    readonly query: { readonly type: "string"; readonly description: string };
    readonly count: {
      readonly type: "integer";
      readonly description: string;
      readonly minimum: 1;
      readonly maximum: 10;
    };
  };
  export function createWebSearchProviderContractFields(options: {
    credentialPath: string;
    searchCredential: { type: "scoped"; scopeId: string } | { type: "top-level" };
    configuredCredential?: { pluginId: string };
    selectionPluginId?: string;
  }): Pick<
    WebSearchProviderPlugin,
    "inactiveSecretPaths" | "getCredentialValue" | "setCredentialValue"
  > &
    Partial<
      Pick<
        WebSearchProviderPlugin,
        "applySelectionConfig" | "getConfiguredCredentialValue" | "setConfiguredCredentialValue"
      >
    >;
  export function enablePluginInConfig(
    config: OpenClawConfig,
    pluginId: string,
  ): { config: OpenClawConfig; enabled: boolean };
}

declare module "openclaw/plugin-sdk/provider-web-fetch-contract" {
  import type { OpenClawConfig } from "openclaw/plugin-sdk/config-contracts";
  import type { WebProviderPluginBase, WebToolDefinition } from "openclaw/plugin-sdk/tinyfish-local-web-types";
  export type WebFetchProviderPlugin = WebProviderPluginBase & {
    createTool: (ctx: {
      config?: OpenClawConfig;
      fetchConfig?: Record<string, unknown>;
    }) => WebToolDefinition<{ signal?: AbortSignal; sourceMaxChars?: number }> | null;
  };
  export function enablePluginInConfig(
    config: OpenClawConfig,
    pluginId: string,
  ): { config: OpenClawConfig; enabled: boolean };
}

declare module "openclaw/plugin-sdk/tinyfish-local-web-types" {
  import type { OpenClawConfig } from "openclaw/plugin-sdk/config-contracts";
  export type WebToolDefinition<Context> = {
    description: string;
    parameters: Record<string, unknown>;
    execute: (args: Record<string, unknown>, context?: Context) => Promise<Record<string, unknown>>;
  };
  export type WebProviderPluginBase = {
    id: string;
    label: string;
    hint: string;
    requiresCredential?: boolean;
    credentialLabel?: string;
    envVars: string[];
    placeholder: string;
    signupUrl: string;
    docsUrl?: string;
    autoDetectOrder?: number;
    credentialPath: string;
    inactiveSecretPaths?: string[];
    getCredentialValue: (config?: Record<string, unknown>) => unknown;
    setCredentialValue: (configTarget: Record<string, unknown>, value: unknown) => void;
    getConfiguredCredentialValue?: (config?: OpenClawConfig) => unknown;
    setConfiguredCredentialValue?: (configTarget: OpenClawConfig, value: unknown) => void;
    getConfiguredCredentialFallback?: (
      config?: OpenClawConfig,
    ) => { path: string; value: unknown } | undefined;
    applySelectionConfig?: (config: OpenClawConfig) => OpenClawConfig;
  };
}
