import { readFileSync } from "node:fs";

import { TinyFish } from "@tiny-fish/sdk";
import { asSchema } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { tinyfishSearch } from "../src/index.js";
import { MAX_FETCH_CONFIG_LENGTH, encodeFetchConfig } from "../src/search.js";
import { run } from "./helpers.js";

// A real Search response with fetch "{}", trimmed to one page that was read and one that was not.
const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/search-with-fetch.json", import.meta.url), "utf8"),
);

/** A real SDK client whose HTTP calls go to a stub, so the wire request can be checked. */
const stubbedClient = (body: unknown = fixture, status = 200) => {
  const fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const client = new TinyFish({ apiKey: "test-key", maxRetries: 0 });
  const sent = () => new URL(String((fetchMock.mock.calls[0] as unknown[])[0]));
  return { client, fetchMock, sent };
};

describe("tinyfishSearch page content", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends no fetch parameter and returns no page content when it is not asked for", async () => {
    const { client, sent } = stubbedClient();
    const output = await run(tinyfishSearch({ client }), { query: "example domain iana" });

    expect(sent().origin).toBe("https://api.search.tinyfish.ai");
    expect(sent().searchParams.has("fetch")).toBe(false);
    expect([...sent().searchParams.keys()]).toEqual(["query"]);
    // The SDK's typed search strips fetch fields, as before this change
    expect(output.results[0]).not.toHaveProperty("fetch");
    expect(output.results[1]).not.toHaveProperty("fetchError");
    expect(output).not.toHaveProperty("requestId");
  });

  it("sends fetch={} when the model asks, and returns page text and fetch errors", async () => {
    const { client, sent, fetchMock } = stubbedClient();
    const output = await run(tinyfishSearch({ client, fetchPageContent: true }), {
      query: "example domain iana",
      fetchPageContent: true,
      domainType: "web",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sent().origin).toBe("https://api.search.tinyfish.ai");
    expect(sent().searchParams.get("fetch")).toBe("{}");
    expect(sent().searchParams.get("query")).toBe("example domain iana");
    expect(sent().searchParams.get("domain_type")).toBe("web");

    const [read, failed] = output.results;
    expect(read.fetch).toEqual({
      finalUrl: "http://www.iana.org/help/example-domains",
      title: "Example Domains",
      publishedDate: "2026-09-27",
      text: fixture.results[0].fetch.text,
    });
    expect(read).not.toHaveProperty("fetchError");
    expect(failed).not.toHaveProperty("fetch");
    expect(failed.fetchError).toEqual({
      error: "Content fetch temporarily unavailable",
      status: 503,
    });
  });

  it("uses the developer's fetch configuration, JSON-encoded", async () => {
    const { client, sent } = stubbedClient();
    await run(tinyfishSearch({ client, fetchPageContent: { format: "html" } }), { query: "q" });

    expect(sent().searchParams.get("fetch")).toBe('{"format":"html"}');
  });

  it("lets the model turn page content off for one call, and on again with the developer's configuration", async () => {
    const off = stubbedClient();
    await run(tinyfishSearch({ client: off.client, fetchPageContent: { format: "html" } }), {
      query: "q",
      fetchPageContent: false,
    });
    expect(off.sent().searchParams.has("fetch")).toBe(false);
    vi.unstubAllGlobals();

    const on = stubbedClient();
    await run(tinyfishSearch({ client: on.client, fetchPageContent: { format: "html" } }), {
      query: "q",
      fetchPageContent: true,
    });
    expect(on.sent().searchParams.get("fetch")).toBe('{"format":"html"}');
  });

  it("keeps page content off when the developer sets false, even if the model asks", async () => {
    const { client, sent } = stubbedClient();
    const search = tinyfishSearch({ client, fetchPageContent: false });

    const schema = (await asSchema(search.inputSchema).jsonSchema) as {
      properties: Record<string, unknown>;
    };
    expect(schema.properties).not.toHaveProperty("fetchPageContent");
    expect(search.description).not.toContain("fetchPageContent");

    // A model that sends it anyway: the schema drops the field and execute ignores it
    const parsed = await asSchema(search.inputSchema).validate!({
      query: "q",
      fetchPageContent: true,
    });
    expect(parsed.success && parsed.value).toEqual({ query: "q" });
    const output = await run(search, { query: "q", fetchPageContent: true });
    expect(sent().searchParams.has("fetch")).toBe(false);
    expect(output.results[0]).not.toHaveProperty("fetch");
  });

  it("keeps page content off by default: the input is not offered and is ignored if sent", async () => {
    const { client, sent } = stubbedClient();
    const search = tinyfishSearch({ client });

    const schema = (await asSchema(search.inputSchema).jsonSchema) as {
      properties: Record<string, unknown>;
    };
    expect(schema.properties).not.toHaveProperty("fetchPageContent");
    expect(search.description).not.toContain("fetchPageContent");

    // A model that sends it anyway: the schema drops the field and execute ignores it
    const parsed = await asSchema(search.inputSchema).validate!({
      query: "q",
      fetchPageContent: true,
    });
    expect(parsed.success && parsed.value).toEqual({ query: "q" });
    const output = await run(search, { query: "q", fetchPageContent: true });
    expect(sent().searchParams.has("fetch")).toBe(false);
    expect(output.results[0]).not.toHaveProperty("fetch");
  });

  it("cuts long page text to maxCharacters and marks it truncated", async () => {
    const { client } = stubbedClient();
    const output = await run(tinyfishSearch({ client, fetchPageContent: true, maxCharacters: 10 }), {
      query: "q",
      fetchPageContent: true,
    });

    expect(output.results[0].fetch?.text).toBe("# Example ");
    expect(output.results[0].fetch?.truncated).toBe(true);
  });

  it("keeps all page text with maxCharacters 0", async () => {
    const { client } = stubbedClient();
    const output = await run(tinyfishSearch({ client, fetchPageContent: true, maxCharacters: 0 }), {
      query: "q",
      fetchPageContent: true,
    });

    expect(output.results[0].fetch?.text).toBe(fixture.results[0].fetch.text);
    expect(output.results[0].fetch).not.toHaveProperty("truncated");
  });

  it("returns JSON page content as JSON text, and caps it", async () => {
    // { format: "json" } returns the text as an object, not a string
    const text = { type: "document", children: [{ type: "paragraph", text: "Hello" }] };
    const body = { query: "q", results: [{ ...fixture.results[0], fetch: { text } }] };
    const setting = { fetchPageContent: { format: "json" } };

    const full = await run(tinyfishSearch({ client: stubbedClient(body).client, ...setting }), {
      query: "q",
    });
    expect(full.results[0].fetch).toEqual({ text: JSON.stringify(text) });

    const cut = await run(
      tinyfishSearch({ client: stubbedClient(body).client, ...setting, maxCharacters: 10 }),
      { query: "q" },
    );
    expect(cut.results[0].fetch).toEqual({
      text: JSON.stringify(text).slice(0, 10),
      truncated: true,
    });
  });

  it("returns the request id when the response has one", async () => {
    const { client } = stubbedClient({ ...fixture, request_id: "req-1" });
    const output = await run(tinyfishSearch({ client, fetchPageContent: true }), { query: "q", fetchPageContent: true });

    expect(output.requestId).toBe("req-1");
  });

  it("propagates an API error from a search with page content", async () => {
    const { client } = stubbedClient(
      { error: { code: "INVALID_INPUT", message: "fetch: invalid JSON" } },
      400,
    );

    await expect(
      run(tinyfishSearch({ client, fetchPageContent: true }), { query: "q", fetchPageContent: true }),
    ).rejects.toThrow();
  });

  it.each([
    ["an array", [] as unknown],
    ["null", null],
    ["a string", "{}"],
    ["a number", 1],
  ])("refuses %s as the fetch configuration when the tool is built", (_label, value) => {
    expect(() => tinyfishSearch({ fetchPageContent: value as Record<string, unknown> })).toThrow(
      TypeError,
    );
  });

  it.each([
    ["a Date", () => new Date(0)],
    ["a Map", () => new Map([["format", "html"]])],
    [
      "a class instance",
      () =>
        new (class Config {
          format = "html";
        })(),
    ],
    ["an object whose toJSON returns an array", () => ({ toJSON: () => [] })],
  ])("refuses %s as the fetch configuration when the tool is built", (_label, make) => {
    expect(() =>
      tinyfishSearch({ fetchPageContent: make() as unknown as Record<string, unknown> }),
    ).toThrow(TypeError);
  });

  it("accepts a plain object, including one without a prototype", () => {
    expect(encodeFetchConfig({ format: "html" })).toBe('{"format":"html"}');
    expect(encodeFetchConfig(Object.assign(Object.create(null), { format: "html" }))).toBe(
      '{"format":"html"}',
    );
  });

  it("refuses a fetch configuration that cannot be JSON-encoded", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => tinyfishSearch({ fetchPageContent: circular })).toThrow(/JSON-encoded/);
  });

  it("refuses a fetch configuration over 256 characters once encoded, and accepts exactly 256", () => {
    // {"k":"..."} is 8 characters plus the value
    const exact = { k: "x".repeat(MAX_FETCH_CONFIG_LENGTH - 8) };
    expect(encodeFetchConfig(exact)).toHaveLength(MAX_FETCH_CONFIG_LENGTH);
    expect(() => tinyfishSearch({ fetchPageContent: exact })).not.toThrow();

    const tooLong = { k: "x".repeat(MAX_FETCH_CONFIG_LENGTH - 7) };
    expect(() => tinyfishSearch({ fetchPageContent: tooLong })).toThrow(RangeError);
  });

  it("builds without the setting and with true or false", () => {
    expect(encodeFetchConfig(true)).toBe("{}");
    expect(encodeFetchConfig(false)).toBeUndefined();
    expect(() => tinyfishSearch({ fetchPageContent: true })).not.toThrow();
  });

  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects maxCharacters %s when the tool is built",
    (value) => {
      expect(() => tinyfishSearch({ maxCharacters: value })).toThrow(RangeError);
    },
  );

  it("accepts maxCharacters 0 for no limit", () => {
    expect(() => tinyfishSearch({ maxCharacters: 0 })).not.toThrow();
  });

  it("rejects a non-boolean fetchPageContent from the model", async () => {
    const schema = asSchema(tinyfishSearch({ fetchPageContent: true }).inputSchema);
    const bad = await schema.validate!({ query: "q", fetchPageContent: "yes" });
    expect(bad.success).toBe(false);
    const good = await schema.validate!({ query: "q", fetchPageContent: true });
    expect(good.success).toBe(true);
  });

  it("emits a model-friendly JSON schema: a plain optional boolean, no format keywords", async () => {
    const tool = tinyfishSearch({ fetchPageContent: true });
    const schema = (await asSchema(tool.inputSchema).jsonSchema) as {
      properties: Record<string, Record<string, unknown>>;
      required: string[];
    };

    expect(schema.properties.fetchPageContent).toEqual({
      type: "boolean",
      description:
        "Also return each result's page text, so no separate fetch is needed. Slower; use it when snippets are not enough",
    });
    expect(schema.required).toEqual(["query"]);
    expect(JSON.stringify(schema)).not.toMatch(/"format"|"pattern"|"anyOf"|"oneOf"/);
    expect(tool.description!.length).toBeLessThanOrEqual(1024);
  });
});
