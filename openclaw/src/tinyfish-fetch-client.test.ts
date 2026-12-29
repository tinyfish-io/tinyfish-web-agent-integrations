import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: Array<{ url: string; init: RequestInit }> = [];
let nextResponse: () => Response = () => new Response("{}");

vi.mock("./tinyfish-runtime.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./tinyfish-runtime.js")>();
  return {
    ...actual,
    withTinyFishEndpoint: async (
      params: { url: string; init: RequestInit },
      run: (response: Response) => Promise<unknown>,
    ) => {
      calls.push({ url: params.url, init: params.init });
      return run(nextResponse());
    },
  };
});

const { runTinyFishFetch } = await import("./tinyfish-fetch-client.js");

const cfg = {
  plugins: {
    entries: {
      tinyfish: { config: { webFetch: { apiKey: "tf-test-key", timeoutSeconds: 20, cacheTtlSeconds: 0 } } },
    },
  },
} as never;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const page = {
  url: "https://app.example.com/dashboard",
  final_url: "https://app.example.com/dashboard?tab=1",
  title: "Dashboard",
  text: "# Dashboard\n\nRevenue is **up** this week.",
};

beforeEach(() => {
  calls.length = 0;
  nextResponse = () => json({ results: [page], errors: [] });
});

describe("TinyFish web_fetch", () => {
  it("posts one URL and returns wrapped markdown", async () => {
    const result = await runTinyFishFetch({ cfg, url: page.url, extractMode: "markdown" });

    expect(calls[0]!.url).toBe("https://api.fetch.tinyfish.ai");
    expect((calls[0]!.init.headers as Record<string, string>)["X-API-Key"]).toBe("tf-test-key");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      urls: [page.url],
      format: "markdown",
      per_url_timeout_ms: 20_000,
      ttl: 0,
    });
    expect(result.extractor).toBe("tinyfish");
    expect(result.finalUrl).toBe(page.final_url);
    expect(result.externalContent).toEqual({ untrusted: true, source: "web_fetch", wrapped: true });
    expect(String(result.text)).toContain("Revenue is **up** this week.");
    expect(String(result.text)).not.toBe(page.text);
    expect(String(result.title)).toContain("Dashboard");
    expect(result.truncated).toBe(false);
  });

  it("keeps the per-page budget within the API limit", async () => {
    const slow = {
      plugins: { entries: { tinyfish: { config: { webFetch: { apiKey: "k", timeoutSeconds: 300 } } } } },
    } as never;
    await runTinyFishFetch({ cfg: slow, url: page.url, extractMode: "markdown" });
    expect(JSON.parse(String(calls[0]!.init.body)).per_url_timeout_ms).toBe(110_000);
  });

  it("converts to plain text in text mode", async () => {
    const result = await runTinyFishFetch({ cfg, url: page.url, extractMode: "text" });
    expect(String(result.text)).not.toContain("# Dashboard");
  });

  it("returns unwrapped, truncated text when the caller asks for source chars", async () => {
    const result = await runTinyFishFetch({
      cfg,
      url: page.url,
      extractMode: "markdown",
      sourceMaxChars: 11,
    });
    expect(result.text).toBe("# Dashboard");
    expect(result.truncated).toBe(true);
    expect(result.externalContent).toBeUndefined();
  });

  it("honours maxChars", async () => {
    nextResponse = () => json({ results: [{ ...page, text: "x".repeat(5_000) }] });
    const result = await runTinyFishFetch({ cfg, url: page.url, extractMode: "markdown", maxChars: 100 });
    expect(result.truncated).toBe(true);
  });

  it("marks text mode truncated when markdown is sliced before conversion", async () => {
    nextResponse = () => json({ results: [{ ...page, text: "# Heading\n\n" + "a ".repeat(200) }] });
    const result = await runTinyFishFetch({ cfg, url: page.url, extractMode: "text", maxChars: 50 });
    expect(result.truncated).toBe(true);
    const sourceResult = await runTinyFishFetch({
      cfg,
      url: page.url,
      extractMode: "text",
      sourceMaxChars: 50,
    });
    expect(sourceResult.truncated).toBe(true);
  });

  it("shares one timeout deadline and skips retry when the budget is spent", async () => {
    const nowSpy = vi.spyOn(Date, "now");
    let clock = 1_000_000;
    nowSpy.mockImplementation(() => clock);
    try {
      const tightCfg = {
        plugins: {
          entries: { tinyfish: { config: { webFetch: { apiKey: "tf-test-key", timeoutSeconds: 5 } } } },
        },
      } as never;
      nextResponse = () => {
        clock += 5_000;
        return json({ results: [], errors: [{ url: page.url, error: "timeout" }] });
      };
      await expect(runTinyFishFetch({ cfg: tightCfg, url: page.url, extractMode: "markdown" })).rejects.toThrow(
        /too long/,
      );
      expect(calls).toHaveLength(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("explains per-URL failures in plain words", async () => {
    nextResponse = () =>
      json({ results: [], errors: [{ url: page.url, error: "bot_blocked", status: 403 }] });
    await expect(runTinyFishFetch({ cfg, url: page.url, extractMode: "markdown" })).rejects.toThrow(
      'TinyFish fetch failed: the site served a bot challenge (HTTP 403). Try tinyfish_agent on this URL with browser_profile "stealth".',
    );
  });

  it("surfaces API errors with wrapped server error text", async () => {
    nextResponse = () => json({ error: { code: "INSUFFICIENT_CREDITS", message: "Top up your wallet" } }, 402);
    await expect(runTinyFishFetch({ cfg, url: page.url, extractMode: "markdown" })).rejects.toThrow(
      /TinyFish Fetch failed \(402\):[\s\S]*EXTERNAL_UNTRUSTED_CONTENT[\s\S]*Top up your wallet[\s\S]*The TinyFish account is out of free allowance/,
    );
  });

  it("treats an empty page as a failure so the caller can fall back", async () => {
    nextResponse = () => json({ results: [{ ...page, text: "   " }] });
    await expect(runTinyFishFetch({ cfg, url: page.url, extractMode: "markdown" })).rejects.toThrow(
      /no content/,
    );
  });

  it("reads Apple developer docs from their data file instead of the JavaScript shell", async () => {
    const apple = "https://developer.apple.com/design/human-interface-guidelines/alerts";
    nextResponse = () =>
      json({
        results: [
          {
            url: "x",
            text: JSON.stringify({
              metadata: { title: "Alerts" },
              abstract: [{ type: "text", text: "An alert gives people critical information." }],
            }),
          },
        ],
      });
    const result = await runTinyFishFetch({ cfg, url: apple, extractMode: "markdown", sourceMaxChars: 5_000 });
    expect(JSON.parse(String(calls[0]!.init.body)).urls).toEqual([
      "https://developer.apple.com/tutorials/data/design/human-interface-guidelines/alerts.json",
    ]);
    expect(calls).toHaveLength(1);
    expect(result.text).toBe("# Alerts\n\nAn alert gives people critical information.");
    expect(result.finalUrl).toBe(apple);
  });

  it("falls back to the page itself when the Apple data file is no help", async () => {
    const apple = "https://developer.apple.com/documentation/swiftui/view";
    const replies = [
      () => json({ results: [], errors: [{ url: "x", error: "page_not_found", status: 404 }] }),
      () => json({ results: [{ ...page, text: "A real page with content." }] }),
    ];
    nextResponse = () => replies.shift()!();
    const result = await runTinyFishFetch({ cfg, url: apple, extractMode: "markdown", sourceMaxChars: 5_000 });
    expect(calls).toHaveLength(2);
    expect(JSON.parse(String(calls[1]!.init.body)).urls).toEqual([apple]);
    expect(result.text).toBe("A real page with content.");
  });

  it("retries a transient failure once", async () => {
    const noTtl = { plugins: { entries: { tinyfish: { config: { webFetch: { apiKey: "k" } } } } } } as never;
    const replies = [
      () => json({ results: [], errors: [{ url: page.url, error: "proxy_error" }] }),
      () => json({ results: [page] }),
    ];
    nextResponse = () => replies.shift()!();
    const result = await runTinyFishFetch({ cfg: noTtl, url: page.url, extractMode: "markdown" });
    expect(calls).toHaveLength(2);
    expect(String(result.text)).toContain("Revenue is");
  });

  it("accepts a cached copy when a live-only fetch is blocked", async () => {
    const replies = [
      () => json({ results: [], errors: [{ url: page.url, error: "bot_blocked", status: 403 }] }),
      () => json({ results: [page] }),
    ];
    nextResponse = () => replies.shift()!();
    const result = await runTinyFishFetch({ cfg, url: page.url, extractMode: "markdown" });
    expect(JSON.parse(String(calls[0]!.init.body)).ttl).toBe(0);
    expect(JSON.parse(String(calls[1]!.init.body))).not.toHaveProperty("ttl");
    expect(String(result.text)).toContain("Revenue is");
  });

  it("does not retry a block when the cache was already allowed", async () => {
    const noTtl = { plugins: { entries: { tinyfish: { config: { webFetch: { apiKey: "k" } } } } } } as never;
    nextResponse = () => json({ results: [], errors: [{ url: page.url, error: "bot_blocked", status: 403 }] });
    await expect(runTinyFishFetch({ cfg: noTtl, url: page.url, extractMode: "markdown" })).rejects.toThrow(/bot challenge/);
    expect(calls).toHaveLength(1);
  });

  it("treats a JavaScript placeholder as a failure and points to the agent", async () => {
    nextResponse = () =>
      json({
        results: [
          { ...page, text: "Please turn on JavaScript in your browser and refresh the page to view its content." },
        ],
      });
    await expect(runTinyFishFetch({ cfg, url: page.url, extractMode: "markdown" })).rejects.toThrow(
      /JavaScript placeholder\. Try tinyfish_agent/,
    );
  });

  it("keeps a long article that merely mentions enabling JavaScript", async () => {
    nextResponse = () =>
      json({ results: [{ ...page, text: `${"Real content. ".repeat(80)} To use the demo, enable JavaScript.` }] });
    const result = await runTinyFishFetch({ cfg, url: page.url, extractMode: "markdown" });
    expect(String(result.text)).toContain("Real content.");
  });

  it.each(["http://127.0.0.1/admin", "http://localhost:3000", "file:///etc/passwd", "not a url"])(
    "blocks %s before calling TinyFish",
    async (url) => {
      await expect(runTinyFishFetch({ cfg, url, extractMode: "markdown" })).rejects.toThrow();
      expect(calls).toHaveLength(0);
    },
  );

  it("requires an API key", async () => {
    const previous = process.env.TINYFISH_API_KEY;
    delete process.env.TINYFISH_API_KEY;
    try {
      await expect(
        runTinyFishFetch({ cfg: {} as never, url: page.url, extractMode: "markdown" }),
      ).rejects.toThrow(/TINYFISH_API_KEY/);
      expect(calls).toHaveLength(0);
    } finally {
      if (previous !== undefined) process.env.TINYFISH_API_KEY = previous;
    }
  });

  it("reuses the search key when only search is configured", async () => {
    const searchOnly = {
      plugins: { entries: { tinyfish: { config: { webSearch: { apiKey: "tf-search-key" } } } } },
    } as never;
    await runTinyFishFetch({ cfg: searchOnly, url: page.url, extractMode: "markdown" });
    expect((calls[0]!.init.headers as Record<string, string>)["X-API-Key"]).toBe("tf-search-key");
  });
});
