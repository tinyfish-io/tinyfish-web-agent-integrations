import { describe, expect, it } from "vitest";
import entry from "../index.js";

describe("plugin entry", () => {
  it("registers both providers, gates tools on API key, and gates tinyfish_agent + side-effecting MCP tools", async () => {
    const seen = { search: [] as string[], fetch: [] as string[], tools: [] as string[] };
    const factories: Array<(ctx: { config?: unknown }) => unknown> = [];
    const hooks: Record<string, (event: any) => unknown> = {};
    const cfg = { plugins: { entries: { tinyfish: { config: { webSearch: { apiKey: "k" } } } } } };
    (entry as any).register({
      config: cfg,
      registerWebSearchProvider: (provider: { id: string }) => seen.search.push(provider.id),
      registerWebFetchProvider: (provider: { id: string }) => seen.fetch.push(provider.id),
      registerTool: (factory: (ctx: { config?: unknown }) => unknown, opts?: { name?: string }) => {
        seen.tools.push(opts?.name ?? "");
        factories.push(factory);
      },
      on: (name: string, handler: (event: any) => unknown) => {
        hooks[name] = handler;
      },
    });
    expect(seen).toEqual({
      search: ["tinyfish", "tinyfish-free"],
      fetch: ["tinyfish"],
      tools: ["tinyfish_agent", "tinyfish_agent_status"],
    });
    // With an API key, both agent tools are exposed.
    expect(factories.map((fn) => (fn({ config: cfg }) as { name?: string } | null)?.name)).toEqual([
      "tinyfish_agent",
      "tinyfish_agent_status",
    ]);
    // Without an API key or env var, keyless users do not see the agent tools.
    const previous = process.env.TINYFISH_API_KEY;
    delete process.env.TINYFISH_API_KEY;
    try {
      expect(factories.map((fn) => fn({ config: {} }))).toEqual([null, null]);
    } finally {
      if (previous !== undefined) process.env.TINYFISH_API_KEY = previous;
    }

    const params = { url: "https://a.com", goal: "g", use_profile: true };
    expect(await hooks.before_tool_call!({ toolName: "tinyfish_agent", params })).toHaveProperty(
      "requireApproval",
    );
    expect(await hooks.before_tool_call!({ toolName: "tinyfish_agent_status", params })).toBeUndefined();
    expect(await hooks.before_tool_call!({ toolName: "web_fetch", params })).toBeUndefined();

    // Side-effecting/billable TinyFish MCP tools require approval; read-only ones do not.
    expect(await hooks.before_tool_call!({ toolName: "create_monitor", params: {} })).toHaveProperty(
      "requireApproval",
    );
    expect(
      await hooks.before_tool_call!({ toolName: "tinyfish__run_deep_research_async", params: {} }),
    ).toHaveProperty("requireApproval");
    expect(
      await hooks.before_tool_call!({
        toolName: "mcp__tinyfish__save_profile_setup_session",
        params: {},
      }),
    ).toHaveProperty("requireApproval");
    expect(await hooks.before_tool_call!({ toolName: "list_profiles", params: {} })).toBeUndefined();
    expect(await hooks.before_tool_call!({ toolName: "tinyfish__get_wallet", params: {} })).toBeUndefined();
  });
});
