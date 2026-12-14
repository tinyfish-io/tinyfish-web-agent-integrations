# @tiny-fish/ai-sdk

Web search, page fetch and web agent tools for the [Vercel AI SDK](https://ai-sdk.dev), powered by [TinyFish](https://tinyfish.ai).

- **`tinyfishSearch`** searches the live web and returns ranked results with titles, URLs, snippets and dates. It can filter by time range, country, domain, and result type (web, news or research papers).
- **`tinyfishFetch`** reads up to 10 pages at once. Each page is rendered in a real browser, so JavaScript-heavy sites work, and comes back as clean Markdown.
- **`tinyfishWebAgent`** runs a goal on a website with the TinyFish Web Agent: it drives a real browser to click, type, fill forms and page through results, and returns structured JSON.

Works with AI SDK 5, 6 and 7. Search and Fetch are free within daily allowances.

## Install

```bash
npm install @tiny-fish/ai-sdk ai zod
```

Get an API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys) and set it:

```bash
export TINYFISH_API_KEY=your-api-key
```

## Use

```ts
import { tinyfishFetch, tinyfishSearch } from "@tiny-fish/ai-sdk";
import { gateway, generateText, stepCountIs } from "ai";

const { text } = await generateText({
  model: gateway("openai/gpt-5-mini"),
  prompt: "What changed in the EU AI Act this week? Cite your sources.",
  tools: {
    tinyfishSearch: tinyfishSearch(),
    tinyfishFetch: tinyfishFetch(),
  },
  stopWhen: stepCountIs(5),
});
```

This example uses the [AI Gateway](https://ai-sdk.dev/providers/ai-sdk-providers/ai-gateway), which reads `AI_GATEWAY_API_KEY`. With another provider, set that provider's key instead.

The model searches, picks the results worth reading, fetches them, and answers from the page text. The tools work the same way with `streamText`, `ToolLoopAgent`, and any model provider.

## `tinyfishSearch(options?)`

The model chooses `query` and, when useful, `timeRange` (`day`, `week`, `month`, `year`), `domainType` (`web`, `news`, `research_paper`), `location` (two-letter country code), `includeDomains`, `excludeDomains`, `page` and `fetchPageContent`. TinyFish Search takes no date or recency filter for research papers, so `timeRange` is ignored when the result type is `research_paper`.

Options you set in code:

| Option           | Description                                                    |
| ---------------- | -------------------------------------------------------------- |
| `apiKey`         | TinyFish API key. Defaults to `TINYFISH_API_KEY`.              |
| `client`         | An existing `TinyFish` client from `@tiny-fish/sdk` to reuse.  |
| `timeoutMs`      | Most time one request may take, retries included. Default 120000. |
| `maxResults`     | Most results returned to the model, 1 to 10. Default 10.       |
| `domainType`     | Default result type. The model can override it.                |
| `location`       | Default country code, such as `US`. The model can override it. |
| `language`       | Language code for results, such as `en`.                       |
| `includeDomains` | Only search these domains. The model cannot widen this list.   |
| `excludeDomains` | Never return these domains. Combined with any the model adds.  |
| `purpose`        | Why you are searching. Helps TinyFish tailor results.          |
| `fetchPageContent` | Also return each result's page text. `true`, or a fetch configuration object such as `{ format: "html" }` (at most 256 characters once JSON-encoded). Unset: off, and the model can turn it on for one call. `true` or an object: on, and the model can turn it off for one call. `false`: always off, and the model is not offered the input. |
| `maxCharacters`  | Most characters of page text per result when page content is returned. Longer pages are cut and marked `truncated: true`. Default 20000. `0` for no limit. |

For example, a research assistant that only reads papers:

```ts
tinyfishSearch({ domainType: "research_paper", excludeDomains: ["pinterest.com"] });
```

### Page content in search results

By default, search returns snippets and the model calls `tinyfishFetch` to read the pages it picks. To get every result's page text in the same call, set `fetchPageContent`:

```ts
tinyfishSearch({ fetchPageContent: true, maxResults: 5 });
```

If you leave it unset, the model can still set `fetchPageContent: true` on a single search. To make sure it never does, set `fetchPageContent: false`: the model is then not offered the input.

A search with page content takes longer than one without. Each result then has `fetch` with the page text, or `fetchError` when that page could not be read; the other results are unaffected.

`maxResults` only trims what the model sees: TinySearch reads the page of every result it returns (up to 10), so the search above still waits for those reads. `maxCharacters` caps each page, not the whole response, so ten pages at the default cap can still be about 200,000 characters. Lower `maxCharacters` if that is too much for your model's context.

Output:

```ts
{
  query: string;
  results: {
    title: string;
    url: string;
    snippet: string;
    siteName: string;
    date?: string;
    // Only when page content was requested:
    fetch?: {
      finalUrl?: string;
      title?: string;
      description?: string;
      author?: string;
      publishedDate?: string;
      language?: string;
      text?: string;
      truncated?: boolean;
    };
    fetchError?: unknown; // as TinyFish returns it, such as { error: string; status?: number }
  }[];
  requestId?: string; // when TinyFish returns one; include it when reporting failed page reads
}
```

## `tinyfishFetch(options?)`

The model passes `urls` (1 to 10).

Options you set in code:

| Option            | Description                                                                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`          | TinyFish API key. Defaults to `TINYFISH_API_KEY`.                                                                                            |
| `client`          | An existing `TinyFish` client from `@tiny-fish/sdk` to reuse.                                                                                |
| `timeoutMs`       | Most time one request may take, retries included. Default 120000.                                                                            |
| `format`          | `markdown` (default) or `html`.                                                                                                              |
| `maxCharacters`   | Most characters of text per page, to keep context small. Longer pages are cut and marked `truncated: true`. Default 20000. `0` for no limit. |
| `ttl`             | Accept a cached copy up to this many seconds old. `0` asks for a live fetch.                                                                 |
| `perUrlTimeoutMs` | Time budget per URL, up to 110000 ms. A slow page fails on its own without failing the rest.                                                 |
| `purpose`         | Why you are reading the pages. Sent with the request for TinyFish's analytics; it does not change the page text.                            |

Output:

```ts
{
  pages: {
    url: string;
    finalUrl?: string;
    title?: string;
    description?: string;
    publishedDate?: string;
    text?: string;
    truncated?: boolean;
  }[];
  errors: { url: string; error: string }[]; // such as "page_not_found" or "bot_blocked"
}
```

A page that fails is listed in `errors` and the other pages still return.

## `tinyfishWebAgent(options?)`

The model passes `goal` (what to do and what to return) and `url` (the page to start from). A run takes from several seconds to a few minutes. When reading a page is enough, `tinyfishFetch` is faster and cheaper.

Options you set in code:

| Option             | Description                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `apiKey`           | TinyFish API key. Defaults to `TINYFISH_API_KEY`.                                            |
| `client`           | An existing `TinyFish` client from `@tiny-fish/sdk` to reuse. Create it with `maxRetries: 0`: the SDK retries failed requests by default, and a retried run is a second run. |
| `timeoutMs`        | Most time one run may take. Default 600000, since runs can take minutes. Ignored when you pass your own `client`; set the timeout on that client instead. |
| `outputSchema`     | JSON Schema for the run's `result`.                                                          |
| `browserProfile`   | `lite` (default) or `stealth` for sites with bot protection.                                 |
| `proxyCountryCode` | Route the browser through a proxy in this country, such as `US` or `DE`.                     |
| `useProfile`       | Start the run signed in with your default saved TinyFish profile.                            |
| `profileId`        | Use this saved profile instead of the default one (turns on `useProfile`).                    |

These are settings for you, not the model, because they change cost or reach signed-in accounts.

A `COMPLETED` run has finished, but that does not always mean the goal was met. Ask for a `status` field in `outputSchema` so the model can tell:

```ts
import { tinyfishWebAgent } from "@tiny-fish/ai-sdk";
import { gateway, generateText, stepCountIs } from "ai";

const { text } = await generateText({
  model: gateway("openai/gpt-5-mini"),
  prompt:
    "On https://www.scrapethissite.com/pages/forms/, which Boston Bruins season had the most wins, and how many losses did it have?",
  tools: {
    tinyfishWebAgent: tinyfishWebAgent({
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
    }),
  },
  stopWhen: stepCountIs(3),
});
```

`outputSchema` accepts `type`, `properties`, `required`, `items`, `minItems`, `maxItems`, `minimum`, `maximum`, `enum`, `format`, `nullable`, `anyOf` and `propertyOrdering`. Other keywords, including `description`, are rejected.

Output:

```ts
{
  runId: string | null;
  status: "COMPLETED" | "FAILED" | "CANCELLED" | "PENDING" | "RUNNING";
  result: Record<string, unknown> | null;
  error: { message: string; category: string; code?: string } | null;
  steps: number | null;
}
```

A failed run comes back to the model with `error` set, so it can retry or explain; the tool does not throw. The tool sends each run once and never retries it itself (a retried run would repeat its actions, such as a form submit, and its cost); an HTTP or connection error is thrown to the AI SDK.

## Links

- [TinyFish Search docs](https://docs.tinyfish.ai/tinysearch)
- [TinyFish Fetch docs](https://docs.tinyfish.ai/tinyfetch)
- [TinyFish Web Agent docs](https://docs.tinyfish.ai/agent/api/agent)
- [TinyFish TypeScript SDK](https://www.npmjs.com/package/@tiny-fish/sdk)
- [AI SDK tools](https://ai-sdk.dev/docs/foundations/tools)

## License

MIT
