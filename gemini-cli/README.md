# TinyFish for Gemini CLI

Connect [Gemini CLI](https://geminicli.com) to the official hosted [TinyFish](https://tinyfish.ai) MCP server (`https://agent.tinyfish.ai/mcp`) for live web search, clean Markdown page fetching, multi-step browser automation, remote Chrome sessions, and scheduled page monitoring.

## Install

Install the TinyFish extension directly from this repository:

```bash
gemini extensions install https://github.com/tinyfish-io/tinyfish-web-agent-integrations
```

During installation, Gemini CLI will prompt you for your `TINYFISH_API_KEY`. You can create a key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys).

To update your API key later:

```bash
gemini extensions config "TinyFish API Key"
```

## What's included

The root `gemini-extension.json` manifest connects Gemini CLI to the hosted Streamable HTTP MCP server at `https://agent.tinyfish.ai/mcp`, exposing TinyFish's MCP tools including:

- **Search & Fetch**: `search` (live web search with domain, recency, location, and language filters) and `fetch_content` (clean Markdown extraction for up to 10 URLs per call)
- **Web automation**: `run_web_automation`, `run_web_automation_async`, `get_run`, `list_runs`, `cancel_run`
- **Browser sessions & profiles**: `create_browser_session`, `list_browser_sessions`, `close_browser_session`, `list_profiles`, `create_profile`
- **Monitors & Datasets**: `create_monitor`, `list_monitors`, `plan_dataset`, `create_dataset`, `populate_dataset`

## Manual MCP configuration

If you prefer adding TinyFish directly to `~/.gemini/settings.json` instead of installing the extension:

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

## Links

- [TinyFish Website](https://tinyfish.ai)
- [TinyFish MCP Documentation](https://docs.tinyfish.ai/mcp-integration)
- [Gemini CLI Extensions Gallery](https://geminicli.com/extensions/)
