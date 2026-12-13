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

/** A fake TinyFish Agent API: run-async returns a run id, each poll returns the next status. */
function agentApi(statuses: Array<Record<string, unknown> | Response>, start: Record<string, unknown> = { run_id: "run_1", error: null }) {
  const calls: Array<{ method: string; url: string; body?: unknown }> = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ method, url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (String(url).endsWith("/v1/automation/run-async")) return json(start);
    if (String(url).endsWith("/cancel")) return json({ run_id: "run_1", status: "CANCELLED" });
    const next = statuses.length > 1 ? statuses.shift()! : statuses[0]!;
    return next instanceof Response ? next : json(next);
  }) as unknown as typeof globalThis.fetch;
  const lines = () => calls.map((c) => `${c.method} ${c.url}`);
  return { fetch, calls, lines };
}

const RUN = "https://agent.tinyfish.ai/v1/runs/run_1";

describe("tinyfish-agent", () => {
  it("queues the run with run-async, polls it to completion and returns the result", async () => {
    const done = { run_id: "run_1", status: "COMPLETED", result: { price: 799 }, error: null, num_of_steps: 4 };
    const api = agentApi([{ run_id: "run_1", status: "PENDING" }, { run_id: "run_1", status: "RUNNING" }, done]);
    const tool = createTinyFishAgentTool({
      apiKey: "k",
      fetch: api.fetch,
      pollIntervalMs: 1,
      browserProfile: "stealth",
      proxyCountryCode: "de",
      profileId: "prof_1",
      maxSteps: 20,
    });

    const out = await run(tool, { url: "https://shop.example", goal: "Get the price" });

    expect(out).toEqual({ runId: "run_1", status: "COMPLETED", result: { price: 799 }, error: null, numOfSteps: 4 });
    expect(api.lines()).toEqual([
      "POST https://agent.tinyfish.ai/v1/automation/run-async",
      `GET ${RUN}`,
      `GET ${RUN}`,
      `GET ${RUN}`,
    ]);
    expect(api.calls[0]!.body).toEqual({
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

  it("returns a FAILED run as data, and keeps polling through a transient 503", async () => {
    const failed = { run_id: "run_1", status: "FAILED", result: null, error: { message: "blocked" }, num_of_steps: 2 };
    const api = agentApi([new Response("busy", { status: 503 }), failed]);
    const out = await run(createTinyFishAgentTool({ apiKey: "k", fetch: api.fetch, pollIntervalMs: 1 }), {
      url: "https://a.example",
      goal: "g",
    });
    expect(out).toEqual({ runId: "run_1", status: "FAILED", result: null, error: { message: "blocked" }, numOfSteps: 2 });
    expect(api.lines().filter((l) => l.startsWith("GET"))).toHaveLength(2);
  });

  it("reports a run that could not start, without polling", async () => {
    const error = { message: "Insufficient credits", category: "BILLING_FAILURE" };
    const api = agentApi([], { run_id: null, error });
    const out = await run(createTinyFishAgentTool({ apiKey: "k", fetch: api.fetch }), { url: "https://a.example", goal: "g" });
    expect(out).toEqual({ runId: null, status: "FAILED", result: null, error, numOfSteps: null });
    expect(api.calls).toHaveLength(1);
  });

  it("cancels the run when the caller aborts", async () => {
    const api = agentApi([{ run_id: "run_1", status: "RUNNING" }]);
    const controller = new AbortController();
    const tool = createTinyFishAgentTool({ apiKey: "k", fetch: api.fetch, pollIntervalMs: 5 });
    const pending = tool.execute!({ url: "https://a.example", goal: "g" }, { abortSignal: controller.signal } as never) as Promise<unknown>;

    await vi.waitFor(() => expect(api.lines()).toContain(`GET ${RUN}`));
    controller.abort(new Error("user stopped"));

    await expect(pending).rejects.toThrow("user stopped");
    expect(api.lines().at(-1)).toBe(`POST ${RUN}/cancel`);
    expect(api.lines().filter((l) => l.endsWith("/cancel"))).toHaveLength(1);
  });

  it("cancels the run and fails when it outlasts timeoutMs", async () => {
    const api = agentApi([{ run_id: "run_1", status: "RUNNING" }]);
    const tool = createTinyFishAgentTool({ apiKey: "k", fetch: api.fetch, pollIntervalMs: 5, timeoutMs: 40 });
    await expect(run(tool, { url: "https://a.example", goal: "g" })).rejects.toThrow(
      /run_1 did not finish within 0 s; it was cancelled/,
    );
    expect(api.lines().at(-1)).toBe(`POST ${RUN}/cancel`);
    expect(api.lines().filter((l) => l.startsWith("GET")).length).toBeGreaterThan(1);
  });

  it("waits 900 s by default before cancelling", async () => {
    vi.useFakeTimers();
    try {
      const api = agentApi([{ run_id: "run_1", status: "RUNNING" }]);
      const tool = createTinyFishAgentTool({ apiKey: "k", fetch: api.fetch });
      let settled: unknown;
      const pending = run(tool, { url: "https://a.example", goal: "g" }).catch((error: Error) => (settled = error));

      await vi.advanceTimersByTimeAsync(899_000);
      expect(settled).toBeUndefined();
      expect(api.lines()).not.toContain(`POST ${RUN}/cancel`);

      await vi.advanceTimersByTimeAsync(2_000);
      await pending;
      expect(String(settled)).toMatch(/did not finish within 900 s/);
      expect(api.lines().at(-1)).toBe(`POST ${RUN}/cancel`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends a failed submit once, never retrying a request that starts a billed run", async () => {
    for (const status of [401, 402, 503]) {
      const calls: string[] = [];
      const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push(`${init?.method} ${String(url)}`);
        return new Response("nope", { status });
      }) as unknown as typeof globalThis.fetch;
      await expect(
        run(createTinyFishAgentTool({ apiKey: "bad", fetch, pollIntervalMs: 1 }), { url: "https://a.example", goal: "g" }),
      ).rejects.toThrow(new RegExp(`Agent error ${status}`));
      expect(calls).toEqual(["POST https://agent.tinyfish.ai/v1/automation/run-async"]);
    }
  });

  it("stops and cancels on a poll error that will not fix itself", async () => {
    const api = agentApi([new Response("no such run", { status: 404 })]);
    await expect(
      run(createTinyFishAgentTool({ apiKey: "k", fetch: api.fetch, pollIntervalMs: 1 }), { url: "https://a.example", goal: "g" }),
    ).rejects.toThrow(/Agent error 404/);
    expect(api.lines()).toEqual([
      "POST https://agent.tinyfish.ai/v1/automation/run-async",
      `GET ${RUN}`,
      `POST ${RUN}/cancel`,
    ]);
  });
});

it("createTinyFishTools returns the three tools", () => {
  const tools = createTinyFishTools({ apiKey: "k" });
  expect(Object.keys(tools)).toEqual(["tinyfishSearch", "tinyfishFetch", "tinyfishAgent"]);
  // The model sees these keys as tool names, so descriptions must refer to the keys, not the ids.
  expect(tools.tinyfishSearch.description).toContain("tinyfishFetch");
  expect(tools.tinyfishSearch.description).not.toContain("tinyfish-fetch");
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
