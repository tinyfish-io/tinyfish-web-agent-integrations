# TinyFish for Codex

This package connects Codex to TinyFish's hosted MCP server for web search,
page fetching, and browser tasks. It uses the Agent Plugins manifest format
and OAuth sign-in. It bundles no executable hooks, local server, or skills.
Tool schemas and descriptions come from the hosted server.

If TinyFish is already available through the published plugin or an MCP
registration, use that connection. This package provides a repository-managed
install for local development and team marketplaces.

## Install

Use a Codex CLI that supports `codex plugin marketplace` and Agent Plugins.
The install flow below is tested with Codex CLI 0.155.1.

```bash
codex plugin marketplace add tinyfish-io/tinyfish-web-agent-integrations
codex plugin add tinyfish@tinyfish-codex
```

Start a new Codex session after installation. Complete TinyFish's browser
sign-in when prompted. No API key is stored in this package.

For a local checkout, replace the marketplace-add command with:

```bash
codex plugin marketplace add /absolute/path/to/tinyfish-web-agent-integrations
```

The repository marketplace resolves `./codex` from the repository root.
This does not publish the package to the public plugin directory.

## Try it

```text
Use TinyFish to search for the latest Playwright release notes. Read the
release page and summarize the changes with links to the sources.
```

Check that Codex calls TinyFish's `search` and `fetch_content` tools and
returns source links. If sign-in fails, see the [MCP setup guide](https://docs.tinyfish.ai/mcp-integration).
This package exposes the server's tools, including actions that change
websites or create ongoing resources. Review those actions before approving
them, and close browser sessions you create.

Queries, URLs, and browser-task inputs go to TinyFish. See its
[privacy policy](https://tinyfish.ai/privacy-policy) before sending private data.

## Development

From the repository root:

```bash
node --test codex/plugin.test.mjs
node --test codex/install.test.mjs
```

The first command checks the package contract and version attribution. The
second installs it with the real Codex CLI in a temporary, isolated Codex
home; it skips when `codex` is unavailable. Neither test signs in or calls
the TinyFish API. The install test removes its temporary files afterward.
