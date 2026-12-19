import { describe, expect, it, vi } from "vitest";

const guardCalls: Array<Record<string, unknown>> = [];

vi.mock("openclaw/plugin-sdk/ssrf-runtime", () => ({
  SsrFBlockedError: class SsrFBlockedError extends Error {},
  fetchWithSsrFGuard: async (params: Record<string, unknown>) => {
    guardCalls.push(params);
    return {
      response: new Response("ok", { status: 200 }),
      release: async () => {},
    };
  },
}));

const { withTinyFishEndpoint } = await import("./tinyfish-runtime.js");

describe("withTinyFishEndpoint", () => {
  it("allows fake-IP proxy ranges while staying scoped to the TinyFish hostname", async () => {
    guardCalls.length = 0;
    const text = await withTinyFishEndpoint(
      {
        url: "https://api.search.tinyfish.ai/v1/search?query=openclaw",
        timeoutSeconds: 10,
        init: { method: "GET", headers: { "X-API-Key": "tf-secret" } },
      },
      (res) => res.text(),
    );
    expect(text).toBe("ok");
    expect(guardCalls).toHaveLength(1);
    expect(guardCalls[0]!.policy).toEqual({
      hostnameAllowlist: ["api.search.tinyfish.ai"],
      allowRfc2544BenchmarkRange: true,
      allowIpv6UniqueLocalRange: true,
    });
  });
});
