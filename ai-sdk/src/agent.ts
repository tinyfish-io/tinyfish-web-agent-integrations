import type { AgentRunParams } from "@tiny-fish/sdk";
import { tool } from "ai";
import { z } from "zod";

import { type TinyFishClientOptions, lazyClient } from "./client.js";

/** Web Agent runs can take minutes, so its client waits longer than the Search and Fetch default. */
export const WEB_AGENT_TIMEOUT_MS = 600_000;

export interface TinyFishWebAgentOptions extends TinyFishClientOptions {
  /**
   * JSON Schema for the run's `result`. Include a `status` and `reason` field so the model can
   * tell whether the goal was met: a `COMPLETED` run has finished, which does not always mean it
   * succeeded.
   */
  outputSchema?: Record<string, unknown>;
  /** `lite` (default) or `stealth` for sites with bot protection. */
  browserProfile?: "lite" | "stealth";
  /** Route the browser through a proxy in this country, such as `US` or `DE`. */
  proxyCountryCode?: string;
  /** Sign in with a saved TinyFish browser profile. */
  useProfile?: boolean;
  /** Use this saved profile instead of the default one. Turns on `useProfile`. */
  profileId?: string;
}

export interface TinyFishWebAgentError {
  message: string;
  /** `SYSTEM_FAILURE`, `AGENT_FAILURE`, `BILLING_FAILURE` or `UNKNOWN`. */
  category: string;
  code?: string;
}

export interface TinyFishWebAgentOutput {
  runId: string | null;
  /** Run status. `COMPLETED` means the run finished; check `result` for whether the goal was met. */
  status: string;
  result: Record<string, unknown> | null;
  error: TinyFishWebAgentError | null;
  steps: number | null;
}

const isHttpUrl = (value: string): boolean => {
  try {
    const { protocol, hostname } = new URL(value);
    return (protocol === "http:" || protocol === "https:") && hostname !== "";
  } catch {
    return false;
  }
};

const inputSchema = z.object({
  goal: z
    .string()
    .min(1)
    .describe(
      "What to do on the site, step by step, and what data to return, such as 'Search for Bruins, open the row with the most wins and return its year, wins and losses'",
    ),
  // Not z.string().url(): that emits `format: "uri"`, which some providers' function
  // declarations reject, and it also accepts file: and javascript: URLs.
  url: z
    .string()
    .refine(isHttpUrl, "Must be a full http:// or https:// URL")
    .describe("The page to start from, a full http:// or https:// URL"),
});

/**
 * Run a goal on a website with the TinyFish Web Agent. It drives a real browser (clicks, typing,
 * forms, pagination, multi-step flows) and returns structured JSON. Use `tinyfishFetch` instead
 * when reading the page is enough: it is faster and cheaper.
 */
export const tinyfishWebAgent = (options: TinyFishWebAgentOptions = {}) => {
  const getClient = lazyClient({
    ...options,
    timeoutMs: options.timeoutMs ?? WEB_AGENT_TIMEOUT_MS,
    // POST /v1/automation/run has no idempotency key, so a retry starts a second run: the
    // actions (form submits) and the billing would repeat. Send each run once.
    maxRetries: 0,
  });

  return tool({
    description:
      "Do something on a website with the TinyFish Web Agent: it runs a real browser to click, type, fill forms and page through results, then returns the requested data as JSON. Takes from several seconds to a few minutes. To just read a page, use tinyfishFetch instead.",
    inputSchema,
    execute: async ({ goal, url }, { abortSignal }): Promise<TinyFishWebAgentOutput> => {
      const params: AgentRunParams = { goal, url };
      if (options.outputSchema !== undefined) params.output_schema = options.outputSchema;
      if (options.browserProfile !== undefined) params.browser_profile = options.browserProfile;
      if (options.proxyCountryCode !== undefined)
        params.proxy_config = {
          enabled: true,
          country_code: options.proxyCountryCode.toUpperCase(),
        };
      if (options.useProfile !== undefined) params.use_profile = options.useProfile;
      if (options.profileId !== undefined) {
        // The API accepts profile_id only together with use_profile: true
        params.use_profile = true;
        params.profile_id = options.profileId;
      }

      const response = await getClient().agent.run(
        params,
        abortSignal ? { signal: abortSignal } : undefined,
      );

      return {
        runId: response.run_id,
        status: response.status,
        result: response.result,
        error: response.error
          ? {
              message: response.error.message,
              category: response.error.category,
              ...(response.error.code ? { code: response.error.code } : {}),
            }
          : null,
        steps: response.num_of_steps,
      };
    },
  });
};
