import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { TinyFish } from "@tiny-fish/sdk";

import { DEFAULT_TIMEOUT_MS, lazyClient } from "../src/client.js";
import { tinyfishFetch, tinyfishSearch, tinyfishWebAgent } from "../src/index.js";
import { VERSION } from "../src/version.js";
import { run } from "./helpers.js";

describe("client", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps VERSION in step with package.json", () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    );
    expect(VERSION).toBe(pkg.version);
  });

  it("builds the tools without an API key; the key is needed only to run them", () => {
    vi.stubEnv("TINYFISH_API_KEY", "");
    expect(() => tinyfishSearch()).not.toThrow();
    expect(() => tinyfishFetch()).not.toThrow();
    expect(() => tinyfishWebAgent()).not.toThrow();
  });

  it("tags its own client's requests without touching process.env", () => {
    vi.stubEnv("TF_CLIENT_NAME", "my-app");
    const tf = lazyClient({ apiKey: "k" })() as unknown as {
      _buildHeaders: () => Record<string, string>;
      timeout: number;
    };
    const headers = tf._buildHeaders();
    expect(headers["X-TF-Client-Name"]).toBe("ai-sdk");
    expect(headers["X-TF-Client-Version"]).toBe(VERSION);
    expect(process.env.TF_CLIENT_NAME).toBe("my-app");
    expect(tf.timeout).toBe(DEFAULT_TIMEOUT_MS);
  });

  it("leaves a client the caller passes in untouched", () => {
    const own = new TinyFish({ apiKey: "k", timeout: 5_000 });
    expect(lazyClient({ client: own, timeoutMs: 1 })()).toBe(own);
    expect(own.timeout).toBe(5_000);
  });

  it("uses timeoutMs for the client it creates", () => {
    const tf = lazyClient({ apiKey: "k", timeoutMs: 30_000 })() as unknown as { timeout: number };
    expect(tf.timeout).toBe(30_000);
  });

  it("returns as soon as the tool call is aborted", async () => {
    const query = vi.fn(() => new Promise(() => {}));
    const search = tinyfishSearch({ client: { search: { query } } as never });
    const controller = new AbortController();
    const pending = search.execute!({ query: "q" }, {
      toolCallId: "call-1",
      messages: [],
      abortSignal: controller.signal,
    } as never);
    controller.abort(new Error("stopped"));
    await expect(pending).rejects.toThrow("stopped");
  });
});
