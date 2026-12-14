import type { TinyFish } from "@tiny-fish/sdk";
import { asSchema } from "ai";
import { describe, expect, it, vi } from "vitest";

import { tinyfishSearch } from "../src/index.js";
import { run } from "./helpers.js";

const searchResponse = {
  query: "q",
  page: 0,
  total_results: 3,
  results: [
    {
      position: 1,
      site_name: "a.com",
      snippet: "A",
      title: "First",
      url: "https://a.com/1",
      date: "2026-11-01",
    },
    { position: 2, site_name: "b.com", snippet: "B", title: "Second", url: "https://b.com/2" },
    { position: 3, site_name: "c.com", snippet: "C", title: "Third", url: "https://c.com/3" },
  ],
};

const makeClient = () => {
  const query = vi.fn().mockResolvedValue(searchResponse);
  return { client: { search: { query } } as unknown as TinyFish, query };
};

describe("tinyfishSearch", () => {
  it("maps results to a compact shape", async () => {
    const { client, query } = makeClient();
    const search = tinyfishSearch({ client });

    const output = await run(search, { query: "q" });

    expect(query).toHaveBeenCalledWith({ query: "q" });
    expect(output).toEqual({
      query: "q",
      results: [
        {
          title: "First",
          url: "https://a.com/1",
          snippet: "A",
          siteName: "a.com",
          date: "2026-11-01",
        },
        { title: "Second", url: "https://b.com/2", snippet: "B", siteName: "b.com" },
        { title: "Third", url: "https://c.com/3", snippet: "C", siteName: "c.com" },
      ],
    });
  });

  it("limits results to maxResults", async () => {
    const { client } = makeClient();
    const output = await run(tinyfishSearch({ client, maxResults: 2 }), { query: "q" });

    expect(output.results).toHaveLength(2);
  });

  it.each([
    [Number.NaN, 3],
    [Number.POSITIVE_INFINITY, 3],
    [1.7, 1],
    [0, 1],
  ])("treats maxResults %s as a whole number from 1 to 10", async (maxResults, expected) => {
    const { client } = makeClient();
    const output = await run(tinyfishSearch({ client, maxResults }), { query: "q" });

    expect(output.results).toHaveLength(expected);
  });

  it("drops the time range for research papers, which the API rejects with one", async () => {
    const { client, query } = makeClient();
    await run(tinyfishSearch({ client, domainType: "research_paper" }), {
      query: "q",
      timeRange: "week",
    });
    expect(query).toHaveBeenCalledWith({ query: "q", domain_type: "research_paper" });

    await run(tinyfishSearch({ client }), { query: "q", timeRange: "week", domainType: "news" });
    expect(query).toHaveBeenLastCalledWith({
      query: "q",
      domain_type: "news",
      recency_minutes: 10080,
    });
  });

  it.each([
    ["day", 1440],
    ["week", 10080],
    ["month", 43200],
    ["year", 525600],
  ] as const)("maps timeRange %s to recency_minutes %d", async (timeRange, minutes) => {
    const { client, query } = makeClient();
    await run(tinyfishSearch({ client }), { query: "q", timeRange });

    expect(query).toHaveBeenCalledWith({ query: "q", recency_minutes: minutes });
  });

  it("passes model filters and uppercases the country code", async () => {
    const { client, query } = makeClient();
    await run(tinyfishSearch({ client }), {
      query: "q",
      domainType: "news",
      location: "de",
      includeDomains: ["a.com", "b.com"],
      excludeDomains: ["spam.com"],
      page: 1,
    });

    expect(query).toHaveBeenCalledWith({
      query: "q",
      domain_type: "news",
      location: "DE",
      include_domains: "a.com,b.com",
      exclude_domains: "spam.com",
      page: 1,
    });
  });

  it("uses developer defaults, keeps the developer allow-list and merges exclusions", async () => {
    const { client, query } = makeClient();
    await run(
      tinyfishSearch({
        client,
        domainType: "research_paper",
        excludeDomains: ["pinterest.com"],
        includeDomains: ["arxiv.org"],
        language: "en",
        location: "US",
        purpose: "literature review",
      }),
      { query: "q", includeDomains: ["evil.com"], excludeDomains: ["quora.com"] },
    );

    expect(query).toHaveBeenCalledWith({
      query: "q",
      domain_type: "research_paper",
      exclude_domains: "pinterest.com,quora.com",
      include_domains: "arxiv.org",
      language: "en",
      location: "US",
      purpose: "literature review",
    });
  });

  it("lets the model override default domain type and location", async () => {
    const { client, query } = makeClient();
    await run(tinyfishSearch({ client, domainType: "web", location: "US" }), {
      query: "q",
      domainType: "news",
      location: "gb",
    });

    expect(query).toHaveBeenCalledWith({ query: "q", domain_type: "news", location: "GB" });
  });

  it("propagates API errors", async () => {
    const query = vi.fn().mockRejectedValue(new Error("401 Unauthorized"));
    const search = tinyfishSearch({ client: { search: { query } } as unknown as TinyFish });

    await expect(run(search, { query: "q" })).rejects.toThrow("401 Unauthorized");
  });

  it("exposes a JSON schema the model can call", async () => {
    const { client } = makeClient();
    const schema = await asSchema(tinyfishSearch({ client }).inputSchema).jsonSchema;

    expect(schema).toMatchObject({ type: "object", required: ["query"] });
    expect(Object.keys((schema as { properties: object }).properties)).toEqual([
      "query",
      "timeRange",
      "domainType",
      "location",
      "includeDomains",
      "excludeDomains",
      "page",
      "fetchPageContent",
    ]);
  });
});
