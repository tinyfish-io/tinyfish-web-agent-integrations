import { readFileSync } from "node:fs";

import { zodToJsonSchema } from "@mastra/core/utils/zod-to-json";
import { describe, expect, it, vi } from "vitest";

import { createTinyFishSearchTool, createTinyFishTools } from "../src/index.js";
import { MAX_FETCH_CONFIG_LENGTH, encodeFetchConfig } from "../src/tools.js";

// A real Search response with fetch "{}", trimmed to one page that was read and one that was not.
const fixture = JSON.parse(readFileSync(new URL("./fixtures/search-with-fetch.json", import.meta.url), "utf8"));

function fakeFetch(status: number, body: unknown) {
  const urls: URL[] = [];
  const fetch = vi.fn(async (url: string | URL | Request) => {
    urls.push(new URL(String(url)));
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, urls };
}

const run = <T>(tool: { execute?: (input: T, ctx: never) => unknown }, input: T) =>
  tool.execute!(input, {} as never) as Promise<any>;

describe("tinyfish-search page content", () => {
  it("sends no fetch parameter and returns the results untouched when it is not asked for", async () => {
    const { fetch, urls } = fakeFetch(200, fixture);
    const out = await run(createTinyFishSearchTool({ apiKey: "k", fetch }), { query: "example domain iana" });

    expect(Object.fromEntries(urls[0]!.searchParams)).toEqual({ query: "example domain iana", page: "0" });
    expect(out).toEqual({ query: fixture.query, results: fixture.results });
  });

  it("sends fetch={} when the model asks, and passes fetch and fetch_error through", async () => {
    const { fetch, urls } = fakeFetch(200, fixture);
    const out = await run(createTinyFishSearchTool({ apiKey: "k", fetchPageContent: true, fetch }), {
      query: "example domain iana",
      fetchPageContent: true,
    });

    expect(urls[0]!.origin).toBe("https://api.search.tinyfish.ai");
    expect(urls[0]!.searchParams.get("fetch")).toBe("{}");
    expect(out.results[0].fetch).toEqual(fixture.results[0].fetch);
    expect(out.results[1].fetch_error).toEqual({ error: "Content fetch temporarily unavailable", status: 503 });
    expect(out.results[1]).not.toHaveProperty("fetch");
    expect(out).not.toHaveProperty("request_id");
  });

  it("uses the developer's fetch configuration, and the model can turn it off or on for one call", async () => {
    const config = { format: "html" };
    const a = fakeFetch(200, fixture);
    await run(createTinyFishSearchTool({ apiKey: "k", fetch: a.fetch, fetchPageContent: config }), { query: "q" });
    expect(a.urls[0]!.searchParams.get("fetch")).toBe('{"format":"html"}');

    const b = fakeFetch(200, fixture);
    await run(createTinyFishSearchTool({ apiKey: "k", fetch: b.fetch, fetchPageContent: config }), {
      query: "q",
      fetchPageContent: false,
    });
    expect(b.urls[0]!.searchParams.has("fetch")).toBe(false);

    const c = fakeFetch(200, fixture);
    await run(createTinyFishSearchTool({ apiKey: "k", fetch: c.fetch, fetchPageContent: config }), {
      query: "q",
      fetchPageContent: true,
    });
    expect(c.urls[0]!.searchParams.get("fetch")).toBe('{"format":"html"}');
  });

  it("keeps page content off when the developer sets false, even if the model asks", async () => {
    const { fetch, urls } = fakeFetch(200, fixture);
    const tool = createTinyFishSearchTool({ apiKey: "k", fetch, fetchPageContent: false });

    const schema = zodToJsonSchema(tool.inputSchema) as { properties: Record<string, unknown> };
    expect(schema.properties).not.toHaveProperty("fetchPageContent");
    expect(tool.description).not.toContain("fetchPageContent");

    const parsed = await tool.inputSchema!["~standard"].validate({ query: "q", fetchPageContent: true });
    expect((parsed as { value: unknown }).value).toEqual({ query: "q" });
    await run(tool, { query: "q", fetchPageContent: true });
    expect(urls[0]!.searchParams.has("fetch")).toBe(false);
  });

  it("keeps page content off by default: the input is not offered and is ignored if sent", async () => {
    const { fetch, urls } = fakeFetch(200, fixture);
    const tool = createTinyFishSearchTool({ apiKey: "k", fetch });

    const schema = zodToJsonSchema(tool.inputSchema) as { properties: Record<string, unknown> };
    expect(schema.properties).not.toHaveProperty("fetchPageContent");
    expect(tool.description).not.toContain("fetchPageContent");

    const parsed = await tool.inputSchema!["~standard"].validate({ query: "q", fetchPageContent: true });
    expect((parsed as { value: unknown }).value).toEqual({ query: "q" });
    await run(tool, { query: "q", fetchPageContent: true });
    expect(urls[0]!.searchParams.has("fetch")).toBe(false);
  });

  it("gives a search with page content the fetch tool's 120 s, and keeps 30 s without it", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      const { fetch } = fakeFetch(200, fixture);
      const tool = createTinyFishSearchTool({ apiKey: "k", fetchPageContent: true, fetch });
      await run(tool, { query: "q", fetchPageContent: false });
      expect(timeout).toHaveBeenLastCalledWith(30_000);
      await run(tool, { query: "q", fetchPageContent: true });
      expect(timeout).toHaveBeenLastCalledWith(120_000);
    } finally {
      timeout.mockRestore();
    }
  });

  it("caps page text at maxContentLength, and keeps it all with null", async () => {
    const capped = fakeFetch(200, fixture);
    const out = await run(createTinyFishSearchTool({ apiKey: "k", fetchPageContent: true, fetch: capped.fetch, maxContentLength: 10 }), {
      query: "q",
      fetchPageContent: true,
    });
    expect(out.results[0].fetch).toMatchObject({ text: "# Example ", truncated: true, title: "Example Domains" });

    const full = fakeFetch(200, fixture);
    const all = await run(createTinyFishSearchTool({ apiKey: "k", fetchPageContent: true, fetch: full.fetch, maxContentLength: null }), {
      query: "q",
      fetchPageContent: true,
    });
    expect(all.results[0].fetch).toEqual(fixture.results[0].fetch);
  });

  it("createTinyFishTools passes fetchPageContent and maxContentLength to search", async () => {
    const { fetch, urls } = fakeFetch(200, fixture);
    const { tinyfishSearch } = createTinyFishTools({ apiKey: "k", fetch, fetchPageContent: true, maxContentLength: 5 });
    const out = await run(tinyfishSearch, { query: "q" });
    expect(urls[0]!.searchParams.get("fetch")).toBe("{}");
    expect(out.results[0].fetch.text).toBe("# Exa");
  });

  it("returns request_id when the response has one", async () => {
    const { fetch } = fakeFetch(200, { ...fixture, request_id: "req-1" });
    const out = await run(createTinyFishSearchTool({ apiKey: "k", fetchPageContent: true, fetch }), { query: "q", fetchPageContent: true });
    expect(out.request_id).toBe("req-1");
  });

  it("passes Mastra's output validation with fetch and fetch_error present", async () => {
    const { fetch } = fakeFetch(200, fixture);
    const tool = createTinyFishSearchTool({ apiKey: "k", fetchPageContent: true, fetch });
    const out = await run(tool, { query: "q", fetchPageContent: true });
    const result = await tool.outputSchema!["~standard"].validate(out);
    expect(result.issues).toBeUndefined();
  });

  it("reports an API error from a search with page content", async () => {
    const { fetch } = fakeFetch(400, { error: { code: "INVALID_INPUT" } });
    await expect(
      run(createTinyFishSearchTool({ apiKey: "k", fetchPageContent: true, fetch }), { query: "q", fetchPageContent: true }),
    ).rejects.toThrow(/Search error 400/);
  });

  it.each([
    ["an array", [] as unknown],
    ["null", null],
    ["a string", "{}"],
    ["a number", 1],
  ])("refuses %s as the fetch configuration when the tool is built", (_label, value) => {
    expect(() => createTinyFishSearchTool({ fetchPageContent: value as Record<string, unknown> })).toThrow(TypeError);
  });

  it.each([
    ["a Date", () => new Date(0)],
    ["a Map", () => new Map([["format", "html"]])],
    ["a class instance", () => new (class Config { format = "html"; })()],
    ["an object whose toJSON returns an array", () => ({ toJSON: () => [] })],
  ])("refuses %s as the fetch configuration when the tool is built", (_label, make) => {
    expect(() => createTinyFishSearchTool({ fetchPageContent: make() as unknown as Record<string, unknown> })).toThrow(
      TypeError,
    );
  });

  it("accepts a plain object, including one without a prototype", () => {
    expect(encodeFetchConfig({ format: "html" })).toBe('{"format":"html"}');
    expect(encodeFetchConfig(Object.assign(Object.create(null), { format: "html" }))).toBe('{"format":"html"}');
  });

  it("does not split an emoji when it caps page text", async () => {
    const { fetch } = fakeFetch(200, { query: "q", results: [{ url: "https://a.dev", fetch: { text: "😀X" } }] });
    const out = await run(createTinyFishSearchTool({ apiKey: "k", fetchPageContent: true, fetch, maxContentLength: 1 }), {
      query: "q",
      fetchPageContent: true,
    });
    expect(out.results[0].fetch).toEqual({ text: "", truncated: true });

    const two = fakeFetch(200, { query: "q", results: [{ url: "https://a.dev", fetch: { text: "😀X" } }] });
    const kept = await run(createTinyFishSearchTool({ apiKey: "k", fetchPageContent: true, fetch: two.fetch, maxContentLength: 2 }), {
      query: "q",
      fetchPageContent: true,
    });
    expect(kept.results[0].fetch).toEqual({ text: "😀", truncated: true });
  });

  it("refuses a fetch configuration that cannot be JSON-encoded", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => createTinyFishSearchTool({ fetchPageContent: circular })).toThrow(/JSON-encoded/);
  });

  it("refuses a fetch configuration over 256 characters once encoded, and accepts exactly 256", () => {
    // {"k":"..."} is 8 characters plus the value
    const exact = { k: "x".repeat(MAX_FETCH_CONFIG_LENGTH - 8) };
    expect(encodeFetchConfig(exact)).toHaveLength(MAX_FETCH_CONFIG_LENGTH);
    expect(() => createTinyFishSearchTool({ fetchPageContent: exact })).not.toThrow();
    expect(() =>
      createTinyFishSearchTool({ fetchPageContent: { k: "x".repeat(MAX_FETCH_CONFIG_LENGTH - 7) } }),
    ).toThrow(RangeError);
  });

  it("rejects a non-boolean fetchPageContent from the model", async () => {
    const validate = createTinyFishSearchTool({ apiKey: "k", fetchPageContent: true }).inputSchema!["~standard"].validate;
    expect((await validate({ query: "q", fetchPageContent: "yes" })).issues).toBeDefined();
    expect((await validate({ query: "q", fetchPageContent: true })).issues).toBeUndefined();
  });

  it("emits a model-friendly JSON schema: a plain optional boolean, no format keywords", () => {
    const tool = createTinyFishSearchTool({ apiKey: "k", fetchPageContent: true });
    const schema = zodToJsonSchema(tool.inputSchema) as {
      properties: Record<string, Record<string, unknown>>;
      required: string[];
    };
    expect(schema.properties.fetchPageContent).toEqual({
      type: "boolean",
      description:
        "Also return each result's page text (under fetch, or fetch_error if the page could not be read), " +
        "so no separate fetch is needed. Slower; use it when snippets are not enough.",
    });
    expect(schema.required).toEqual(["query"]);
    expect(JSON.stringify(schema)).not.toMatch(/"format"/);
    expect(tool.description.length).toBeLessThanOrEqual(1024);
  });
});
