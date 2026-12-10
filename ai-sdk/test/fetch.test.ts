import type { TinyFish } from "@tiny-fish/sdk";
import { describe, expect, it, vi } from "vitest";

import { tinyfishFetch } from "../src/index.js";
import { run } from "./helpers.js";

const page = (overrides: Record<string, unknown> = {}) => ({
  url: "https://example.com",
  final_url: "https://example.com/",
  title: "Example",
  description: "An example page",
  language: "en",
  author: null,
  published_date: "2026-11-28T08:18:15Z",
  format: "markdown",
  text: "# Example\n\nBody text.",
  ...overrides,
});

const makeClient = (response: object) => {
  const getContents = vi.fn().mockResolvedValue(response);
  return { client: { fetch: { getContents } } as unknown as TinyFish, getContents };
};

describe("tinyfishFetch", () => {
  it("returns pages and per-URL errors", async () => {
    const { client, getContents } = makeClient({
      results: [page()],
      errors: [{ url: "https://missing.example", error: "page_not_found" }],
    });

    const output = await run(tinyfishFetch({ client }), {
      urls: ["https://example.com", "https://missing.example"],
    });

    expect(getContents).toHaveBeenCalledWith({
      urls: ["https://example.com", "https://missing.example"],
      format: "markdown",
    });
    expect(output).toEqual({
      pages: [
        {
          url: "https://example.com",
          finalUrl: "https://example.com/",
          title: "Example",
          description: "An example page",
          publishedDate: "2026-11-28T08:18:15Z",
          text: "# Example\n\nBody text.",
        },
      ],
      errors: [{ url: "https://missing.example", error: "page_not_found" }],
    });
  });

  it("truncates long pages to maxCharacters and marks them", async () => {
    const { client } = makeClient({ results: [page({ text: "x".repeat(50) })], errors: [] });

    const output = await run(tinyfishFetch({ client, maxCharacters: 10 }), {
      urls: ["https://example.com"],
    });

    expect(output.pages[0]).toMatchObject({ text: "x".repeat(10), truncated: true });
  });

  it("does not truncate when maxCharacters is 0", async () => {
    const { client } = makeClient({ results: [page({ text: "x".repeat(50_000) })], errors: [] });

    const output = await run(tinyfishFetch({ client, maxCharacters: 0 }), {
      urls: ["https://example.com"],
    });

    expect(output.pages[0].text).toHaveLength(50_000);
    expect(output.pages[0].truncated).toBeUndefined();
  });

  it("asks for highlights when the model passes a query and returns them in rank order", async () => {
    const { client, getContents } = makeClient({
      results: [
        page({
          highlights: [
            { text: "second", rank: 2 },
            { text: "first", rank: 1 },
          ],
        }),
      ],
      errors: [],
    });

    const output = await run(tinyfishFetch({ client }), {
      urls: ["https://example.com"],
      query: "pricing",
    });

    expect(getContents).toHaveBeenCalledWith({
      urls: ["https://example.com"],
      format: "markdown",
      highlights: { query: "pricing" },
    });
    expect(output.pages[0].highlights).toEqual(["first", "second"]);
  });

  it("passes developer options and skips highlights for HTML", async () => {
    const { client, getContents } = makeClient({ results: [], errors: [] });

    await run(
      tinyfishFetch({
        client,
        format: "html",
        ttl: 0,
        perUrlTimeoutMs: 20_000,
        purpose: "pricing research",
      }),
      { urls: ["https://example.com"], query: "pricing" },
    );

    expect(getContents).toHaveBeenCalledWith({
      urls: ["https://example.com"],
      format: "html",
      ttl: 0,
      per_url_timeout_ms: 20_000,
      purpose: "pricing research",
    });
  });

  it("omits empty metadata", async () => {
    const { client } = makeClient({
      results: [
        page({ final_url: null, title: "", description: null, published_date: null, text: null }),
      ],
      errors: [],
    });

    const output = await run(tinyfishFetch({ client }), { urls: ["https://example.com"] });

    expect(output.pages[0]).toEqual({ url: "https://example.com" });
  });
});
