import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { tinyfishFetch, tinyfishSearch } from "../src/index.js";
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
  });

  it("tags requests with the client name and version, keeping values already set", async () => {
    vi.stubEnv("TF_CLIENT_NAME", undefined as unknown as string);
    vi.stubEnv("TF_CLIENT_VERSION", undefined as unknown as string);
    delete process.env.TF_CLIENT_NAME;
    delete process.env.TF_CLIENT_VERSION;
    const query = vi
      .fn()
      .mockResolvedValue({
        query: "q",
        results: [],
        total_results: 0,
        page: 0,
      });
    const search = tinyfishSearch({ client: { search: { query } } as never });
    await run(search, { query: "q" });
    expect(process.env.TF_CLIENT_NAME).toBe("ai-sdk");
    expect(process.env.TF_CLIENT_VERSION).toBe(VERSION);

    vi.stubEnv("TF_CLIENT_NAME", "my-app");
    await run(search, { query: "q" });
    expect(process.env.TF_CLIENT_NAME).toBe("my-app");
  });
});
