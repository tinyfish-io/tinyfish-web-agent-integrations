import type { TinyFish } from "@tiny-fish/sdk";
import { generateText, stepCountIs } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";

import { tinyfishFetch, tinyfishSearch } from "../src/index.js";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

describe("inside an AI SDK agent loop", () => {
  it("runs search then fetch and hands the results back to the model", async () => {
    const client = {
      search: {
        query: vi.fn().mockResolvedValue({
          query: "tinyfish",
          page: 0,
          total_results: 1,
          results: [
            {
              position: 1,
              site_name: "tinyfish.ai",
              snippet: "S",
              title: "TinyFish",
              url: "https://tinyfish.ai",
            },
          ],
        }),
      },
      fetch: {
        getContents: vi.fn().mockResolvedValue({
          results: [
            {
              url: "https://tinyfish.ai",
              final_url: null,
              title: "TinyFish",
              description: null,
              language: null,
              author: null,
              published_date: null,
              format: "markdown",
              text: "Web infrastructure for AI agents.",
            },
          ],
          errors: [],
        }),
      },
    } as unknown as TinyFish;

    const calls = [
      { toolName: "tinyfishSearch", input: { query: "tinyfish" } },
      { toolName: "tinyfishFetch", input: { urls: ["https://tinyfish.ai"] } },
    ];
    let step = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        const call = calls[step];
        step += 1;
        if (call) {
          return {
            content: [
              {
                type: "tool-call",
                toolCallId: `call-${step}`,
                toolName: call.toolName,
                input: JSON.stringify(call.input),
              },
            ],
            finishReason: { unified: "tool-calls", raw: "tool_calls" },
            usage,
            warnings: [],
          };
        }
        return {
          content: [{ type: "text", text: "TinyFish builds web infrastructure for AI agents." }],
          finishReason: { unified: "stop", raw: "stop" },
          usage,
          warnings: [],
        };
      },
    });

    const result = await generateText({
      model,
      prompt: "What does TinyFish do?",
      tools: {
        tinyfishSearch: tinyfishSearch({ client }),
        tinyfishFetch: tinyfishFetch({ client }),
      },
      stopWhen: stepCountIs(5),
    });

    expect(result.text).toBe("TinyFish builds web infrastructure for AI agents.");
    const toolResults = result.steps.flatMap((s) => s.toolResults);
    expect(toolResults.map((r) => r.toolName)).toEqual(["tinyfishSearch", "tinyfishFetch"]);
    expect(toolResults[1].output).toMatchObject({
      pages: [{ url: "https://tinyfish.ai", text: "Web infrastructure for AI agents." }],
    });
  });
});
