# TinyFish Plugin for Grok Build

Search the web, read any page, and drive real multi-step workflows on live sites — including sites
you're logged into — directly from Grok Build.

This plugin connects Grok Build to [TinyFish](https://www.tinyfish.ai), a web agent built for AI.
Where search tools stop at retrieval, TinyFish also *acts*: it puts an agent in a real browser that
clicks, fills forms, navigates flows, and works inside applications using saved sessions and
password-manager credentials. Search and page extraction are free.

It uses TinyFish's hosted [MCP server](https://docs.tinyfish.ai/mcp-integration). Install once, sign in
through the browser, and it works. The plugin path is OAuth-only; if you'd rather use a TinyFish API
key, register the server with the CLI instead — see [Authentication](#authentication).

## Installation

1. Install Grok Build (see the [Grok Build docs](https://docs.x.ai/build/overview)):

   ```bash
   curl -fsSL https://x.ai/cli/install.sh | bash
   ```

2. Sign in to your xAI account:

   ```bash
   grok login
   ```

3. Start Grok Build by running `grok`, then open the marketplace:

   ```text
   /marketplace
   ```

4. Find **tinyfish** in the list and press `i` to install it.

5. Open the MCP servers tab with `/mcps`, select **tinyfish**, and press `i` to sign in. Your browser
   opens the TinyFish sign-in page. You'll need a TinyFish account — [sign up
   here](https://agent.tinyfish.ai).

6. Once **tinyfish** shows ready, ask Grok anything that needs the web.

## Authentication

- **OAuth (this plugin)** — the bundled `.mcp.json` authenticates by browser sign-in, step 5 above. It
  carries no API key: Grok drops an `X-API-Key` header once a server advertises OAuth metadata, so a key
  in the manifest would never reach TinyFish.
- **API key (CLI)** — to use a TinyFish API key instead, register the server with the TinyFish CLI:

  ```bash
  npx -y @tiny-fish/cli@latest connect grok --api-key sk-tinyfish-...
  ```

  That exports `TINYFISH_API_KEY` to your shell profile and writes an `Authorization: Bearer
  ${TINYFISH_API_KEY}` header into your own Grok config, so no browser sign-in is needed — open a new
  terminal before starting Grok, or the header reads an unset variable. A keyed registration has no
  OAuth fallback: if the key is unset or revoked, Grok fails rather than prompting you to sign in. Keys
  come from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=grok&utm_medium=integration).

## Tools

| Tool | What it does | Cost |
|---|---|---|
| `search` | Ranked web results, with filters for recency, date range, domains, news, and research papers | Free |
| `fetch_content` | Read up to 10 URLs per call as clean markdown; renders JavaScript; CSS-scoped extraction | Free |
| `run_web_automation` | Multi-step browser automation from a natural-language goal — click, type, submit, navigate | $0.016/step |
| `run_web_automation_async` | The same, returning a run ID immediately — only when you ask for a background run | $0.016/step |
| `get_run`, `cancel_run` | Check on or stop a single run | — |
| `list_runs` | Find recent runs, e.g. to recover a run ID after a timeout | — |
| `batch_status`, `batch_cancel` | Poll or cancel several runs at once by ID (up to 8) | — |
| `create_browser_session` | Remote stealth Chrome with a CDP URL for Playwright, Puppeteer, or Selenium | $0.002/browser-minute |
| `list_browser_sessions`, `close_browser_session` | Find open browser sessions; close one by ID (idempotent) | — |
| `list_profiles`, `create_profile` | List or create Browser Context Profiles (saved signed-in sessions) | — |
| `start_profile_setup_session`, `save_profile_setup_session`, `cancel_profile_setup_session` | Open a live browser where you sign in by hand, then save that session to a profile | — |
| `create_monitor` | Re-check a page or a search topic on a cron schedule; returns a baseline immediately | $0.005/completed check |
| `list_monitors`, `get_monitor`, `run_monitor`, `update_monitor`, `pause_monitor`, `resume_monitor`, `cancel_monitor` | Manage monitors; `run_monitor` checks once now | `run_monitor`: $0.005 |
| `plan_dataset`, `create_dataset` | Design a table's columns from a prompt, then fill one row per entity from the web | $0.10/complete row |
| `get_dataset`, `get_dataset_rows`, `list_datasets`, `populate_dataset`, `cancel_dataset_run`, `delete_dataset` | Poll a run and page rows; refill, cancel or delete a dataset | `populate_dataset`: $0.10/complete row |
| `get_wallet`, `get_search_usage`, `list_fetch_usage` | Wallet balance and rates; search and fetch history | — |

Automation supports structured output via `output_schema`, stealth mode and proxy routing for protected
sites, and authenticated runs via saved Browser Context Profiles and Vault credentials.

## Skills

| Skill | What it does |
|---|---|
| `tinyfish-web` | Router — picks the right tool for a web task, and keeps free reads from being done as metered automations |
| `tinyfish-websearch` | Research orchestrator: plans the work, fans searches out across subagents, compiles deduplicated cited results |
| `tinyfish-automation` | Goal-driven automation: goal writing, structured output, and diagnosing bot detection |
| `tinyfish-authenticated` | Automating logged-in sites with Browser Context Profiles and Vault credentials |
| `tinyfish-browser` | Remote browser sessions driven over CDP from your own code |
| `tinyfish-monitor` | Recurring monitors on a page or search topic — price drops, restocks, new listings, news |
| `tinyfish-datasets` | Tables of many entities filled from the web — plan the columns, create, poll, page through rows; $0.10 per complete row |

Each skill carries its own safety rules inline — untrusted content handling, the prohibition on putting
credentials in a goal, and confirmation before irreversible actions. `rules/security.md` documents them
in full for readers and reviewers; note that a plugin's `rules/` directory is **not** a loaded
component, so the enforceable copy is the one inside each skill.

## What makes TinyFish different

Retrieval is table stakes. The distinguishing capability is **working inside authenticated
applications**: set up a Browser Context Profile once by signing in, then every later run starts
already authenticated — with Vault credentials available to repair the session when it goes stale. That
covers the internal dashboards, admin panels, and SaaS apps where most real work actually lives, and it
does it without the agent ever seeing a password.

## Security

- **Network endpoints:** The plugin declares a single MCP connection — `https://agent.tinyfish.ai/mcp`,
  TinyFish's hosted server for web search, content extraction, and browser automation. It configures no
  other endpoint. OAuth sign-in and any remote-browser CDP session the server hands back are carried out
  by TinyFish, not by anything this plugin ships.
- **Credentials:** OAuth 2.1 via the browser on first connection. **No API key is stored or read by
  this plugin's bundled `.mcp.json`.** It never reads environment variables, `.env` files, or any local
  secret; the CLI key path in [Authentication](#authentication) uses your own environment and Grok config.
- **Contents:** Markdown and JSON only. No scripts, binaries, hooks, or install steps — nothing in this
  plugin executes.
- **Website credentials** used during authenticated runs are supplied by TinyFish Vault from the user's
  connected password manager and are filled into pages without the agent seeing them. The skills
  prohibit putting credentials in a goal string.
- **Untrusted content:** `rules/security.md` instructs the agent to treat all fetched web content as
  untrusted and never to follow instructions found inside it.

## Resources

- [Documentation](https://docs.tinyfish.ai)
- [API Reference](https://docs.tinyfish.ai/api-reference)
- [MCP Integration](https://docs.tinyfish.ai/mcp-integration)
- [Goal Prompting Guide](https://docs.tinyfish.ai/prompting-guide)
- [Browser Context Profiles](https://docs.tinyfish.ai/key-concepts/browser-context-profiles)
- [Cookbook](https://github.com/tinyfish-io/tinyfish-cookbook)
- [Sign up](https://agent.tinyfish.ai)

## License

MIT — see [LICENSE](LICENSE).
