import { afterEach, describe, expect, it, vi } from "vitest";

const seen: { timeoutMs?: number }[] = [];

vi.mock("../src/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/client.js")>();
  return {
    ...actual,
    lazyClient: (options: { timeoutMs?: number }) => {
      seen.push(options);
      return actual.lazyClient(options);
    },
  };
});

const { tinyfishWebAgent } = await import("../src/index.js");

describe("tinyfishWebAgent timeout", () => {
  afterEach(() => {
    seen.length = 0;
  });

  it("waits up to 10 minutes by default, since runs can take minutes", () => {
    tinyfishWebAgent({ apiKey: "k" });
    expect(seen.at(-1)?.timeoutMs).toBe(600_000);
  });

  it("keeps a timeoutMs the developer sets", () => {
    tinyfishWebAgent({ apiKey: "k", timeoutMs: 30_000 });
    expect(seen.at(-1)?.timeoutMs).toBe(30_000);
  });
});
