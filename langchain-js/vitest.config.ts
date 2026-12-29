import { defineConfig } from "vitest/config";

// The live test calls the real API, so it is excluded unless asked for:
// TINYFISH_LIVE_TESTS=1 TINYFISH_API_KEY=... npx vitest run test/search.live.test.ts
const live = process.env.TINYFISH_LIVE_TESTS === "1";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: live ? [] : ["test/**/*.live.test.ts"],
  },
});
