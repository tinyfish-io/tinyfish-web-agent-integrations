"""Check that the Claude Agent SDK can connect to the TinyFish MCP server.

Requires: pip install claude-agent-sdk
Reads TINYFISH_API_KEY from the environment. Does not call a model.
"""

import asyncio
import os

from claude_agent_sdk import ClaudeAgentOptions, ClaudeSDKClient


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
        allowed_tools=["mcp__tinyfish__*"],
    )
    async with ClaudeSDKClient(options=options) as client:
        for _ in range(15):
            status = await client.get_mcp_status()
            servers = status.get("mcpServers", [])
            if servers and all(s.get("status") != "pending" for s in servers):
                break
            await asyncio.sleep(2)
        for server in servers:
            tools = server.get("tools") or []
            print(server.get("name"), server.get("status"), "tools:", len(tools))


if __name__ == "__main__":
    asyncio.run(main())
