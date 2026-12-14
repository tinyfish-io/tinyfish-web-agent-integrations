import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import plugin from "../index.js";
import { TINYFISH_PLUGIN_VERSION } from "../src/config.js";
import {
  createTinyFishWebFetchProvider,
  createTinyFishWebSearchProvider,
  TinyFishSearchSchema,
} from "../src/providers.js";

const manifest = JSON.parse(
  readFileSync(new URL("../openclaw.plugin.json", import.meta.url), "utf8"),
);
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

describe("plugin entry", () => {
  it("registers exactly the providers its manifest declares", () => {
    const searchProviders: string[] = [];
    const fetchProviders: string[] = [];
    const api = {
      registerWebSearchProvider: vi.fn((provider: { id: string }) =>
        searchProviders.push(provider.id),
      ),
      registerWebFetchProvider: vi.fn((provider: { id: string }) =>
        fetchProviders.push(provider.id),
      ),
    };
    (plugin as unknown as { register: (api: unknown) => void }).register(api);
    expect(searchProviders).toEqual(manifest.contracts.webSearchProviders);
    expect(fetchProviders).toEqual(manifest.contracts.webFetchProviders);
    expect((plugin as unknown as { id: string }).id).toBe(manifest.id);
  });

  it("keeps package metadata in sync", () => {
    expect(pkg.version).toBe(TINYFISH_PLUGIN_VERSION);
    expect(pkg.openclaw.runtimeExtensions).toEqual(["./dist/index.js"]);
    expect(pkg.openclaw.extensions).toHaveLength(pkg.openclaw.runtimeExtensions.length);
    expect(
      manifest.configContracts.secretInputs.paths.map((p: { path: string }) => p.path),
    ).toEqual(["webSearch.apiKey", "webFetch.apiKey"]);
  });

  it("exposes a strict model-facing search schema", () => {
    expect(TinyFishSearchSchema.additionalProperties).toBe(false);
    expect(TinyFishSearchSchema.required).toEqual(["query"]);
    expect(TinyFishSearchSchema.properties.domain_type.enum).toEqual([
      "web",
      "news",
      "research_paper",
    ]);
  });
});

describe("credential wiring", () => {
  it("reads and writes plugin-scoped keys", () => {
    const search = createTinyFishWebSearchProvider();
    const fetch = createTinyFishWebFetchProvider();
    const config: Record<string, unknown> = {};
    search.setConfiguredCredentialValue?.(config as never, "sk-a");
    fetch.setConfiguredCredentialValue?.(config as never, "sk-b");
    expect(config).toEqual({
      plugins: {
        entries: {
          tinyfish: { config: { webSearch: { apiKey: "sk-a" }, webFetch: { apiKey: "sk-b" } } },
        },
      },
    });
    expect(search.getConfiguredCredentialValue?.(config as never)).toBe("sk-a");
    expect(fetch.getConfiguredCredentialValue?.(config as never)).toBe("sk-b");
    expect(search.credentialPath).toBe("plugins.entries.tinyfish.config.webSearch.apiKey");
    expect(fetch.credentialPath).toBe("plugins.entries.tinyfish.config.webFetch.apiKey");
  });

  it("offers the sibling key as a fallback", () => {
    const search = createTinyFishWebSearchProvider();
    const fetch = createTinyFishWebFetchProvider();
    const onlyFetch = {
      plugins: { entries: { tinyfish: { config: { webFetch: { apiKey: "sk-f" } } } } },
    };
    expect(search.getConfiguredCredentialFallback?.(onlyFetch as never)).toEqual({
      path: "plugins.entries.tinyfish.config.webFetch.apiKey",
      value: "sk-f",
    });
    expect(fetch.getConfiguredCredentialFallback?.(onlyFetch as never)).toBeUndefined();
  });

  it("stores scoped tool-config credentials", () => {
    const search = createTinyFishWebSearchProvider();
    const target: Record<string, unknown> = {};
    search.setCredentialValue(target, "sk-x");
    expect(search.getCredentialValue(target)).toBe("sk-x");
  });
});

describe("selection", () => {
  it("enables the plugin and makes TinyFish the fetch provider when none is set", () => {
    const next = createTinyFishWebSearchProvider().applySelectionConfig?.({
      plugins: { allow: ["brave"] },
    } as never);
    expect(next).toMatchObject({
      plugins: { allow: ["brave", "tinyfish"], entries: { tinyfish: { enabled: true } } },
      tools: { web: { fetch: { provider: "tinyfish" } } },
    });
  });

  it("keeps a fetch provider the user already chose", () => {
    const next = createTinyFishWebSearchProvider().applySelectionConfig?.({
      tools: { web: { fetch: { provider: "firecrawl" } } },
    } as never);
    expect(next?.tools?.web?.fetch?.provider).toBe("firecrawl");
  });

  it("respects deny lists and a global plugin switch", () => {
    const denied = { plugins: { deny: ["tinyfish"] } };
    expect(createTinyFishWebSearchProvider().applySelectionConfig?.(denied as never)).toBe(denied);
    const off = { plugins: { enabled: false } };
    expect(createTinyFishWebFetchProvider().applySelectionConfig?.(off as never)).toBe(off);
  });
});
