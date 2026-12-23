import { readFileSync } from "node:fs";
import { inspect } from "node:util";

import { ToolMessage } from "@langchain/core/messages";
import { convertToOpenAITool } from "@langchain/core/utils/function_calling";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TinyFishFetch, TinyFishSearch, VERSION } from "../src/index.js";

const searchBody = {
  query: "q",
  page: 0,
  total_results: 2,
  results: [
    { position: 1, site_name: "a.com", title: "A", snippet: "first", url: "https://a.com/x" },
    {
      position: 2,
      site_name: "b.com",
      title: "B",
      snippet: "second",
      url: "https://b.com/y",
      date: "2026-01-02",
      publisher: "B News",
    },
  ],
};

const page = (url: string, text: string | null, title: string | null = null) => ({
  url,
  final_url: url,
  title,
  description: null,
  language: null,
  author: null,
  published_date: null,
  text,
  format: "markdown",
});

const fetchBody = {
  results: [page("https://a.com/x", "# A page", "A"), page("https://c.com", null)],
  errors: [{ url: "https://b.com/y", error: "page_not_found" }],
};

let requests: Request[] = [];

const respondWith = (...bodies: unknown[]) => {
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      requests.push(new Request(input, init));
      const body = bodies[Math.min(requests.length, bodies.length) - 1];
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
};

beforeEach(() => {
  vi.stubEnv("TINYFISH_API_KEY", "test-key");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("TinyFishSearch", () => {
  it("maps params, tags the request and returns citable markdown", async () => {
    respondWith(searchBody);
    const tool = new TinyFishSearch({
      location: "US",
      includeDomains: ["a.com", " b.com "],
      purpose: "brief",
    });

    const out = await tool.invoke({ query: "eu ai act", domainType: "news", recencyMinutes: 1440 });

    const url = new URL(requests[0]!.url);
    expect(url.host).toBe("api.search.tinyfish.ai");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      query: "eu ai act",
      domain_type: "news",
      recency_minutes: "1440",
      include_domains: "a.com,b.com",
      location: "US",
      purpose: "brief",
    });
    expect(requests[0]!.headers.get("X-TF-Client-Name")).toBe("langchain-js");
    expect(requests[0]!.headers.get("X-TF-Client-Version")).toBe(VERSION);
    expect(out).toContain("1. [A](https://a.com/x)\nfirst");
    expect(out).toContain("2. [B](https://b.com/y) · B News · 2026-01-02");
  });

  it("drops recency for papers and honours maxResults", async () => {
    respondWith(searchBody);
    const out = await new TinyFishSearch({ maxResults: 1 }).invoke({
      query: "q",
      domainType: "research_paper",
      recencyMinutes: 60,
    });
    expect(new URL(requests[0]!.url).searchParams.has("recency_minutes")).toBe(false);
    expect(out).not.toContain("https://b.com/y");
  });

  it("says so when nothing matches", async () => {
    respondWith({ query: "q", page: 0, total_results: 0, results: [] });
    expect(await new TinyFishSearch().invoke({ query: "q" })).toBe("No results found.");
  });

  it("rejects a bad maxResults", () => {
    expect(() => new TinyFishSearch({ maxResults: 11 })).toThrow(/maxResults/);
  });
});

describe("TinyFishFetch", () => {
  it("dedupes urls, lists failures per url and tags the request", async () => {
    respondWith(fetchBody);
    const out = await new TinyFishFetch({ perUrlTimeoutMs: 30_000 }).invoke({
      urls: ["https://a.com/x", "https://b.com/y", "https://c.com", "https://a.com/x"],
    });

    const body = JSON.parse(await requests[0]!.text());
    expect(new URL(requests[0]!.url).host).toBe("api.fetch.tinyfish.ai");
    expect(body).toMatchObject({
      urls: ["https://a.com/x", "https://b.com/y", "https://c.com"],
      format: "markdown",
      per_url_timeout_ms: 30_000,
    });
    expect(requests[0]!.headers.get("X-TF-Client-Name")).toBe("langchain-js");
    expect(out).toContain("URL: https://a.com/x\nTitle: A\n\n# A page");
    expect(out).toContain("Could not read https://c.com: empty_content");
    expect(out).toContain("Could not read https://b.com/y: page_not_found");
  });

  it("truncates long pages", async () => {
    respondWith({ results: [page("https://a.com", "x".repeat(50))], errors: [] });
    const out = await new TinyFishFetch({ maxCharacters: 10 }).invoke({ urls: ["https://a.com"] });
    expect(out).toContain("(truncated)");
    expect(out).not.toContain("x".repeat(11));
  });

  it("rejects more than 10 urls before calling the API", async () => {
    respondWith(fetchBody);
    const urls = Array.from({ length: 11 }, (_, i) => `https://a.com/${i}`);
    await expect(new TinyFishFetch().invoke({ urls })).rejects.toThrow();
    expect(requests).toHaveLength(0);
  });
});

const propertyNames = (tool: ReturnType<typeof convertToOpenAITool>): string[] =>
  Object.keys((tool.function.parameters as { properties?: object }).properties ?? {}).sort();

describe("abort signal", () => {
  const cases = [
    ["search", (config: { signal: AbortSignal }) => new TinyFishSearch().invoke({ query: "q" }, config)],
    [
      "fetch",
      (config: { signal: AbortSignal }) =>
        new TinyFishFetch().invoke({ urls: ["https://a.com"] }, config),
    ],
  ] as const;

  it.each(cases)("%s rejects as soon as the caller aborts", async (_name, invoke) => {
    const controller = new AbortController();
    const send = vi.fn(() => {
      queueMicrotask(() => controller.abort(new Error("stopped by caller")));
      return new Promise<Response>(() => {});
    });
    vi.stubGlobal("fetch", send);
    await expect(invoke({ signal: controller.signal })).rejects.toThrow("stopped by caller");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(cases)("%s sends nothing when already aborted", async (_name, invoke) => {
    respondWith(searchBody);
    const signal = AbortSignal.abort(new Error("stopped by caller"));
    await expect(invoke({ signal })).rejects.toThrow("stopped by caller");
    expect(requests).toHaveLength(0);
  });
});

describe("as agent tools", () => {
  it("answers a model tool call with a ToolMessage", async () => {
    respondWith(searchBody);
    const message = await new TinyFishSearch().invoke({
      type: "tool_call",
      id: "call_1",
      name: "tinyfish_search",
      args: { query: "vector databases" },
    });
    expect(message).toBeInstanceOf(ToolMessage);
    expect(message.tool_call_id).toBe("call_1");
    expect(String(message.content)).toContain("https://a.com/x");
  });

  it("exposes only model-facing fields in the tool schema", () => {
    const search = convertToOpenAITool(new TinyFishSearch({ apiKey: "secret-123" }));
    expect(search.function.name).toBe("tinyfish_search");
    expect(propertyNames(search)).toEqual([
      "domainType",
      "query",
      "recencyMinutes",
    ]);
    expect(JSON.stringify(search)).not.toContain("secret-123");
    const fetch = convertToOpenAITool(new TinyFishFetch());
    expect(propertyNames(fetch)).toEqual(["urls"]);
  });

  it("keeps the key out of logged tools", () => {
    expect(inspect(new TinyFishSearch({ apiKey: "secret-123" }), { depth: 5 })).not.toContain("secret-123");
    expect(inspect(new TinyFishFetch({ apiKey: "secret-123" }), { depth: 5 })).not.toContain("secret-123");
  });

  it("builds without a key and fails only when run", async () => {
    respondWith(searchBody);
    vi.stubEnv("TINYFISH_API_KEY", "");
    const tool = new TinyFishSearch();
    await expect(tool.invoke({ query: "q" })).rejects.toThrow(/api key/i);
    expect(requests).toHaveLength(0);
  });
});

it("VERSION matches package.json", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  expect(VERSION).toBe(pkg.version);
});
