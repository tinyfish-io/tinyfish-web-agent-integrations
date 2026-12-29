# Changelog

## 3.0.3 (unreleased)

### Changed
- Discovery descriptions prioritize website workflows and Sets, including comparison tables, prospect lists, and enriching supplied lists.
- Route requested interactions directly to automation and multi-entity research to planning, without mandatory search/fetch passes.
- Sets allow up to 30 columns, subject to the tool schema and server-returned limits.
- Search guidance distinguishes prose research from Sets and requested website interactions.

## 3.0.2 (unreleased)

### Fixed
- Authenticated setup follows `setup_url` and the setup page's save, while retaining the older viewer flow. Vault repair requires the user's requested credential access.
- Automation keeps one run ID and uses `wait_for_run` where available after a pending result or timeout.
- Search passes honor server retry timing and coordinate rate-limit recovery instead of retrying in parallel.
- Cost estimates use effective account rates; Monitor estimates include the underlying Search/Fetch call.

## 3.0.1 (2026-12-03)

### Changed
- `tinyfish-datasets` plans first: call `plan_dataset` with the request, then `create_dataset` with the returned spec. `create_dataset` on MCP no longer takes a prompt. The spec note carries the 10-column cap, and the default is 40 rows.
- The skills name the deep research start tool `run_deep_research_async`, matching the MCP server.

## 3.0.0 (2026-11-04)

### Added
- `/tinyfish:tinyfish-datasets`: build a table of many entities from the web with the dataset tools, including when to plan the columns first, sending `prompt` or `spec` but never both, and waiting on `get_dataset` instead of cancelling. `tinyfish-web` routes to it.

### Changed
- **Breaking:** `/tinyfish:tinyfish-research` is now `/tinyfish:tinyfish-websearch`, so the name no longer reads as the billed Research product. Deep research steps moved to `references/deep-research.md`; the explicit-ask rule stays in the skill.
- `tinyfish-web` describes choosing between reading and acting, so plain lookups load `tinyfish-websearch` directly.

## 2.1.2 (2026-10-30)

### Added
- The Claude plugin sends an `X-TF-Connect-Attempt-Id` header from `TINYFISH_PLUGIN_CONNECT_ATTEMPT_ID`, empty when unset.

## 2.1.1 (2026-10-29)

### Fixed
- Installing from claude.ai failed on the `${user_config.*}` placeholders in the MCP URL. The URL is now fixed (`?source=claude_plugin`) and the `connect_*` options are removed.

## 2.1.0 (2026-10-29)

### Added
- Options `connect_source`, `connect_client` and `connect_attempt_id`, sent as query parameters on the MCP URL (defaults `claude_plugin`, `claude-code`, `none`).

## 2.0.0 (2026-10-27)

### Changed
- **Breaking:** the web skills are renamed and now generated from the shared `skills/` source used by every TinyFish surface, which brings in the deep-research routing, CLI, fetch, CDP and monitor fixes made since 1.4.0. Slash commands change:

  | 1.4.0 | 2.0.0 |
  |---|---|
  | `/tinyfish:search`, `/tinyfish:fetch` | `/tinyfish:tinyfish-research` |
  | `/tinyfish:agent` | `/tinyfish:tinyfish-automation`, `/tinyfish:tinyfish-authenticated`, `/tinyfish:tinyfish-browser` |
  | `/tinyfish:monitor` | `/tinyfish:tinyfish-monitor` |
  | — | `/tinyfish:tinyfish-web` (new: picks the right tool) |

- Plugin description leads with browser automation, web scraping, web search and fetch, and adds login, form, website testing, listings, prices, reviews, and monitoring, the words people search with. `keywords` and the marketplace `tags` gain the same terms.
- Skill: `tinyfish-automation` description covers website and checkout QA testing, and says "check" rather than "download" for invoices, receipts, and billing statements, since there is no download feature.

`doctor` and `feedback` are unchanged.

## 1.4.0 (2026-09-29)

### Added
- Skill: `/tinyfish:monitor` — create, run, pause, resume, and cancel recurring monitors on a URL or a search topic.
- Skill: `/tinyfish:agent` documents the Browser Context Profile sign-in flow, `proxy_config`, `webhook_url`, and `close_browser_session`.
- Skill: `/tinyfish:search` documents `include_domains`, `exclude_domains`, `pub_year_min`, and `pub_year_max`; `/tinyfish:fetch` documents `page_metadata` and `ttl`.

### Changed
- Skill descriptions for `agent`, `fetch`, and `search`, and the plugin description, now use the phrasing people search with.
- Billing copy: automation and monitor checks draw on the TinyFish wallet, and new users get $8 in sign-up credits; the 600-credit allowance is gone.

### Removed
- Skill: `/tinyfish:agent` no longer mentions `batch_create`, `get_steps`, or `agent_config`, none of which the MCP server exposes; passing `agent_config` was rejected.
- Skill: `/tinyfish:fetch` examples now pass `links`, `image_links`, and `page_metadata`, which the server's schema requires.

## 1.3.1 (2026-08-26)

### Fixed
- Skill: `/tinyfish:doctor` reads reach off `proves_harness_reach` rather than off `auth_mode`. A harness whose own client reports a live connection is wire evidence — Claude Code on OAuth included — and the skill was telling the agent to report it as unverified presence.
- Skill: `/tinyfish:doctor` says to prefix `repairs[].command`; the CLI emits bare `tinyfish …`, which is not on PATH on the npx-only installs the skill is written for.
- Skill: `/tinyfish:doctor` scopes the Cursor `unattended_safe` caveat to `2` and `3`; the CLI still gates `connect cursor` on its own authenticated call.
- Skill: `/tinyfish:feedback` writes the title to a file like the body. A `title=…` assignment evaluates backticks and `$(…)` exactly as the command line does, so quoting the expansion alone moved the injection upstream rather than closing it.
- README: `doctor` reports every run to TinyFish, not only when a repair runs, and diagnosis makes authenticated calls rather than only reading config.

## 1.3.0 (2026-08-17)

### Added
- Skill: `/tinyfish:doctor` — runs the CLI's `doctor` for the config checks, then proves this harness can actually reach TinyFish, which the CLI cannot do (it has no way to borrow the harness's OAuth token). Degrades to the reach check alone on surfaces with no shell.
- Skill: `/tinyfish:feedback` — files a structured GitHub issue, with a preview the user has to approve before anything is sent.

The `doctor` skill reads doctor's `schema_version` `3` (CLI 0.22+): two verdicts (`ok_harnesses`, `ok_cli`), `scope` on each check, and an exit code driven by the harness scope alone.

Both skills were previously published only through the `tinyfish-cookbook` marketplace copy of this plugin. This version supersedes that copy's 1.2.3 — the plugin cache is keyed by version, so anything lower would keep serving the stale copy.

## 1.2.0 (2026-08-14)

### Added
- API-key auth alongside OAuth: the bundled MCP server sends `TINYFISH_API_KEY` as `X-API-Key` when it is set in the environment. An unset, empty, or rejected key falls back to the OAuth sign-in, so nothing changes for users who never set one.

## 1.1.0 (2026-07-21)

### Added
- Bundled remote MCP server (`https://agent.tinyfish.ai/mcp`) via `.mcp.json`, loaded automatically by the plugin system — works in sandboxed surfaces (Claude.ai, Desktop, Cowork) where the CLI can't be installed. In Claude Desktop this still requires one manual "Install" click on the plugin's Connectors tab.
- Skill: `/tinyfish:search` — free, token-efficient web search with recency/date filtering and news/research-paper scoping
- Skill: `/tinyfish:fetch` — free, clean content extraction from up to 10 URLs in parallel
- Skill: `/tinyfish:agent` — browser automation (600 free automation credits for new users, then plan credits), batch runs, and raw CDP browser sessions
- Plugin-level `README.md` with a privacy-policy link and a note on local file access by skills

### Removed
- Skill: `/tinyfish:tunneling` — expose local ports via tinyfi.sh SSH tunnels
- Skill: `/tinyfish:use-tinyfish` — the CLI-based toolkit, replaced entirely by `search`/`fetch`/`agent` so this plugin is MCP-only and works without a local CLI install

## 1.0.0 (2026-04-15)

### Added
- Initial release of the TinyFish CLI plugin for Claude Code
- Skill: `/tinyfish:use-tinyfish` — complete CLI toolkit with 4-tool escalation ladder
  - `tinyfish search query` — web search with ranked results
  - `tinyfish fetch content get` — clean markdown extraction from URLs
  - `tinyfish agent run` — browser automation via natural language goals
  - `tinyfish browser session create` — headless browser with CDP control
- Skill: `/tinyfish:tunneling` — expose local ports via tinyfi.sh SSH tunnels
- Pre-flight checks for CLI installation and authentication
- Marketplace manifest for plugin discovery via `tinyfish-io/tinyfish-cookbook`
