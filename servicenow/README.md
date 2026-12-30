# TinyFish in ServiceNow AI Agent Studio

Add [TinyFish](https://www.tinyfish.ai)'s hosted [MCP server](https://docs.tinyfish.ai/mcp-integration) to the ServiceNow [Model Context Protocol Client](https://www.servicenow.com/docs/r/zurich/intelligent-experiences/mcp-client.html) so AI agents in AI Agent Studio can search the web, read pages and run browser tasks with TinyFish tools.

The ServiceNow MCP client connects to remote MCP servers over Streamable HTTP, and supports API key and OAuth 2.1 authentication. Both work with TinyFish.

## Before you start

- A ServiceNow instance on Zurich Patch 4 or later (or Yokohama Patch 11 or later) with the Now Assist AI Agents plugin and the Model Context Protocol Client store app installed.
- The `sn_mcp_client.admin` role to add MCP servers, and `sn_aia.admin` to add tools to agents.
- A TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=servicenow&utm_medium=integration).

## Add TinyFish with an API key

1. Navigate to **All** > **AI Agent Studio** > **Settings**.
2. Open **Manage MCP Servers** and select **New**.
3. In **Authentication Type**, select **API Key**.
4. Fill in the form:
   - **Name**: `TinyFish`
   - **MCP Server URL**: `https://agent.tinyfish.ai/mcp`
   - **API Key**: your TinyFish API key
5. Select **Add**. TinyFish appears in the list of MCP servers.

ServiceNow creates a connection alias for the key at runtime. If the server does not authenticate, check the connection and credential records, as described in ServiceNow's MCP client troubleshooting.

## Add TinyFish with OAuth 2.1

1. Follow the same path and select **OAuth 2.1** as the **Authentication Type**, then select **Next**.
2. If ServiceNow detects dynamic client registration, confirm the **Authorization Code** grant type. TinyFish supports dynamic client registration, and the registration fields fill in automatically.
3. Select **Add**, then select **Authenticate** and sign in with your TinyFish account.
4. Select **Save**.

## Add TinyFish tools to an AI agent

1. Navigate to **All** > **AI Agent Studio** > **Create and manage** > **AI agents**.
2. Open the AI agent and go to **Add tools and information**.
3. In the **Add tool** dropdown, select **MCP server tool**.
4. Select **TinyFish** as the MCP server, then select a tool such as `search` or `fetch_content`.
5. Set the name, description and execution mode, then select **Add**.

The MCP server must be authenticated before its tools can be added to an agent.

## Test

Open the agent in AI Agent Studio and run a test task that needs the live web, for example "Search the web for recent news about AI agents and list the sources."

## Links

- ServiceNow Model Context Protocol Client: https://www.servicenow.com/docs/r/zurich/intelligent-experiences/mcp-client.html
- Add an MCP server with an API key: https://www.servicenow.com/docs/r/zurich/intelligent-experiences/add-api-key-mcp-server.html
- Add an MCP server with OAuth 2.1: https://www.servicenow.com/docs/r/zurich/intelligent-experiences/add-an-oauth-2-1-mcp-server.html
- Add an MCP server tool to an AI agent: https://www.servicenow.com/docs/r/zurich/intelligent-experiences/add-mcp-server-tool.html
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration
- TinyFish MCP tools reference: https://docs.tinyfish.ai/mcp-integration/tools

## License

MIT
