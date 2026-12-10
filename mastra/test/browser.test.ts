import { BrowserManager } from "@mastra/agent-browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createClient } from "../src/client.js";
import { TinyFishBrowser, TinyFishSessions } from "../src/browser/index.js";

type Call = { url: string; method: string; body?: unknown };

function sessionApi(sessionId = "tf-1") {
  const calls: Call[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url: String(url), method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (method === "DELETE") return new Response(null, { status: 204 });
    return new Response(
      JSON.stringify({ session_id: sessionId, cdp_url: `wss://host.example/${sessionId}`, base_url: "https://host.example" }),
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

  it("can turn the proxy off", async () => {
    const { fetch, calls } = sessionApi();
    await new TinyFishSessions(createClient({ apiKey: "k", fetch }), { proxy: false }).create();
    expect(calls[0]!.body).toEqual({ proxy_config: { enabled: false } });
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

  it("ends the session when the CDP connection fails", async () => {
    const { fetch, calls } = sessionApi("tf-broken");
    vi.spyOn(BrowserManager.prototype, "launch").mockRejectedValue(new Error("connect failed"));
    vi.spyOn(BrowserManager.prototype, "close").mockResolvedValue(undefined as never);
    const browser = new TinyFishBrowser({ apiKey: "k", fetch, scope: "shared" });

    await expect(browser.launch()).rejects.toThrow(/connect failed/);
    expect(calls.at(-1)).toEqual({ url: "https://api.browser.tinyfish.ai/tf-broken", method: "DELETE", body: undefined });
  });
});

it("needs an API key before creating a session", async () => {
  vi.stubEnv("TINYFISH_API_KEY", "");
  const browser = new TinyFishBrowser({ scope: "shared" });
  await expect(browser.launch()).rejects.toThrow(/TINYFISH_API_KEY/);
  vi.unstubAllEnvs();
});
