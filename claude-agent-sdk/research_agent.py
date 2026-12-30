"""Ask a Claude Agent SDK agent a question that needs the live web.

Requires: pip install claude-agent-sdk
Environment: TINYFISH_API_KEY, plus Anthropic credentials for the Claude Agent SDK.
"""

import asyncio
import os

from claude_agent_sdk import ClaudeAgentOptions, ResultMessage, query


async def main() -> None:
    options = ClaudeAgentOptions(
        mcp_servers={
            "tinyfish": {
                "type": "http",
                "url": "https://agent.tinyfish.ai/mcp",
                "headers": {
                    "X-API-Key": os.environ["TINYFISH_API_KEY"],
                    "X-TF-Client-Name": "claude-agent-sdk",
                },
            }
        },
        allowed_tools=["mcp__tinyfish__search", "mcp__tinyfish__fetch_content"],
        max_turns=6,
    )
    prompt = "Search for this week's news about open-source AI agents and cite the URLs."
    async for message in query(prompt=prompt, options=options):
        if isinstance(message, ResultMessage):
            print(message.result)


if __name__ == "__main__":
    asyncio.run(main())
