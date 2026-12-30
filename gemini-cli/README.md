# TinyFish for Gemini CLI

Connect [Gemini CLI](https://geminicli.com) to the official hosted [TinyFish](https://tinyfish.ai) MCP server (`https://agent.tinyfish.ai/mcp`) for live web search, clean Markdown page fetching, multi-step browser automation, remote Chrome sessions, and scheduled page monitoring.

## Install the extension

The TinyFish extension for Gemini CLI is published from [`tinyfish-io/tinyfish-mcp-server`](https://github.com/tinyfish-io/tinyfish-mcp-server), and the [Gemini CLI Extensions Gallery](https://geminicli.com/extensions/) lists TinyFish from [`KeithZhai/tinyfish-gemini-cli-extension`](https://github.com/KeithZhai/tinyfish-gemini-cli-extension). Both extensions are named `tinyfish` and sign in with OAuth, so this repository does not ship a second extension with the same name. Gemini CLI refuses to install an extension whose name is already installed.

Install it from the MCP server repository:

```bash
gemini extensions install https://github.com/tinyfish-io/tinyfish-mcp-server
```

Then start `gemini` and run `/mcp auth tinyfish` to sign in to your TinyFish account in the browser. You do not need to paste an API key.

## Switch from another TinyFish extension

Only one extension named `tinyfish` can be installed at a time. If you already installed TinyFish from the gallery or from another repository, remove it before installing the one above:

```bash
gemini extensions uninstall tinyfish
gemini extensions install https://github.com/tinyfish-io/tinyfish-mcp-server
```

## Use an API key instead of OAuth

If you prefer an API key, add TinyFish directly to `~/.gemini/settings.json`. Create a key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=gemini-cli&utm_medium=integration) and export it as `TINYFISH_API_KEY`:

```json
{
  "mcpServers": {
    "tinyfish": {
      "httpUrl": "https://agent.tinyfish.ai/mcp",
      "headers": {
        "X-API-Key": "${TINYFISH_API_KEY}"
      }
    }
  }
}
```

If an extension named `tinyfish` is also installed, the server defined in `settings.json` takes precedence.

## What the MCP server exposes

- **Search & Fetch**: `search` (live web search with domain, recency, location, and language filters) and `fetch_content` (clean Markdown extraction for up to 10 URLs per call)
- **Web automation**: `run_web_automation`, `run_web_automation_async`, `get_run`, `list_runs`, `cancel_run`
- **Browser sessions & profiles**: `create_browser_session`, `list_browser_sessions`, `close_browser_session`, `list_profiles`, `create_profile`
- **Monitors & Datasets**: `create_monitor`, `list_monitors`, `plan_dataset`, `create_dataset`, `populate_dataset`

## Links

- [TinyFish Website](https://tinyfish.ai)
- [TinyFish MCP Documentation](https://docs.tinyfish.ai/mcp-integration)
- [TinyFish MCP server repository](https://github.com/tinyfish-io/tinyfish-mcp-server)
- [Gemini CLI Extensions Gallery](https://geminicli.com/extensions/)
