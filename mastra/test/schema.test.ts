import { zodToJsonSchema } from "@mastra/core/utils/zod-to-json";
import { describe, expect, it, vi } from "vitest";

import { createTinyFishAgentTool, createTinyFishFetchTool, createTinyFishTools } from "../src/index.js";

/** Paths of every `format` keyword in a JSON schema. A property that is named "format" is not one. */
function formatKeywords(node: unknown, path = "$"): string[] {
  if (Array.isArray(node)) return node.flatMap((item, i) => formatKeywords(item, `${path}[${i}]`));
  if (node === null || typeof node !== "object") return [];
  return Object.entries(node).flatMap(([key, value]) => {
    if (key === "properties" && value && typeof value === "object") {
      return Object.entries(value).flatMap(([name, schema]) => formatKeywords(schema, `${path}.properties.${name}`));
    }
    return [...(key === "format" ? [`${path}.format`] : []), ...formatKeywords(value, `${path}.${key}`)];
  });
}

const tools = createTinyFishTools({ apiKey: "k" });

describe("tool schemas the model sees", () => {
  it.each(Object.entries(tools))("%s has no format keyword and a description under 1,024 characters", (_name, tool) => {
    const schema = zodToJsonSchema(tool.inputSchema);
    expect(formatKeywords(schema)).toEqual([]);
    expect(tool.description.length).toBeLessThanOrEqual(1024);
  });

  it("the check finds a format keyword, and skips a property named format", () => {
    expect(formatKeywords({ type: "object", properties: { format: { type: "string" } } })).toEqual([]);
    expect(formatKeywords({ type: "object", properties: { u: { type: "string", format: "uri" } } })).toEqual([
      "$.properties.u.format",
    ]);
  });

  it("URL inputs are plain strings", () => {
    const fetchSchema = zodToJsonSchema(tools.tinyfishFetch.inputSchema) as any;
    const agentSchema = zodToJsonSchema(tools.tinyfishAgent.inputSchema) as any;
    expect(fetchSchema.properties.urls.items).toEqual({ type: "string" });
    expect(agentSchema.properties.url.type).toBe("string");
  });
});

describe("URL checks", () => {
  const validate = (tool: { inputSchema?: any }, input: unknown) => tool.inputSchema!["~standard"].validate(input);

  it.each([
    "https://example.com/a?b=1",
    "http://localhost:3000/x",
    "HTTPS://Example.com",
    "https://user:pw@example.com/x#frag",
    "http://[::1]:8080/",
    "https://example.com/a%20b",
  ])("accepts %s", async (url) => {
    expect((await validate(tools.tinyfishFetch, { urls: [url] })).issues).toBeUndefined();
    expect((await validate(tools.tinyfishAgent, { url, goal: "g" })).issues).toBeUndefined();
  });

  it.each([
    "example.com",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "ftp://example.com/x",
    "https://",
    "",
    "https:example.com",
    "https:/example.com",
    "https:///example.com",
    "http:example.com",
    "https:\\\\example.com",
    " https://example.com",
    "https://example.com ",
    "https://example.com/a b",
    "https://exa\tmple.com",
  ])(
    "rejects %j with a clear message",
    async (url) => {
      const fetchIssues = (await validate(tools.tinyfishFetch, { urls: ["https://ok.dev", url] })).issues;
      expect(fetchIssues?.[0]?.message).toBe("Must be a full http:// or https:// URL");
      const agentIssues = (await validate(tools.tinyfishAgent, { url, goal: "g" })).issues;
      expect(agentIssues?.[0]?.message).toBe("Must be a full http:// or https:// URL");
    },
  );

  it("returns the error to the model without calling TinyFish", async () => {
    const fetch = vi.fn() as unknown as typeof globalThis.fetch;
    const fetchTool = createTinyFishFetchTool({ apiKey: "k", fetch });
    const agentTool = createTinyFishAgentTool({ apiKey: "k", fetch });

    const fetchOut = (await fetchTool.execute!({ urls: ["file:///etc/passwd"] } as never, {} as never)) as any;
    const agentOut = (await agentTool.execute!({ url: "javascript:alert(1)", goal: "g" } as never, {} as never)) as any;
    const shortFetch = (await fetchTool.execute!({ urls: ["https:example.com"] } as never, {} as never)) as any;
    const shortAgent = (await agentTool.execute!({ url: "https:/example.com", goal: "g" } as never, {} as never)) as any;

    expect(fetchOut).toMatchObject({ error: true });
    expect(fetchOut.message).toContain("Must be a full http:// or https:// URL");
    expect(agentOut).toMatchObject({ error: true });
    expect(agentOut.message).toContain("Must be a full http:// or https:// URL");
    expect(shortFetch.message).toContain("Must be a full http:// or https:// URL");
    expect(shortAgent.message).toContain("Must be a full http:// or https:// URL");
    expect(fetch).not.toHaveBeenCalled();
  });
});
