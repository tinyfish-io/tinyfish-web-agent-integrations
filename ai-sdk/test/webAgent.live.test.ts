import { expect, it } from "vitest";

import { tinyfishWebAgent } from "../src/index.js";
import { run } from "./helpers.js";

// Calls the real API, so it runs only when asked for explicitly:
// TINYFISH_LIVE_TESTS=1 TINYFISH_API_KEY=... npx vitest run test/webAgent.live.test.ts
it.skipIf(process.env.TINYFISH_LIVE_TESTS !== "1" || !process.env.TINYFISH_API_KEY)(
  "runs a goal on a live site",
  async () => {
    const agent = tinyfishWebAgent({
      outputSchema: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["found", "not_found"] },
          year: { type: "integer" },
          wins: { type: "integer" },
          losses: { type: "integer" },
        },
        required: ["status", "year", "wins", "losses"],
      },
    });

    const output = await run(agent, {
      goal: "Search the teams table for Boston Bruins. Across all result pages, find the row with the most Wins and copy the Year, Wins and Losses columns from that same row.",
      url: "https://www.scrapethissite.com/pages/forms/",
    });

    console.log(JSON.stringify(output));
    expect(output.status).toBe("COMPLETED");
    expect(output.result).toMatchObject({ status: "found", year: 2008, wins: 53, losses: 19 });
  },
  600_000,
);
