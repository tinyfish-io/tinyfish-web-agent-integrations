import { expect, it } from "vitest";

import { tinyfishSearch } from "../src/index.js";
import { run } from "./helpers.js";

// Calls the real API, so it runs only when asked for explicitly:
// TINYFISH_LIVE_TESTS=1 TINYFISH_API_KEY=... npx vitest run test/search.live.test.ts
it.skipIf(process.env.TINYFISH_LIVE_TESTS !== "1" || !process.env.TINYFISH_API_KEY)(
  "searches the live web",
  async () => {
    const search = tinyfishSearch({ maxResults: 5 });

    const web = await run(search, { query: "Vercel AI SDK tools registry" });
    const news = await run(search, { query: "AI agents", domainType: "news", timeRange: "week" });
    const scoped = await run(search, { query: "web search API", includeDomains: ["github.com"] });

    for (const output of [web, news, scoped]) {
      expect(output.results.length).toBeGreaterThan(0);
      expect(output.results.length).toBeLessThanOrEqual(5);
    }
    expect(scoped.results.every((r) => new URL(r.url).hostname.endsWith("github.com"))).toBe(true);
    console.log(
      [web, news, scoped]
        .map((o) => `${o.results.length} | ${o.results[0].title} | ${o.results[0].url}`)
        .join("\n"),
    );
  },
  60_000,
);
