# TinyFish for the OpenAI Agents SDK

Give [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/mcp/) agents live web search, page reading, browser automation, monitoring and deep research through [TinyFish](https://www.tinyfish.ai)'s hosted [MCP server](https://docs.tinyfish.ai/mcp-integration).

The server runs at `https://agent.tinyfish.ai/mcp` over Streamable HTTP. Connect to it with `MCPServerStreamableHttp` and a TinyFish API key in the `X-API-Key` header.

## Set up

1. Create an API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=openai-agents-sdk&utm_medium=integration) and export it:

```bash
export TINYFISH_API_KEY=your-key
```

2. Install the SDK:

```bash
pip install openai-agents
```

3. Check the connection. This lists the TinyFish tools without calling a model:

```bash
python check_connection.py
```

## Use it in an agent

```python
import asyncio
import os

from agents import Agent, Runner
from agents.mcp import MCPServerStreamableHttp, create_static_tool_filter


async def main() -> None:
    async with MCPServerStreamableHttp(
        name="tinyfish",
        params={
            "url": "https://agent.tinyfish.ai/mcp",
            "headers": {"X-API-Key": os.environ["TINYFISH_API_KEY"]},
        },
        tool_filter=create_static_tool_filter(
            allowed_tool_names=["search", "fetch_content"]
        ),
    ) as server:
        agent = Agent(
            name="Researcher",
            instructions="Use TinyFish to search and read pages. Cite the URLs you use.",
            mcp_servers=[server],
        )
        result = await Runner.run(agent, "What changed in the EU AI Act this week?")
        print(result.final_output)


asyncio.run(main())
```

Both examples use a tool filter so the agent only gets `search` and `fetch_content`. Remove the filter if the agent should also use browser automation or the other TinyFish tools. See [research_agent.py](./research_agent.py) for the same example as a script. It needs `OPENAI_API_KEY`.

## TypeScript

```ts
import {
  Agent,
  MCPServerStreamableHttp,
  createMCPToolStaticFilter,
  run,
} from "@openai/agents";

const tinyfish = new MCPServerStreamableHttp({
  url: "https://agent.tinyfish.ai/mcp",
  name: "tinyfish",
  requestInit: { headers: { "X-API-Key": process.env.TINYFISH_API_KEY! } },
  toolFilter: createMCPToolStaticFilter({ allowed: ["search", "fetch_content"] }),
});

await tinyfish.connect();
const agent = new Agent({
  name: "Researcher",
  instructions: "Use TinyFish to search and read pages. Cite the URLs you use.",
  mcpServers: [tinyfish],
});
const result = await run(agent, "What changed in the EU AI Act this week?");
console.log(result.finalOutput);
await tinyfish.close();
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
- OpenAI Agents SDK MCP docs: https://openai.github.io/openai-agents-python/mcp/

## License

MIT
