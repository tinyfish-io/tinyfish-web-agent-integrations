# TinyFish for OpenClaw

`@tiny-fish/openclaw-plugin` is the first-party TinyFish plugin for [OpenClaw](https://github.com/openclaw/openclaw). It adds TinyFish as a provider behind OpenClaw's own `web_search` and `web_fetch` tools, so agents keep using the tools they already know, and a `tinyfish_agent` tool for tasks that need a real browser.

| Tool | What TinyFish adds |
| ---- | ------------------ |
| `web_search` | Live web, news and research-paper results, with date, domain, country and language filters |
| `web_fetch` | Clean Markdown from pages OpenClaw can't read on its own, such as ones that need JavaScript, read in a real browser |
| `tinyfish_agent` | A web agent that completes a goal on a live site: navigates, clicks, fills forms and returns structured data |

Search works without a key to start. Fetch and web agent runs use your TinyFish API key. See [docs.tinyfish.ai](https://docs.tinyfish.ai) for details.

## Install

```bash
openclaw plugins install @tiny-fish/openclaw-plugin
```

This installs from [ClawHub](https://clawhub.ai/plugins/tinyfish). OpenClaw asks you to review the providers, tools and MCP server the plugin declares. In a non-interactive shell, add `--accept-capabilities` after you have reviewed them.

There are three levels, and each works on its own:

| Setup | What you get |
| ----- | ------------ |
| Nothing | **TinyFish Search (No key)**: pick it in `openclaw configure` (Web search) or set `tools.web.search.provider: "tinyfish-free"`. No key, no account. Shared and rate limited. |
| An API key | Full search with higher limits, `web_fetch`, and `tinyfish_agent`. Create a key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=openclaw&utm_medium=integration) and set `TINYFISH_API_KEY` in the Gateway environment. With the key in place and no other search provider configured, OpenClaw picks TinyFish for `web_search` and `web_fetch` on its own. |
| Sign in | Saved website sign-ins, deep research and monitors, through TinyFish's hosted MCP server. Use **Settings → MCP → Sign in**, run `openclaw mcp login tinyfish`, or ask the agent to connect TinyFish in a direct chat. |

## Authentication

Keys are resolved in this order:

| Source | Where |
| ------ | ----- |
| Plugin config | `plugins.entries.tinyfish.config.webSearch.apiKey`, `.webFetch.apiKey` or `.webAgent.apiKey` (a SecretRef works too) |
| Another TinyFish key | Search, fetch and the web agent fall back to each other's key, so one key covers all three |
| Environment | `TINYFISH_API_KEY` in the Gateway environment |

## Configuration

```json5
{
  tools: {
    web: {
      search: { provider: "tinyfish" },
      fetch: { provider: "tinyfish" },
    },
  },
  plugins: {
    entries: {
      tinyfish: {
        enabled: true,
        config: {
          webSearch: { apiKey: "${TINYFISH_API_KEY}" },
          webFetch: {
            timeoutSeconds: 60,   // per page, including browser rendering; at most 110
            cacheTtlSeconds: 300, // oldest cached copy to accept; 0 prefers a live fetch
          },
          webAgent: {
            approval: "signed-in", // or "ask" for every run, "allow" for none
            maxWaitSeconds: 300,  // then the run id is handed back; at most 900
          },
        },
      },
    },
  },
}
```

## Search parameters

The agent calls `web_search` with OpenClaw's standard arguments, and TinyFish maps them:

| Argument | TinyFish |
| -------- | -------- |
| `query`, `count` (1 to 10) | Query and result count |
| `freshness`: `day`, `week`, `month`, `year` | Recency window |
| `date_after`, `date_before` (YYYY-MM-DD) | Date window; not combined with `freshness` |
| `domain_filter`, e.g. `["github.com", "-pinterest.com"]` | Only these domains; a leading `-` excludes one |
| `country`, `language` | Location and language |

Plugins and scripts that call the provider directly can also pass `type` (`web`, `news`, `research_paper`), `include_domains` and `exclude_domains`. For research papers, date windows become publication years, and authors, venue, year, citation count and the PDF link are added to each snippet.

## Fetch behaviour

OpenClaw reads a page itself first. It calls TinyFish when it can't: the site blocks it or returns an error, and, in OpenClaw releases after 2026.12.8, when the page only shows its content with JavaScript. TinyFish reads the page in a real browser and returns Markdown (or plain text in `text` mode), wrapped as untrusted external content like OpenClaw's other providers. Private and local addresses are refused before any request leaves the Gateway. When a page still can't be read, the error says why in plain words (bot challenge, sign-in required, not found, timeout), so the agent can try another route such as the browser tool.

A few things happen before a fetch is reported as failed:

- A proxy error, timeout or unreachable site is tried once more.
- If `cacheTtlSeconds` asked for a live copy and the site blocked it, TinyFish's cached copy is used instead.
- Apple developer pages (`developer.apple.com/documentation` and the Human Interface Guidelines) are JavaScript shells, so the plugin reads Apple's own page data file and renders it to Markdown.
- A short result that is only a "turn on JavaScript" notice counts as a failure.

Sandboxed agents only use providers bundled with OpenClaw, so they keep the default search and fetch.

## Web agent

`tinyfish_agent` takes a `url` and a plain-language `goal`, runs a TinyFish web agent in a remote browser, and returns the result as JSON. Optional arguments: `browser_profile` (`lite` or `stealth` for sites with bot protection), `proxy_country_code`, and `use_profile` or `profile_id` to run signed in with a browser profile saved at [agent.tinyfish.ai](https://agent.tinyfish.ai).

The plugin ships a `tinyfish-web-agent` skill that tells the agent when to use `tinyfish_agent` and when to use OpenClaw's own `browser` (localhost, tabs you have open, forms you want to submit yourself). To turn it off, set `skills.entries.tinyfish-web-agent.enabled: false`.

- **Approval.** Runs that use a saved browser profile act as you on that site, so OpenClaw asks before each one, showing the site and the goal. Other runs start without asking, like `web_fetch` and the browser tool. Set `webAgent.approval` to `"ask"` to approve every run or `"allow"` to never ask. Scheduled and other unattended runs have nobody to approve them, so signed-in runs there need `"allow"`.
- **Long runs.** The tool waits up to `maxWaitSeconds`. A run that is still going is not cancelled; the tool returns its `runId`, and `tinyfish_agent_status` reads the result later or cancels it.
- **Stopping.** Cancelling the tool call in OpenClaw cancels the run on TinyFish.
- **Results** are wrapped as untrusted external content, like search and fetch results.
- **Tool profiles.** The agent tools are part of the `coding`, `messaging` and `full` profiles. With a stricter allowlist, add `tools.alsoAllow: ["tinyfish"]`; sandboxed sessions need it under `tools.sandbox.tools.alsoAllow`.

## Signed-in tools

Signing in adds a small set of TinyFish MCP tools that the API-key tools do not cover:

- **Browser profiles** (`list_profiles`, `start_profile_setup_session`, `save_profile_setup_session`): save a website sign-in once, then pass its `profile_id` to `tinyfish_agent`.
- **Deep research** (`run_deep_research_async`, `get_deep_research`): a cited report from many sources.
- **Monitors** (`create_monitor`, `list_monitors`, and friends): watch a page or topic on a schedule.
- `get_wallet`: remaining credits.

The server is declared by the plugin, so there is nothing to add to `mcp.servers`. To turn it off, set `mcp.servers.tinyfish.enabled: false`.

## Development

```bash
npm install
npm run typecheck
npm test
npm pack   # builds dist/ through prepack
openclaw plugins install npm-pack:./tiny-fish-openclaw-plugin-<version>.tgz --force --accept-capabilities
openclaw infer web search --provider tinyfish --query "openclaw"
openclaw infer web fetch --provider tinyfish --url https://docs.tinyfish.ai
openclaw plugins inspect tinyfish --runtime   # lists tinyfish_agent and the approval hook
```

Tests mock the network and need no key. The two `infer` commands make real calls and need `TINYFISH_API_KEY`.

## License

MIT
