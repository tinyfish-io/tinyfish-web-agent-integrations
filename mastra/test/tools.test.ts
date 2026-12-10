import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createTinyFishAgentTool,
  createTinyFishFetchTool,
  createTinyFishSearchTool,
  createTinyFishTools,
} from "../src/index.js";
import { VERSION } from "../src/version.js";
import { createClient } from "../src/client.js";

type Call = { url: string; init: RequestInit };

function fakeFetch(status: number, body: unknown) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

const run = <T>(tool: { execute?: (input: T, ctx: never) => unknown }, input: T) =>
  tool.execute!(input, {} as never) as Promise<any>;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("tinyfish-search", () => {
  it("sends the documented query parameters and the key in a header", async () => {
    const results = [{ position: 1, title: "A", url: "https://a.dev", snippet: "s" }];
    const { fetch, calls } = fakeFetch(200, { query: "agents", results });
    const tool = createTinyFishSearchTool({ apiKey: "test-key", fetch });

    const out = await run(tool, {
      query: "agents",
      domainType: "news",
      includeDomains: ["github.com", "arxiv.org"],
      excludeDomains: ["pinterest.com"],
      recencyMinutes: 60,
    });

    expect(out).toEqual({ query: "agents", results });
    const url = new URL(calls[0]!.url);
    expect(url.origin).toBe("https://api.search.tinyfish.ai");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      query: "agents",
      page: "0",
      domain_type: "news",
      recency_minutes: "60",
      include_domains: "github.com,arxiv.org",
      exclude_domains: "pinterest.com",
    });
    expect(new Headers(calls[0]!.init.headers).get("X-API-Key")).toBe("test-key");
    expect(calls[0]!.url).not.toContain("test-key");
  });

  it("refuses recency together with a date window", async () => {
    const { fetch } = fakeFetch(200, {});
    const tool = createTinyFishSearchTool({ apiKey: "k", fetch });
    await expect(run(tool, { query: "q", recencyMinutes: 60, afterDate: "2026-01-01" })).rejects.toThrow(
      /recencyMinutes/,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports API errors with the status", async () => {
    const { fetch } = fakeFetch(401, { error: { code: "INVALID_API_KEY" } });
    const tool = createTinyFishSearchTool({ apiKey: "bad", fetch });
    await expect(run(tool, { query: "q" })).rejects.toThrow(/Search error 401/);
  });

  it("reads the key from the environment and explains when it is missing", async () => {
    const { fetch, calls } = fakeFetch(200, { results: [] });
    vi.stubEnv("TINYFISH_API_KEY", "env-key");
    await run(createTinyFishSearchTool({ fetch }), { query: "q" });
    expect(new Headers(calls[0]!.init.headers).get("X-API-Key")).toBe("env-key");

    vi.stubEnv("TINYFISH_API_KEY", "");
    await expect(run(createTinyFishSearchTool({ fetch }), { query: "q" })).rejects.toThrow(/TINYFISH_API_KEY/);
  });
});

describe("tinyfish-fetch", () => {
  it("posts the URLs, truncates long pages and keeps per-URL errors", async () => {
    const { fetch, calls } = fakeFetch(200, {
      results: [{ url: "https://a.dev", final_url: "https://a.dev/", title: "A", text: "x".repeat(50), links: ["l"] }],
      errors: [{ url: "https://b.invalid", error: "invalid_url" }],
    });
    const tool = createTinyFishFetchTool({ apiKey: "k", fetch, maxContentLength: 10 });

    const out = await run(tool, { urls: ["https://a.dev", "https://b.invalid"], links: true });

    expect(calls[0]!.url).toBe("https://api.fetch.tinyfish.ai");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      urls: ["https://a.dev", "https://b.invalid"],
      format: "markdown",
      links: true,
    });
    expect(out.results).toEqual([
      { url: "https://a.dev", finalUrl: "https://a.dev/", title: "A", text: "x".repeat(10), truncated: true, links: ["l"] },
    ]);
    expect(out.errors).toEqual([{ url: "https://b.invalid", error: "invalid_url" }]);
  });
});

describe("tinyfish-agent", () => {
  it("builds the run request from the goal and the developer's settings", async () => {
    const run_ = { run_id: "run_1", status: "COMPLETED", result: { price: 799 }, error: null, num_of_steps: 4 };
    const { fetch, calls } = fakeFetch(200, run_);
    const tool = createTinyFishAgentTool({
      apiKey: "k",
      fetch,
      browserProfile: "stealth",
      proxyCountryCode: "de",
      profileId: "prof_1",
      maxSteps: 20,
    });

    const out = await run(tool, { url: "https://shop.example", goal: "Get the price" });

    expect(out).toEqual({ runId: "run_1", status: "COMPLETED", result: { price: 799 }, error: null, numOfSteps: 4 });
    expect(calls[0]!.url).toBe("https://agent.tinyfish.ai/v1/automation/run");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      url: "https://shop.example",
      goal: "Get the price",
      api_integration: "mastra",
      browser_profile: "stealth",
      proxy_config: { enabled: true, country_code: "DE" },
      use_profile: true,
      profile_id: "prof_1",
      agent_config: { max_steps: 20 },
    });
  });
});

it("createTinyFishTools returns the three tools", () => {
  expect(Object.keys(createTinyFishTools({ apiKey: "k" }))).toEqual(["tinyfishSearch", "tinyfishFetch", "tinyfishAgent"]);
});

describe("requests", () => {
  it("carry the client headers, with the version from package.json", async () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    expect(VERSION).toBe(pkg.version);
    const { fetch, calls } = fakeFetch(200, { results: [] });
    await run(createTinyFishSearchTool({ apiKey: "k", fetch }), { query: "q" });
    const headers = new Headers(calls[0]!.init.headers);
    expect(headers.get("X-TF-Client-Name")).toBe("mastra");
    expect(headers.get("X-TF-Client-Version")).toBe(pkg.version);
  });

  it("stop when the caller's abort signal fires", async () => {
    const { fetch, calls } = fakeFetch(200, { results: [] });
    const controller = new AbortController();
    await (createTinyFishSearchTool({ apiKey: "k", fetch }).execute!(
      { query: "q" },
      { abortSignal: controller.signal } as never,
    ) as Promise<unknown>);
    const signal = calls[0]!.init.signal!;
    expect(signal.aborted).toBe(false);
    controller.abort();
    expect(signal.aborted).toBe(true);
  });
});

it("tinyfish-search leaves date and recency filters out for research papers", async () => {
  const { fetch, calls } = fakeFetch(200, { results: [] });
  await run(createTinyFishSearchTool({ apiKey: "k", fetch }), {
    query: "q",
    domainType: "research_paper",
    afterDate: "2026-01-01",
  });
  expect(Object.fromEntries(new URL(calls[0]!.url).searchParams)).toEqual({
    query: "q",
    page: "0",
    domain_type: "research_paper",
  });
});

it("tinyfish-fetch passes Mastra's output validation when final_url is null", async () => {
  const { fetch } = fakeFetch(200, { results: [{ url: "https://a.dev", final_url: null, title: null, text: "t" }] });
  const tool = createTinyFishFetchTool({ apiKey: "k", fetch });
  const out = (await tool.execute!({ urls: ["https://a.dev"] }, {} as never)) as Record<string, unknown>;
  expect(out).toEqual({ results: [{ url: "https://a.dev", finalUrl: null, title: null, text: "t" }], errors: [] });
});

it("tinyfish-fetch caps JSON content too", async () => {
  const { fetch } = fakeFetch(200, { results: [{ url: "https://a.dev", text: { rows: "y".repeat(100) } }] });
  const out = await run(createTinyFishFetchTool({ apiKey: "k", fetch, maxContentLength: 20 }), { urls: ["https://a.dev"] });
  expect(out.results[0]).toMatchObject({ truncated: true });
  expect(out.results[0].text).toHaveLength(20);
});

it("the client keeps caller headers given as a Headers object or tuples", async () => {
  const { fetch, calls } = fakeFetch(200, {});
  const client = createClient({ apiKey: "k", fetch });
  await client.request("Search", "https://x.example", { headers: new Headers({ "X-Trace": "1" }) });
  await client.request("Search", "https://x.example", { headers: [["X-Trace", "2"]] });
  expect(new Headers(calls[0]!.init.headers).get("X-Trace")).toBe("1");
  expect(new Headers(calls[1]!.init.headers).get("X-Trace")).toBe("2");
  expect(new Headers(calls[1]!.init.headers).get("X-API-Key")).toBe("k");
});
