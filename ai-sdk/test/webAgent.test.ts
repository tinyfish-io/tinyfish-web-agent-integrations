import type { TinyFish } from "@tiny-fish/sdk";
import { describe, expect, it, vi } from "vitest";

import { tinyfishWebAgent } from "../src/index.js";
import { run } from "./helpers.js";

const completed = {
  status: "COMPLETED",
  run_id: "run_123",
  result: { status: "found", year: 2008, wins: 53, losses: 19 },
  error: null,
  num_of_steps: 6,
  started_at: "2026-12-10T09:00:00Z",
  finished_at: "2026-12-10T09:01:00Z",
};

const makeClient = (response: object) => {
  const agentRun = vi.fn().mockResolvedValue(response);
  return { client: { agent: { run: agentRun } } as unknown as TinyFish, agentRun };
};

const input = { goal: "Find the Bruins season with the most wins", url: "https://example.com" };

describe("tinyfishWebAgent", () => {
  it("sends only goal and url by default and maps the run", async () => {
    const { client, agentRun } = makeClient(completed);

    const output = await run(tinyfishWebAgent({ client }), input);

    expect(agentRun).toHaveBeenCalledWith(input, undefined);
    expect(output).toEqual({
      runId: "run_123",
      status: "COMPLETED",
      result: { status: "found", year: 2008, wins: 53, losses: 19 },
      error: null,
      steps: 6,
    });
  });

  it("sends the developer's options, never the model's", async () => {
    const { client, agentRun } = makeClient(completed);
    const outputSchema = {
      type: "object",
      properties: { status: { type: "string" }, year: { type: "integer" } },
      required: ["status"],
    };

    await run(
      tinyfishWebAgent({
        client,
        outputSchema,
        browserProfile: "stealth",
        proxyCountryCode: "de",
        profileId: "prof_abc",
      }),
      input,
    );

    expect(agentRun).toHaveBeenCalledWith(
      {
        ...input,
        output_schema: outputSchema,
        browser_profile: "stealth",
        proxy_config: { enabled: true, country_code: "DE" },
        use_profile: true,
        profile_id: "prof_abc",
      },
      undefined,
    );
  });

  it("returns a failed run's error to the model instead of throwing", async () => {
    const { client } = makeClient({
      ...completed,
      status: "FAILED",
      result: null,
      num_of_steps: 2,
      error: {
        code: "TIMEOUT",
        message: "The run timed out",
        category: "AGENT_FAILURE",
        retry_after: null,
      },
    });

    const output = await run(tinyfishWebAgent({ client }), input);

    expect(output).toEqual({
      runId: "run_123",
      status: "FAILED",
      result: null,
      error: { message: "The run timed out", category: "AGENT_FAILURE", code: "TIMEOUT" },
      steps: 2,
    });
  });

  it("passes the AI SDK abort signal to the request", async () => {
    const { client, agentRun } = makeClient(completed);
    const controller = new AbortController();
    const tool = tinyfishWebAgent({ client });

    await tool.execute!(input, {
      toolCallId: "call-1",
      messages: [],
      abortSignal: controller.signal,
    } as never);

    expect(agentRun).toHaveBeenCalledWith(input, { signal: controller.signal });
  });

  it("rejects a url the model made up without a scheme", () => {
    const schema = tinyfishWebAgent({ client: {} as TinyFish }).inputSchema as unknown as {
      safeParse: (v: unknown) => { success: boolean };
    };
    expect(schema.safeParse({ goal: "g", url: "example.com" }).success).toBe(false);
    expect(schema.safeParse({ goal: "g", url: "https://example.com" }).success).toBe(true);
  });
});
