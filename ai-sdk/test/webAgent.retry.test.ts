import { asSchema } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { tinyfishSearch, tinyfishWebAgent } from "../src/index.js";
import { run } from "./helpers.js";

const input = { goal: "Submit the contact form", url: "https://example.com" };

/** Stub the network with the real SDK in place: every request gets `status`. */
const stubFetch = (status: number) => {
  const fetch = vi.fn(async () =>
    new Response(JSON.stringify({ error: { message: `HTTP ${status}` } }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

describe("tinyfishWebAgent does not retry a run", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // POST /v1/automation/run has no idempotency key: a retry starts a second run, which repeats
  // the run's actions (form submits) and its billing.
  for (const status of [401, 402, 408, 429, 500, 503]) {
    it(`sends POST /v1/automation/run once on HTTP ${status}`, async () => {
      const fetch = stubFetch(status);

      await expect(run(tinyfishWebAgent({ apiKey: "k" }), input)).rejects.toThrow();

      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toMatch(/\/v1\/automation\/run$/);
      expect(init.method).toBe("POST");
    });
  }

  it("sends a run once when the connection fails", async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    vi.stubGlobal("fetch", fetch);

    await expect(run(tinyfishWebAgent({ apiKey: "k" }), input)).rejects.toThrow();

    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("leaves Search on the SDK's retries, since a search is safe to repeat", async () => {
    const fetch = stubFetch(503);

    await expect(run(tinyfishSearch({ apiKey: "k" }), { query: "q" })).rejects.toThrow();

    expect(fetch).toHaveBeenCalledTimes(3);
  }, 15_000);
});

describe("tinyfishWebAgent url input", () => {
  const schema = tinyfishWebAgent({ apiKey: "k" }).inputSchema as unknown as {
    safeParse: (v: unknown) => { success: boolean };
  };

  it.each([
    "https://example.com",
    "http://example.com/a?b=c",
    "HTTPS://EXAMPLE.COM",
  ])("accepts %s", (url) => {
    expect(schema.safeParse({ goal: "g", url }).success).toBe(true);
  });

  it.each([
    "example.com",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "ftp://example.com",
    "data:text/html,hi",
    "https://",
    "not a url",
  ])("rejects %s", (url) => {
    expect(schema.safeParse({ goal: "g", url }).success).toBe(false);
  });

  it("emits a JSON schema with no format keyword, which Gemini function declarations reject", async () => {
    const jsonSchema = await asSchema(tinyfishWebAgent({ apiKey: "k" }).inputSchema).jsonSchema;
    expect(JSON.stringify(jsonSchema)).not.toContain('"format"');
    expect(jsonSchema).toMatchObject({
      type: "object",
      properties: { goal: { type: "string" }, url: { type: "string" } },
      required: ["goal", "url"],
    });
  });
});
