# TinyFish for the Claude Agent SDK

Give [Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/mcp) agents live web search, page reading, browser automation, monitoring and deep research through [TinyFish](https://www.tinyfish.ai)'s hosted [MCP server](https://docs.tinyfish.ai/mcp-integration).

The server runs at `https://agent.tinyfish.ai/mcp` over Streamable HTTP. This guide connects to it with a TinyFish API key in the `X-API-Key` header, because the Claude Agent SDK does not run an interactive OAuth sign-in.

## Set up

1. Create an API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=claude-agent-sdk&utm_medium=integration) and export it:

```bash
export TINYFISH_API_KEY=your-key
```

2. Install the SDK:

```bash
pip install claude-agent-sdk
```

3. Check the connection. This lists the TinyFish tools without calling a model:

```bash
python check_connection.py
```

## Use it in an agent

Register TinyFish under `mcp_servers` and allow its tools with the `mcp__tinyfish__*` pattern. Tool names follow `mcp__<server>__<tool>`, for example `mcp__tinyfish__search`.

```python
import os

from claude_agent_sdk import ClaudeAgentOptions, query

options = ClaudeAgentOptions(
    mcp_servers={
        "tinyfish": {
            "type": "http",
            "url": "https://agent.tinyfish.ai/mcp",
            "headers": {"X-API-Key": os.environ["TINYFISH_API_KEY"]},
        }
    },
    allowed_tools=["mcp__tinyfish__search", "mcp__tinyfish__fetch_content"],
)
```

See [research_agent.py](./research_agent.py) for a full run. It needs Anthropic credentials for the Claude Agent SDK.

## TypeScript

```ts
import { query } from "@anthropic-ai/claude-agent-sdk";

for await (const message of query({
  prompt: "Search for this week's news about open-source AI agents and cite the URLs.",
  options: {
    mcpServers: {
      tinyfish: {
        type: "http",
        url: "https://agent.tinyfish.ai/mcp",
        headers: { "X-API-Key": process.env.TINYFISH_API_KEY! },
      },
    },
    allowedTools: ["mcp__tinyfish__search", "mcp__tinyfish__fetch_content"],
  },
})) {
  if (message.type === "result" && message.subtype === "success") {
    console.log(message.result);
  }
}
```

## What the tools do

- **Search:** Find live web results with titles, snippets, and source URLs.
- **Fetch:** Read page content as clean text, including pages rendered with JavaScript.
- **Web Agent:** Give TinyFish a URL and a goal. It navigates pages, clicks buttons, fills forms, and returns results.
- **Browser:** Create a remote browser session for direct control through a CDP client.
- **Monitoring, deep research and datasets:** Check pages or topics on a schedule, run deeper research, and build structured datasets from the web.

See the [MCP tools reference](https://docs.tinyfish.ai/mcp-integration/tools) for every tool.

## Links

- Website: https://www.tinyfish.ai
- Docs: https://docs.tinyfish.ai
- MCP setup: https://docs.tinyfish.ai/mcp-integration
- Claude Agent SDK MCP docs: https://platform.claude.com/docs/en/agent-sdk/mcp

## License

MIT
