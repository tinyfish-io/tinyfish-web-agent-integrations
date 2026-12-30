# TinyFish

Complete website workflows in a remote browser and build web-researched tables with TinyFish Sets. Also search and read pages, control a remote browser, and monitor websites.

## Install

In Claude Code, install from TinyFish's marketplace:

```text
/plugin install tinyfish --marketplace tinyfish-io/tinyfish-web-agent-integrations
```

For Claude chat or Desktop, open the [TinyFish listing](https://claude.com/marketplace/plugins/tinyfish-connector)
and connect your account. Connecting the hosted service gives access to its tools; it does not by
itself verify that the bundled skills below are installed. In an installed plugin, look for
`tinyfish-automation` and `tinyfish-datasets` in its Skills tab.

## Try a workflow

- "On https://scrapeme.live/shop/, open the second product page and return the product names and prices."
- "Build a comparison table of 20 project-management products with website, free-plan availability, and annual-billing price per user."
- "Enrich this list of suppliers with their websites, headquarters, and minimum order quantities."

Claude can select the relevant skill without you naming TinyFish, Sets, or a tool. The first prompt
uses automation; the other two use Sets to research entities with shared fields.

## Skills

The seven `tinyfish-*` skills are built on TinyFish's hosted MCP server (bundled via `.mcp.json`). No separate CLI is needed — first use triggers an OAuth sign-in to your TinyFish account, or set an API key (see Authentication). Search and fetch are free; automation, browser sessions, and monitor checks are billed to your TinyFish wallet, and new users get $8 in sign-up credits. They work in any environment, including sandboxed surfaces without terminal access, except `tinyfish-browser`, which needs code execution to drive the browser.

- **`/tinyfish:tinyfish-web`** — picks the right TinyFish tool when a web task could go several ways
- **`/tinyfish:tinyfish-websearch`** — free web search with recency/date, domain, and news/research-paper filters, free page fetching as clean markdown from up to 10 URLs at once, and deep research runs when you ask for them
- **`/tinyfish:tinyfish-automation`** — delegate a complete website workflow with a starting URL and goal: click, fill forms, change filters, scroll, and paginate in a remote browser
- **`/tinyfish:tinyfish-authenticated`** — automation on sites you're signed into, with saved Browser Context Profiles and Vault credentials
- **`/tinyfish:tinyfish-browser`** — a remote stealth Chrome session over CDP for Playwright, Puppeteer, or Selenium
- **`/tinyfish:tinyfish-monitor`** — recurring checks on a page or a search topic: $0.005 per completed check, failed checks are free
- **`/tinyfish:tinyfish-datasets`** — Sets: web-researched comparison tables, prospect lists, directories, and enriching supplied lists, planned first with up to 30 columns

These skills are generated from the shared source in [`skills/`](../skills); edit there and run `make skills`, not here.

- **`/tinyfish:job-postings`** — search job boards and evaluate current listings

- **`/tinyfish:google-forms`** — create, edit, test, and read Google Forms with a saved Google profile

- **`/tinyfish:find-leads`** — find and qualify prospect lists with Sets

The remaining two are setup tools rather than web tools, and both use your terminal:

- **`/tinyfish:doctor`** — diagnose and repair your TinyFish setup. Runs the TinyFish CLI (`npx @tiny-fish/cli doctor`) for the config checks, then calls a TinyFish tool to prove this agent can actually reach the service. Without a terminal it still runs that second half.
- **`/tinyfish:feedback`** — file a bug report or a doctor diagnostic as a GitHub issue on the public `tinyfish-io/tinyfish-cookbook` repo, via `gh`. Nothing is sent until you approve the exact text.

## Authentication

Two ways in, no configuration to choose between:

- **API key** — grab a key at https://agent.tinyfish.ai/api-keys?utm_source=claude&utm_medium=integration and `export TINYFISH_API_KEY="sk-tinyfish-…"`; the plugin sends it as `X-API-Key`. No browser sign-in.
- **OAuth** — with no key set, or a key the server rejects, the connection falls back to the OAuth sign-in prompt.

## Desktop setup note

In Claude Desktop, installing this plugin enables its skills but the bundled `tinyfish` MCP connector still needs one manual step: open the plugin's **Connectors** tab and click **Install** on `tinyfish` before the skills can actually call it.

## Privacy

TinyFish's privacy policy: https://www.tinyfish.ai/privacy-policy

## Local file access

`search`, `fetch`, `agent`, and `monitor` read no local files — every operation goes through the TinyFish MCP server.

The two setup skills do touch your machine:

- **`/tinyfish:doctor`** runs the TinyFish CLI, which reads your agent config directories (`~/.claude`, `~/.codex`, `~/.cursor`, `~/.grok`, `~/.hermes`, `~/.openclaw`, `~/.config/opencode`) and the CLI credential store (`~/.tinyfish/config.json`) to find where TinyFish is registered. Diagnosis reads those files and makes authenticated calls to TinyFish to test what it found; the repair step rewrites the registrations, and only commands the CLI itself proposes. `doctor` reports its own run to TinyFish — set `TINYFISH_NO_TELEMETRY` to suppress that and the `tinyfish connect` a repair re-runs.
- **`/tinyfish:feedback`** shells out to `gh issue create` against a public repo, after showing you the exact issue text and waiting for your approval.
