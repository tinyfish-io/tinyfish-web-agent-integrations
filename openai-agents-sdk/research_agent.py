"""Ask an OpenAI Agents SDK agent a question that needs the live web.

Requires: pip install openai-agents
Environment: TINYFISH_API_KEY and OPENAI_API_KEY.
"""

import asyncio
import os

from agents import Agent, Runner
from agents.mcp import MCPServerStreamableHttp, create_static_tool_filter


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
        # Expose only search and fetch. Other TinyFish tools can start browser
        # automation or change monitors, datasets and browser profiles.
        tool_filter=create_static_tool_filter(
            allowed_tool_names=["search", "fetch_content"]
        ),
    ) as server:
        agent = Agent(
            name="Researcher",
            instructions="Use TinyFish to search and read pages. Cite the URLs you use.",
            mcp_servers=[server],
        )
        result = await Runner.run(
            agent,
            "Search for this week's news about open-source AI agents and cite the URLs.",
        )
        print(result.final_output)


if __name__ == "__main__":
    asyncio.run(main())
