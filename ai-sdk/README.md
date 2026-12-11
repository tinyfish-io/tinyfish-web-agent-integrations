# @tiny-fish/ai-sdk

Web search and page fetch tools for the [Vercel AI SDK](https://ai-sdk.dev), powered by [TinyFish](https://tinyfish.ai).

- **`tinyfishSearch`** searches the live web and returns ranked results with titles, URLs, snippets and dates. It can filter by time range, country, domain, and result type (web, news or research papers).
- **`tinyfishFetch`** reads up to 10 pages at once. Each page is rendered in a real browser, so JavaScript-heavy sites work, and comes back as clean Markdown.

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

The model chooses `query` and, when useful, `timeRange` (`day`, `week`, `month`, `year`), `domainType` (`web`, `news`, `research_paper`), `location` (two-letter country code), `includeDomains`, `excludeDomains` and `page`. TinyFish Search takes no date or recency filter for research papers, so `timeRange` is ignored when the result type is `research_paper`.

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

For example, a research assistant that only reads papers:

```ts
tinyfishSearch({ domainType: "research_paper", excludeDomains: ["pinterest.com"] });
```

Output:

```ts
{
  query: string;
  results: { title: string; url: string; snippet: string; siteName: string; date?: string }[];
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

## Links

- [TinyFish Search docs](https://docs.tinyfish.ai/tinysearch)
- [TinyFish Fetch docs](https://docs.tinyfish.ai/tinyfetch)
- [TinyFish TypeScript SDK](https://www.npmjs.com/package/@tiny-fish/sdk)
- [AI SDK tools](https://ai-sdk.dev/docs/foundations/tools)

## License

MIT
