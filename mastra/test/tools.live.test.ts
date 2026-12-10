import { expect, it } from "vitest";

import { createTinyFishTools } from "../src/index.js";

// Runs only with a real key, outside the default config:
// TINYFISH_API_KEY=... npx vitest run --config /dev/null test/tools.live.test.ts
it.skipIf(!process.env.TINYFISH_API_KEY)(
  "searches and reads the live web",
  async () => {
    const { tinyfishSearch, tinyfishFetch } = createTinyFishTools({ maxContentLength: 2000 });
    const ctx = {} as never;

    const search = (await tinyfishSearch.execute!({ query: "mastra agent framework", includeDomains: ["github.com"] }, ctx)) as {
      results: { url: string }[];
    };
    expect(search.results.length).toBeGreaterThan(0);
    expect(search.results.every((r) => new URL(r.url).hostname.endsWith("github.com"))).toBe(true);

    const pages = (await tinyfishFetch.execute!({ urls: ["https://example.com"] }, ctx)) as {
      results: { title: string }[];
    };
    expect(pages.results[0]?.title).toBe("Example Domain");
  },
  60_000,
);
