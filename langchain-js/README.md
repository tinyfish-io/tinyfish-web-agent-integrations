# @tiny-fish/langchain

[TinyFish](https://tinyfish.ai) web search and page reading tools for [LangChain.js](https://js.langchain.com) and LangGraph.js agents.

- `TinyFishSearch` (`tinyfish_search`) searches the web, news or research papers with TinySearch and returns ranked results as markdown, with title, exact URL and snippet.
- `TinyFishFetch` (`tinyfish_fetch`) reads up to 10 URLs with TinyFetch and returns each page's main content as markdown. Pages that need a browser are rendered in one, so JavaScript-heavy sites work. A URL that fails is listed with a reason instead of failing the call.

Both are `StructuredTool`s, so they work with `createAgent`, LangGraph's `createReactAgent`, `bindTools` and `ToolNode`. Works with `@langchain/core` 0.3.58 and later, zod 3 or 4, Node 20+.

## Install

```bash
npm install @tiny-fish/langchain @langchain/core langchain @langchain/openai zod
```

`langchain` and `@langchain/openai` are for the agent example below; `@langchain/openai` needs Node 22+.

Create an API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=langchain-js&utm_medium=integration) and set it:

```bash
export TINYFISH_API_KEY=your-key
```

## Use

```ts
import { ChatOpenAI } from "@langchain/openai";
import { TinyFishFetch, TinyFishSearch } from "@tiny-fish/langchain";
import { createAgent } from "langchain";

const agent = createAgent({
  model: new ChatOpenAI({ model: "gpt-5-mini" }),
  tools: [new TinyFishSearch({ maxResults: 5 }), new TinyFishFetch()],
});

const result = await agent.invoke({
  messages: [{ role: "user", content: "Compare the main open-source vector databases and cite sources." }],
});
console.log(result.messages.at(-1)?.content);
```

Any chat model with tool calling works in place of `ChatOpenAI`.

Pass a `signal` in the call config to stop waiting early: the tool call rejects at once, though a request already sent may still finish in the background.

## `TinyFishSearch`

The model passes `query` and, when useful, `domainType` (`web`, `news`, `research_paper`) and `recencyMinutes`. Recency is dropped for research papers. Everything below is set in code and the model can't change it.

| Option | Default | Notes |
|---|---|---|
| `apiKey` | `TINYFISH_API_KEY` | Read on first call, so tools can be built at module scope |
| `client` | | Reuse an existing `TinyFish` client |
| `maxResults` | `10` | 1 to 10 |
| `purpose` | | Why the agent searches; helps ranking |
| `location`, `language` | | Country code such as `US`, language code such as `en` |
| `includeDomains`, `excludeDomains` | | Lists of domains |
| `timeoutMs` | `120000` | Per request, retries included |

## `TinyFishFetch`

The model passes `urls` (1 to 10).

| Option | Default | Notes |
|---|---|---|
| `apiKey`, `client`, `timeoutMs` | | As above |
| `format` | `markdown` | Or `html` |
| `maxCharacters` | `20000` | Characters kept per page; longer pages are marked `(truncated)`. `0` keeps all |
| `perUrlTimeoutMs` | | A slow page fails alone with `timeout` |

Failed URLs come back as `Could not read <url>: <code>`, with codes such as `page_not_found`, `timeout`, `bot_blocked`, `login_required` and `empty_content`. Retrying `bot_blocked` or `login_required` unchanged won't help.

`formatSearchResults` and `formatFetchResults` are exported if you call the SDK yourself and want the same text. Both tools send `X-TF-Client-Name: langchain-js`.

## Development

```bash
npm ci
npm run verify
```

## Links

- [TinySearch reference](https://docs.tinyfish.ai/tinysearch)
- [TinyFetch reference](https://docs.tinyfish.ai/tinyfetch/api/fetch)
- [Docs index for agents](https://docs.tinyfish.ai/llms.txt)
