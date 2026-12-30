"""Check that the OpenAI Agents SDK can connect to the TinyFish MCP server.

Requires: pip install openai-agents
Reads TINYFISH_API_KEY from the environment. Does not call a model.
"""

import asyncio
import os

from agents.mcp import MCPServerStreamableHttp


async def main() -> None:
    async with MCPServerStreamableHttp(
        name="tinyfish",
        params={
            "url": "https://agent.tinyfish.ai/mcp",
            "headers": {
                "X-API-Key": os.environ["TINYFISH_API_KEY"],
                "X-TF-Client-Name": "openai-agents-sdk",
            },
            "timeout": 30,
        },
        client_session_timeout_seconds=30,
    ) as server:
        tools = await server.list_tools()
        print("tools:", len(tools))
        print(", ".join(tool.name for tool in tools))


if __name__ == "__main__":
    asyncio.run(main())
