import { BrowserManager } from "@mastra/agent-browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createClient } from "../src/client.js";
import { TinyFishBrowser, TinyFishSessions } from "../src/browser/index.js";

type Call = { url: string; method: string; body?: unknown };

function sessionApi(sessionId = "tf-1") {
  const calls: Call[] = [];
  let created = 0;
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url: String(url), method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (method === "DELETE") return new Response(null, { status: 204 });
    created += 1;
    if (sessionId === "seq") sessionId = "tf-seq";
    const id = sessionId === "tf-seq" ? `tf-${created}` : sessionId;
    return new Response(
      JSON.stringify({ session_id: id, cdp_url: `wss://host.example/${id}`, base_url: "https://host.example" }),
      { status: 201, headers: { "content-type": "application/json" } },
    );
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("TinyFishSessions", () => {
  it("creates sessions with the documented body and ends them by id", async () => {
    const { fetch, calls } = sessionApi();
    const sessions = new TinyFishSessions(createClient({ apiKey: "k", fetch }), {
      timeoutSeconds: 600,
      proxyCountryCode: "DE",
    });

    const created = await sessions.create();
    await sessions.end(created.session_id);

    expect(calls).toEqual([
      { url: "https://api.browser.tinyfish.ai", method: "POST", body: { timeout_seconds: 600, proxy_config: { country_code: "DE" } } },
      { url: "https://api.browser.tinyfish.ai/tf-1", method: "DELETE", body: undefined },
    ]);
  });

  it("can turn the proxy off, and sends a default inactivity timeout", async () => {
    const { fetch, calls } = sessionApi();
    await new TinyFishSessions(createClient({ apiKey: "k", fetch }), { proxy: false }).create();
    expect(calls[0]!.body).toEqual({ timeout_seconds: 300, proxy_config: { enabled: false } });
  });
});

describe("TinyFishBrowser (shared scope)", () => {
  it("connects to the session's cdp_url and ends the session on close", async () => {
    const { fetch, calls } = sessionApi("tf-shared");
    const launch = vi.spyOn(BrowserManager.prototype, "launch").mockResolvedValue(undefined as never);
    vi.spyOn(BrowserManager.prototype, "close").mockResolvedValue(undefined as never);
    const browser = new TinyFishBrowser({ apiKey: "k", fetch, scope: "shared" });

    await browser.launch();
    expect(launch).toHaveBeenCalledWith(expect.objectContaining({ cdpUrl: "wss://host.example/tf-shared" }));

    await browser.close();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST https://api.browser.tinyfish.ai",
      "DELETE https://api.browser.tinyfish.ai/tf-shared",
    ]);
  });

  it("ends the session when the browser disconnects, since close() is then a no-op", async () => {
    const { fetch, calls } = sessionApi("seq");
    vi.spyOn(BrowserManager.prototype, "launch").mockResolvedValue(undefined as never);
    vi.spyOn(BrowserManager.prototype, "close").mockResolvedValue(undefined as never);
    const browser = new TinyFishBrowser({ apiKey: "k", fetch, scope: "shared" });

    await browser.launch();
    browser.handleBrowserDisconnected();
    await vi.waitFor(() => expect(calls.at(-1)?.method).toBe("DELETE"));
    await browser.close();

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST https://api.browser.tinyfish.ai",
      "DELETE https://api.browser.tinyfish.ai/tf-1",
    ]);
  });

  it("ends the session when the CDP connection fails", async () => {
    const { fetch, calls } = sessionApi("tf-broken");
    vi.spyOn(BrowserManager.prototype, "launch").mockRejectedValue(new Error("connect failed"));
    vi.spyOn(BrowserManager.prototype, "close").mockResolvedValue(undefined as never);
    const browser = new TinyFishBrowser({ apiKey: "k", fetch, scope: "shared" });

    await expect(browser.launch()).rejects.toThrow(/connect failed/);
    expect(calls.at(-1)).toEqual({ url: "https://api.browser.tinyfish.ai/tf-broken", method: "DELETE", body: undefined });
  });
});

describe("TinyFishBrowser (thread scope)", () => {
  it("gives each thread its own session and ends one that disconnected before reuse", async () => {
    const { fetch, calls } = sessionApi("seq");
    vi.spyOn(BrowserManager.prototype, "launch").mockResolvedValue(undefined as never);
    vi.spyOn(BrowserManager.prototype, "close").mockResolvedValue(undefined as never);
    const browser = new TinyFishBrowser({ apiKey: "k", fetch, scope: "thread" });
    const threads = (browser as unknown as { threadManager: { getManagerForThread(id: string): Promise<unknown> } })
      .threadManager;

    await browser.launch();
    await threads.getManagerForThread("a");
    await threads.getManagerForThread("b");
    (browser as unknown as { handleThreadBrowserDisconnected(id: string): void }).handleThreadBrowserDisconnected("a");
    await vi.waitFor(() => expect(calls.at(-1)?.method).toBe("DELETE"));
    await threads.getManagerForThread("a");
    await browser.close();

    const lines = calls.map((c) => `${c.method} ${c.url.replace("https://api.browser.tinyfish.ai", "")}`);
    expect(lines.slice(0, 4)).toEqual(["POST ", "POST ", "DELETE /tf-1", "POST "]);
    expect(lines.slice(4).sort()).toEqual(["DELETE /tf-2", "DELETE /tf-3"]);
    expect(lines.filter((l) => l.startsWith("POST")).length).toBe(lines.filter((l) => l.startsWith("DELETE")).length);
  });
});

it("creates one session when two first calls on a thread arrive together", async () => {
  const { fetch, calls } = sessionApi("seq");
  vi.spyOn(BrowserManager.prototype, "launch").mockResolvedValue(undefined as never);
  vi.spyOn(BrowserManager.prototype, "close").mockResolvedValue(undefined as never);
  const browser = new TinyFishBrowser({ apiKey: "k", fetch, scope: "thread" });
  const threads = (browser as unknown as { threadManager: { getManagerForThread(id: string): Promise<unknown> } })
    .threadManager;

  await browser.launch();
  const [first, second] = await Promise.all([threads.getManagerForThread("a"), threads.getManagerForThread("a")]);
  expect(first).toBe(second);
  expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);

  await browser.close();
  expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
    "POST https://api.browser.tinyfish.ai",
    "DELETE https://api.browser.tinyfish.ai/tf-1",
  ]);
});

it("lets a thread retry after its first session failed to open", async () => {
  const { fetch, calls } = sessionApi("seq");
  const launch = vi.spyOn(BrowserManager.prototype, "launch").mockRejectedValueOnce(new Error("connect failed"));
  launch.mockResolvedValue(undefined as never);
  vi.spyOn(BrowserManager.prototype, "close").mockResolvedValue(undefined as never);
  const browser = new TinyFishBrowser({ apiKey: "k", fetch, scope: "thread" });
  const threads = (browser as unknown as { threadManager: { getManagerForThread(id: string): Promise<unknown> } })
    .threadManager;

  await browser.launch();
  await expect(threads.getManagerForThread("a")).rejects.toThrow(/connect failed/);
  await threads.getManagerForThread("a");
  await browser.close();
  expect(calls.filter((c) => c.method === "POST")).toHaveLength(2);
  expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(2);
});

it("keeps a session id whose DELETE failed and retries it on close", async () => {
  const calls: string[] = [];
  let failDelete = true;
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push(`${init?.method} ${String(url)}`);
    if (init?.method === "DELETE") {
      if (failDelete) return new Response("busy", { status: 409 });
      return new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify({ session_id: "tf-r", cdp_url: "wss://h/tf-r" }), { status: 201 });
  }) as unknown as typeof globalThis.fetch;
  vi.spyOn(BrowserManager.prototype, "launch").mockResolvedValue(undefined as never);
  vi.spyOn(BrowserManager.prototype, "close").mockResolvedValue(undefined as never);
  const browser = new TinyFishBrowser({ apiKey: "k", fetch, scope: "thread" });
  const threads = (browser as unknown as { threadManager: { getManagerForThread(id: string): Promise<unknown> } })
    .threadManager;

  await browser.launch();
  await threads.getManagerForThread("a");
  (browser as unknown as { handleThreadBrowserDisconnected(id: string): void }).handleThreadBrowserDisconnected("a");
  await vi.waitFor(() => expect(calls.filter((c) => c.startsWith("DELETE"))).toHaveLength(1));
  failDelete = false;
  await threads.getManagerForThread("a");
  await browser.close();

  expect(calls.filter((c) => c.startsWith("POST"))).toHaveLength(2);
  expect(calls.filter((c) => c === "DELETE https://api.browser.tinyfish.ai/tf-r").length).toBeGreaterThanOrEqual(2);
  expect(calls.at(-1)).toBe("DELETE https://api.browser.tinyfish.ai/tf-r");
});

it("needs an API key before creating a session", async () => {
  vi.stubEnv("TINYFISH_API_KEY", "");
  const browser = new TinyFishBrowser({ scope: "shared" });
  await expect(browser.launch()).rejects.toThrow(/TINYFISH_API_KEY/);
  vi.unstubAllEnvs();
});
