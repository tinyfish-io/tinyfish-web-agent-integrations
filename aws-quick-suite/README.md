# TinyFish in Amazon Quick

Connect [TinyFish](https://www.tinyfish.ai)'s hosted [MCP server](https://docs.tinyfish.ai/mcp-integration) to [Amazon Quick](https://docs.aws.amazon.com/quicksuite/latest/userguide/mcp-integration.html) (formerly Amazon Quick Suite) as an MCP integration, so the Quick assistant can search the web, read pages and run browser tasks.

Amazon Quick connects to remote MCP servers only, and prefers HTTP streaming, which matches TinyFish's hosted server at `https://agent.tinyfish.ai/mcp`.

## Before you start

- Permission to create connectors in Amazon Quick.
- A TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=aws-quick-suite&utm_medium=integration).

## Create the MCP integration

1. In the Amazon Quick console, choose **Customize**, then the **Connectors** tab.
2. Choose **Create**, then **Cloud connector**, then **Model Context Protocol (MCP)**.
3. On the **Create Integration** page, enter a **Name** such as `TinyFish` and set **MCP server endpoint** to `https://agent.tinyfish.ai/mcp`.
4. For **Connection type**, choose **Public network**, then choose **Next**.
5. When asked for the authentication method, choose **Custom header authentication**.
6. Set the header name to `X-API-Key` and the header value to your TinyFish API key, then choose **Create and continue**.
7. Review the actions Amazon Quick discovered, turn on the ones you want, and publish the integration.

Amazon Quick registers each tool the MCP server exposes as an action.

## Try it

Ask the Quick assistant something that needs the live web, for example:

- "Use TinyFish to search for this week's news about open-source AI agents and cite the URLs."
- "Use TinyFish to read https://docs.tinyfish.ai/mcp-integration and list the ways to connect."

## Links

- MCP integration in Amazon Quick: https://docs.aws.amazon.com/quicksuite/latest/userguide/mcp-integration.html
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration
- TinyFish MCP tools reference: https://docs.tinyfish.ai/mcp-integration/tools

## License

MIT
