import { vi } from "vitest";

export type CapturedRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: unknown;
  guard: Record<string, unknown>;
};

export const captured: CapturedRequest[] = [];

type Reply = { status?: number; body?: unknown; raw?: string };
let replies: Reply[] = [];

export function queueReply(reply: Reply): void {
  replies.push(reply);
}

export function resetHttp(): void {
  captured.length = 0;
  replies = [];
}

/** Stand-in for OpenClaw's guarded fetch: records the call and returns a queued reply. */
export const fakeGuardedFetch = vi.fn(async (options: Record<string, unknown>) => {
  const init = (options.init ?? {}) as RequestInit;
  const headers = { ...(init.headers as Record<string, string>) };
  captured.push({
    url: String(options.url),
    method: String(init.method ?? "GET"),
    headers,
    body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
    guard: options,
  });
  const reply = replies.shift() ?? { status: 500, body: { error: { code: "NO_REPLY" } } };
  const text = reply.raw ?? JSON.stringify(reply.body);
  return {
    response: new Response(text, {
      status: reply.status ?? 200,
      headers: { "content-type": "application/json" },
    }),
    finalUrl: String(options.url),
    release: vi.fn(async () => {}),
  };
});

export function configWith(
  pluginConfig: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return {
    ...extra,
    plugins: { entries: { tinyfish: { enabled: true, config: pluginConfig } } },
  } as never;
}
