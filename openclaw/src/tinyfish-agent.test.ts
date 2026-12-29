import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { url: string; method: string; body?: Record<string, unknown>; headers: Record<string, string> };
const calls: Call[] = [];
let replies: Array<() => Response> = [];

vi.mock("./tinyfish-runtime.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./tinyfish-runtime.js")>();
  return {
    ...actual,
    withTinyFishEndpoint: async (
      params: { url: string; init: RequestInit },
      run: (response: Response) => Promise<unknown>,
    ) => {
      calls.push({
        url: params.url,
        method: String(params.init.method),
        headers: params.init.headers as Record<string, string>,
        ...(params.init.body ? { body: JSON.parse(String(params.init.body)) } : {}),
      });
      const next = replies.shift();
      if (!next) throw new Error(`unexpected request ${params.url}`);
      return run(next());
    },
  };
});

const { runTinyFishAgent, readTinyFishAgentRun } = await import("./tinyfish-agent-client.js");
const { buildTinyFishAgentApproval, createTinyFishAgentTools } = await import(
  "./tinyfish-agent-tool.js"
);

const cfg = {
  plugins: { entries: { tinyfish: { config: { webSearch: { apiKey: "tf-key" } } } } },
} as never;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const base = { cfg, url: "https://shop.example.com", goal: "Return the price", pollIntervalMs: 1 };

beforeEach(() => {
  calls.length = 0;
  replies = [];
});

describe("tinyfish_agent", () => {
  it("starts a run, polls until it completes and wraps the result as untrusted", async () => {
    replies = [
      () => json({ run_id: "run_1", streaming_url: "https://tf.example/live/run_1" }),
      () => json({ run_id: "run_1", status: "RUNNING" }),
      () => json({ run_id: "run_1", status: "COMPLETED", result: { price: "$19" } }),
    ];
    const started: unknown[] = [];
    const out = await runTinyFishAgent({ ...base, onProgress: (run) => started.push(run) });

    expect(calls[0]).toMatchObject({
      url: "https://agent.tinyfish.ai/v1/automation/run-async",
      method: "POST",
      body: {
        url: base.url,
        goal: base.goal,
        browser_profile: "lite",
        api_integration: "openclaw",
      },
    });
    expect(calls[0]!.headers["X-API-Key"]).toBe("tf-key");
    expect(calls[0]!.headers["X-TF-Client-Name"]).toBe("openclaw");
    expect(calls[1]!.url).toBe("https://agent.tinyfish.ai/v1/runs/run_1");
    expect(started).toEqual([
      { runId: "run_1", status: "PENDING", streamingUrl: "https://tf.example/live/run_1" },
      { runId: "run_1", status: "RUNNING", streamingUrl: "https://tf.example/live/run_1" },
    ]);
    expect(out.status).toBe("COMPLETED");
    expect(String(out.result)).toContain('{"price":"$19"}');
    expect(String(out.result)).toContain("EXTERNAL_UNTRUSTED_CONTENT");
    expect(out.externalContent).toMatchObject({ untrusted: true, provider: "tinyfish" });
  });

  it("sends stealth, proxy and profile options", async () => {
    replies = [
      () => json({ run_id: "run_2" }),
      () => json({ run_id: "run_2", status: "COMPLETED", result: "ok" }),
    ];
    await runTinyFishAgent({
      ...base,
      browserProfile: "stealth",
      proxyCountryCode: "JP",
      profileId: "prof_1",
    });
    expect(calls[0]!.body).toMatchObject({
      browser_profile: "stealth",
      proxy_config: { enabled: true, country_code: "JP" },
      use_profile: true,
      profile_id: "prof_1",
    });
  });

  it("hands back the run id when the wait runs out, without cancelling", async () => {
    const slow = {
      plugins: {
        entries: { tinyfish: { config: { webAgent: { apiKey: "k", maxWaitSeconds: 0.02 } } } },
      },
    } as never;
    replies = [() => json({ run_id: "run_3" }), ...Array.from({ length: 50 }, () => () => json({ run_id: "run_3", status: "RUNNING" }))];
    const out = await runTinyFishAgent({ ...base, cfg: slow });
    expect(out.status).toBe("RUNNING");
    expect(String(out.note)).toContain("tinyfish_agent_status");
    expect(calls.some((call) => call.url.endsWith("/cancel"))).toBe(false);
  });

  it("cancels the run when the caller aborts", async () => {
    const controller = new AbortController();
    replies = [
      () => json({ run_id: "run_4" }),
      () => {
        controller.abort(new Error("stop"));
        return json({ run_id: "run_4", status: "RUNNING" });
      },
      () => json({}),
      () => json({ run_id: "run_4", status: "CANCELLED" }),
    ];
    const out = await runTinyFishAgent({ ...base, signal: controller.signal });
    expect(out).toMatchObject({ runId: "run_4", status: "CANCELLED" });
    expect(calls.at(-2)).toMatchObject({
      url: "https://agent.tinyfish.ai/v1/runs/run_4/cancel",
      method: "POST",
    });
  });

  it("reports what really happened when the run finished before the cancel landed", async () => {
    const controller = new AbortController();
    replies = [
      () => json({ run_id: "run_4b" }),
      () => {
        controller.abort(new Error("stop"));
        return json({ run_id: "run_4b", status: "RUNNING" });
      },
      () => json({ run_id: "run_4b", status: "COMPLETED" }),
      () => json({ run_id: "run_4b", status: "COMPLETED", result: "order placed" }),
    ];
    const out = await runTinyFishAgent({ ...base, signal: controller.signal });
    expect(out.status).toBe("COMPLETED");
    expect(String(out.result)).toContain("order placed");
  });

  it("never claims a run stopped when cancel fails", async () => {
    const controller = new AbortController();
    replies = [
      () => json({ run_id: "run_5" }),
      () => {
        controller.abort(new Error("stop"));
        return json({ run_id: "run_5", status: "RUNNING" });
      },
      () => json({ error: { message: "nope" } }, 500),
    ];
    const out = await runTinyFishAgent({ ...base, signal: controller.signal });
    expect(out.status).toBe("UNKNOWN");
    expect(String(out.error)).toContain("may still be active");
  });

  it("keeps polling through a transient error but stops on a client error", async () => {
    replies = [
      () => json({ run_id: "run_6" }),
      () => json({ error: { message: "busy" } }, 503),
      () => json({ run_id: "run_6", status: "COMPLETED", result: "ok" }),
    ];
    expect((await runTinyFishAgent(base)).status).toBe("COMPLETED");

    replies = [
      () => json({ run_id: "run_6b" }),
      () => json({ error: { message: "slow down" } }, 429),
      () => json({ run_id: "run_6b", status: "COMPLETED", result: "ok" }),
    ];
    expect((await runTinyFishAgent(base)).status).toBe("COMPLETED");
  });

  it("keeps the run id when a status check is refused, so the run is not lost or restarted", async () => {
    replies = [() => json({ run_id: "run_7" }), () => json({ error: { message: "gone" } }, 404)];
    const out = await runTinyFishAgent(base);
    expect(out).toMatchObject({ runId: "run_7", status: "UNKNOWN" });
    expect(String(out.error)).toContain("(404)");
    expect(String(out.note)).toContain("do not start the task again");
  });

  it("warns that a run may exist when the start request gets no answer", async () => {
    replies = [
      () => {
        throw new Error("socket hang up");
      },
    ];
    await expect(runTinyFishAgent(base)).rejects.toThrow(/may be running/);
    expect(calls).toHaveLength(1);
  });

  it("uses the default profile when only use_profile is set", async () => {
    replies = [
      () => json({ run_id: "run_7b" }),
      () => json({ run_id: "run_7b", status: "COMPLETED", result: "ok" }),
    ];
    await runTinyFishAgent({ ...base, useProfile: true });
    expect(calls[0]!.body).toMatchObject({ use_profile: true });
    expect(calls[0]!.body).not.toHaveProperty("profile_id");
  });

  it("explains an empty wallet with wrapped server error text", async () => {
    replies = [() => json({ error: { code: "INSUFFICIENT_CREDITS", message: "Wallet empty" } }, 402)];
    await expect(runTinyFishAgent(base)).rejects.toThrow(
      /TinyFish Agent failed \(402\):[\s\S]*EXTERNAL_UNTRUSTED_CONTENT[\s\S]*Wallet empty[\s\S]*The TinyFish account is out of/,
    );
  });

  it("turns a sign-in hint into an absolute link and reports failures", async () => {
    replies = [
      () => json({ run_id: "run_8" }),
      () =>
        json({
          run_id: "run_8",
          status: "FAILED",
          error: { message: "Login wall", profile_hint: { setup_url: "/profiles/new?site=x" } },
        }),
    ];
    const out = await runTinyFishAgent(base);
    expect(out.status).toBe("FAILED");
    expect(String(out.error)).toContain("Login wall");
    expect(out.profileHint).toEqual({ setupUrl: "https://agent.tinyfish.ai/profiles/new?site=x" });
  });

  it.each(["http://127.0.0.1:8080", "http://localhost/admin", "file:///etc/passwd"])(
    "refuses %s before calling TinyFish",
    async (url) => {
      await expect(runTinyFishAgent({ ...base, url })).rejects.toThrow();
      expect(calls).toHaveLength(0);
    },
  );

  it("needs a key", async () => {
    const previous = process.env.TINYFISH_API_KEY;
    delete process.env.TINYFISH_API_KEY;
    try {
      await expect(runTinyFishAgent({ ...base, cfg: {} as never })).rejects.toThrow(
        /tinyfish_agent needs a TinyFish API key/,
      );
    } finally {
      if (previous !== undefined) process.env.TINYFISH_API_KEY = previous;
    }
  });
});

describe("tinyfish_agent_status", () => {
  it("reads a run", async () => {
    replies = [() => json({ run_id: "run_9", status: "COMPLETED", result: "done" })];
    const out = await readTinyFishAgentRun({ cfg, runId: "run_9" });
    expect(out.status).toBe("COMPLETED");
    expect(calls).toHaveLength(1);
  });

  it("cancels first when asked", async () => {
    replies = [() => json({}), () => json({ run_id: "run_9", status: "CANCELLED" })];
    const out = await readTinyFishAgentRun({ cfg, runId: "run_9", cancel: true });
    expect(calls[0]!.url).toBe("https://agent.tinyfish.ai/v1/runs/run_9/cancel");
    expect(out.status).toBe("CANCELLED");
  });

  it("rejects ids that could change the request path", async () => {
    await expect(readTinyFishAgentRun({ cfg, runId: "../wallet" })).rejects.toThrow(/valid/);
    expect(calls).toHaveLength(0);
  });
});

describe("approval and tool wiring", () => {
  const api = (config: unknown) => ({ config }) as never;

  it("lets ordinary runs through by default and asks for every run in ask mode", () => {
    const params = { url: "https://a.com", goal: "g" };
    expect(buildTinyFishAgentApproval(api(cfg), params)).toBeUndefined();
    const ask = {
      plugins: {
        entries: { tinyfish: { config: { webAgent: { apiKey: "k", approval: "ask" } } } },
      },
    };
    expect(buildTinyFishAgentApproval(api(ask), params)).toHaveProperty("requireApproval");
  });

  it("asks before a signed-in run by default, naming the site and goal", () => {
    const approval: any = buildTinyFishAgentApproval(api(cfg), {
      url: "https://shop.example.com/cart",
      goal: "Add the blue shirt to the cart",
      use_profile: true,
    });
    expect(approval?.requireApproval.title).toBe("Run TinyFish web agent on shop.example.com");
    expect(approval?.requireApproval.description).toContain("Signed in with your saved");
    expect(approval?.requireApproval.description).toContain("Add the blue shirt");
    expect(approval?.requireApproval.allowedDecisions).toEqual(["allow-once", "deny"]);
  });

  it("blocks a goal longer than the approval card can show in full", () => {
    const blocked = buildTinyFishAgentApproval(api(cfg), {
      url: "https://a.com",
      goal: "x".repeat(900),
      use_profile: true,
    }) as any;
    expect(blocked.block).toBe(true);
    expect(blocked.blockReason).toContain("380 characters");
  });

  it("reads api.runtime.config.current() for rotated keys and updated approval mode", async () => {
    let liveCfg: unknown = {
      plugins: { entries: { tinyfish: { config: { webAgent: { apiKey: "tf-old-key", approval: "signed-in" } } } } },
    };
    const dynamicApi = {
      config: liveCfg,
      runtime: { config: { current: () => liveCfg } },
    } as never;
    liveCfg = {
      plugins: { entries: { tinyfish: { config: { webAgent: { apiKey: "tf-rotated-key", approval: "ask" } } } } },
    };
    expect(
      buildTinyFishAgentApproval(dynamicApi, { url: "https://a.com", goal: "g" }),
    ).toHaveProperty("requireApproval");
    const [, statusTool] = createTinyFishAgentTools(dynamicApi) as any[];
    replies = [() => json({ run_id: "run_rot", status: "COMPLETED", result: "ok" })];
    await statusTool.execute("tc1", { run_id: "run_rot" });
    expect(calls[0]!.headers["X-API-Key"]).toBe("tf-rotated-key");
  });

  it("blocks an over-long goal before asking anyone", () => {
    const blocked = buildTinyFishAgentApproval(api(cfg), {
      url: "https://a.com",
      goal: "x".repeat(2_001),
    }) as any;
    expect(blocked).toEqual({ block: true, blockReason: "goal must be at most 2000 characters." });
  });

  it("blocks private targets and a missing key before asking anyone", () => {
    const blocked = buildTinyFishAgentApproval(api(cfg), {
      url: "http://169.254.169.254/",
      goal: "g",
    }) as any;
    expect(blocked.block).toBe(true);
    const previous = process.env.TINYFISH_API_KEY;
    delete process.env.TINYFISH_API_KEY;
    try {
      const noKey = buildTinyFishAgentApproval(api({}), { url: "https://a.com", goal: "g" }) as any;
      expect(noKey.block).toBe(true);
      expect(noKey.blockReason).toContain("TINYFISH_API_KEY");
    } finally {
      if (previous !== undefined) process.env.TINYFISH_API_KEY = previous;
    }
  });

  it("declares a time budget that covers approval plus the wait", () => {
    const [agent] = createTinyFishAgentTools(api(cfg)) as any[];
    expect(agent.getExecutionTimeoutMs()).toBe(120_000 + 300_000 + 30_000);
  });

  it("skips the prompt when approval is set to allow", () => {
    const allow = {
      plugins: { entries: { tinyfish: { config: { webAgent: { approval: "allow" } } } } },
    };
    process.env.TINYFISH_API_KEY = "tf-env";
    try {
      expect(
        buildTinyFishAgentApproval(api(allow), {
          url: "https://a.com",
          goal: "g",
          use_profile: true,
        }),
      ).toBeUndefined();
    } finally {
      delete process.env.TINYFISH_API_KEY;
    }
  });

  it("registers the tool names the manifest declares", async () => {
    const { readFileSync } = await import("node:fs");
    const manifest = JSON.parse(
      readFileSync(new URL("../openclaw.plugin.json", import.meta.url), "utf8"),
    );
    const names = createTinyFishAgentTools(api(cfg)).map((tool) => tool.name);
    expect(names).toEqual(manifest.contracts.tools);
  });

  it("returns the run as JSON text and details, and reports the live view while running", async () => {
    const [agent] = createTinyFishAgentTools(api(cfg));
    replies = [
      () => json({ run_id: "run_10", streaming_url: "https://tf.example/live/run_10" }),
      () => json({ run_id: "run_10", status: "COMPLETED", result: "ok" }),
    ];
    const updates: any[] = [];
    vi.useFakeTimers();
    try {
      const pending = (agent as any).execute(
        "id",
        { url: "https://a.com", goal: "g", browser_profile: "stealth", proxy_country_code: "jp" },
        undefined,
        (update: unknown) => updates.push(update),
      );
      await vi.advanceTimersByTimeAsync(3_000);
      const out = await pending;
      expect(out.details.status).toBe("COMPLETED");
      expect(JSON.parse(out.content[0].text)).toEqual(out.details);
    } finally {
      vi.useRealTimers();
    }
    expect(calls[0]!.body).toMatchObject({
      browser_profile: "stealth",
      proxy_config: { enabled: true, country_code: "JP" },
    });
    expect(updates[0].details).toEqual({
      runId: "run_10",
      status: "PENDING",
      streamingUrl: "https://tf.example/live/run_10",
    });
  });

  it("rejects a call without a goal before spending anything", async () => {
    const [agent] = createTinyFishAgentTools(api(cfg));
    await expect((agent as any).execute("id", { url: "https://a.com" })).rejects.toThrow(
      /both url and goal/,
    );
    expect(calls).toHaveLength(0);
  });
});
