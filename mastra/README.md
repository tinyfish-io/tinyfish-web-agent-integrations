# @tiny-fish/mastra

TinyFish for [Mastra](https://mastra.ai) agents. TinyFish gives AI agents the web: TinySearch finds pages, TinyFetch reads them, and TinyAgent acts on them.

- **Tools:** `tinyfishSearch` (TinySearch: web, news and research papers), `tinyfishFetch` (TinyFetch: read up to 10 URLs as markdown, HTML or JSON) and `tinyfishAgent` (TinyAgent, a web agent: give it a goal and a URL and it works through the site in a real browser).
- **Browser:** `TinyFishBrowser`, a Mastra browser provider on TinyBrowser remote sessions (cloud Chromium with a residential proxy). Your agent drives it with Mastra's browser tools (`browser_goto`, `browser_snapshot`, `browser_click`, ...), the same tools as `@mastra/agent-browser`.

## Install

Needs Node.js 22.13 or later and `@mastra/core` 1.81 or later. `TinyFishBrowser` needs `@mastra/agent-browser` 0.8.

```bash
npm install @tiny-fish/mastra @mastra/core zod
# for TinyFishBrowser
npm install @mastra/agent-browser@0.8
```

Create an API key at https://agent.tinyfish.ai/api-keys and set it:

```bash
export TINYFISH_API_KEY=your_api_key
```

Every tool and the browser also take `apiKey` in their options.

## Tools

```ts
import { Agent } from "@mastra/core/agent";
import { createTinyFishTools } from "@tiny-fish/mastra";

const researcher = new Agent({
  id: "researcher",
  name: "researcher",
  instructions:
    "Use tinyfishSearch to find sources, tinyfishFetch to read them, and tinyfishAgent for tasks that need clicks or forms on a site. Cite URLs.",
  model: "openai/gpt-5.4",
  tools: createTinyFishTools(),
});

const result = await researcher.generate("What changed in the latest Mastra release? Read the release notes.");
```

Each tool is also available on its own: `createTinyFishSearchTool()`, `createTinyFishFetchTool({ maxContentLength })` and `createTinyFishAgentTool(options)`.

| Tool | Input the model fills in | Options you set |
| --- | --- | --- |
| `tinyfishSearch` | `query`, `domainType` (`web`, `news`, `research_paper`), `location`, `language`, `includeDomains`, `excludeDomains`, `recencyMinutes` or `afterDate`/`beforeDate` (not for `research_paper`), `page` (from 0), `fetchPageContent` | `apiKey`, `fetchPageContent` (`true` or a fetch configuration object such as `{ format: "html" }`, at most 256 characters once JSON-encoded; `false` keeps it off and hides the input from the model), `maxContentLength` (default 20000 characters of page text per result, `null` for all) |
| `tinyfishFetch` | `urls` (up to 10), `format` (`markdown`, `html`, `json`), `links` | `apiKey`, `maxContentLength` (default 20000 characters per page, `null` for all) |
| `tinyfishAgent` | `url`, `goal`, `outputSchema` | `apiKey`, `browserProfile` (`lite` or `stealth`), `proxyCountryCode`, `useProfile` / `profileId` (run with saved sign-ins), `maxSteps`, `timeoutMs` (default 900000 ms; the run is cancelled when it passes, or when the agent's abort signal fires), `pollIntervalMs` (default 3000) |

Settings that reach signed-in accounts are options you set, not inputs the model chooses. On search, the model can also set `fetchPageContent`; to take that away, set the option `fetchPageContent: false`.

### Page content in search results

By default `tinyfishSearch` returns snippets, and the agent calls `tinyfishFetch` for the pages it wants to read. With `fetchPageContent`, each result also carries the page under `fetch` (`text`, `title`, `final_url`, and `description`, `author`, `published_date` or `language` when the page has them), or `fetch_error` when that page could not be read. Left unset, it is off and the model can turn it on for one search. Set to `true` or an object, it is on and the model can turn it off for one search. Set to `false`, it is always off and the model is not offered the input. To turn it on by default:

```ts
import { createTinyFishSearchTool } from "@tiny-fish/mastra";

const tinyfishSearch = createTinyFishSearchTool({ fetchPageContent: true });
```

A search with page content takes longer than one without, so it gets a 120 s timeout instead of 30 s. TinySearch reads the page of every result it returns (up to 10). `maxContentLength` caps each page, not the whole response, so ten pages at the default cap can still be about 200,000 characters. `createTinyFishTools({ fetchPageContent: true })` does the same for the search tool in the set, and `maxContentLength` there caps page text in both search and fetch results.

## Browser

```ts
import { Agent } from "@mastra/core/agent";
import { TinyFishBrowser } from "@tiny-fish/mastra/browser";

const browser = new TinyFishBrowser({
  tinyfish: { timeoutSeconds: 600, proxyCountryCode: "US" },
});

const agent = new Agent({
  id: "web-agent",
  name: "web-agent",
  instructions: "Use browser_snapshot to see the page, then interact with elements by their refs (e.g. @e5).",
  model: "openai/gpt-5.4",
  browser,
});

await agent.generate("Open quotes.toscrape.com and return the first three quotes with their authors.");
await browser.close();
```

`TinyFishBrowser` accepts every `AgentBrowser` option plus:

| Option | What it does |
| --- | --- |
| `apiKey` | TinyFish API key (defaults to `TINYFISH_API_KEY`) |
| `tinyfish.timeoutSeconds` | Inactivity timeout for each session (5-86400, default 300), up to your plan's maximum |
| `tinyfish.proxyCountryCode` | Proxy exit country, such as `"DE"` (default: US) |
| `tinyfish.proxy` | `false` to connect without the TinyFish proxy |

With the default `thread` scope each Mastra thread gets its own TinyFish session; with `scope: "shared"` all threads share one. Sessions end when the thread's browser closes or disconnects, or when you call `browser.close()`.

Each session starts with fresh cookies and storage. For sites that need a saved sign-in, use `tinyfishAgent` with `useProfile: true`.

## Development

```bash
npm ci
npm run verify   # build, typecheck, test (no API key or network needed)
```

## License

MIT
