import { describe, expect, it } from "vitest";
import entry from "../index.js";

describe("plugin entry", () => {
  it("registers both providers, both tools and gates only tinyfish_agent", async () => {
    const seen = { search: [] as string[], fetch: [] as string[], tools: [] as string[] };
    const hooks: Record<string, (event: any) => unknown> = {};
    (entry as any).register({
      config: { plugins: { entries: { tinyfish: { config: { webSearch: { apiKey: "k" } } } } } },
      registerWebSearchProvider: (provider: { id: string }) => seen.search.push(provider.id),
      registerWebFetchProvider: (provider: { id: string }) => seen.fetch.push(provider.id),
      registerTool: (tool: { name: string }) => seen.tools.push(tool.name),
      on: (name: string, handler: (event: any) => unknown) => {
        hooks[name] = handler;
      },
    });
    expect(seen).toEqual({
      search: ["tinyfish", "tinyfish-free"],
      fetch: ["tinyfish"],
      tools: ["tinyfish_agent", "tinyfish_agent_status"],
    });
    const params = { url: "https://a.com", goal: "g", use_profile: true };
    expect(await hooks.before_tool_call!({ toolName: "tinyfish_agent", params })).toHaveProperty(
      "requireApproval",
    );
    expect(await hooks.before_tool_call!({ toolName: "tinyfish_agent_status", params })).toBeUndefined();
    expect(await hooks.before_tool_call!({ toolName: "web_fetch", params })).toBeUndefined();
  });
});
