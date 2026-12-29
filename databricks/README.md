# TinyFish on Databricks (Marketplace & Unity Gateway MCP)

Use [TinyFish](https://tinyfish.ai) web search, page fetching and browser automation inside Databricks agents and notebooks via the [Databricks Marketplace](https://marketplace.databricks.com/details/9c588280-b601-4b13-aa67-25e94e68b147/TinyFish_TinyFish-MCP-Server-for-Web-Search-and-Browser-Automation) listing or by registering TinyFish as an [External MCP Server](https://docs.databricks.com/en/generative-ai/mcp/external-mcp) in Unity Gateway.

## Before you start

- A Databricks workspace with Unity Catalog and Unity Gateway MCP enabled.
- A TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys).

## Option 1: Install from Databricks Marketplace

1. Open the official listing: [TinyFish MCP Server for Web Search and Browser Automation](https://marketplace.databricks.com/details/9c588280-b601-4b13-aa67-25e94e68b147/TinyFish_TinyFish-MCP-Server-for-Web-Search-and-Browser-Automation).
2. Click **Get instant access** and follow the workspace setup prompts to connect your TinyFish API key.

## Option 2: Register as an External MCP Server in Unity Gateway

1. In your Databricks workspace, open **Unity Gateway** and select **MCPs**.
2. Click **Add MCP server** and choose **External MCP server**.
3. Configure the connection:

| Field | Value |
|-------|-------|
| **Name** | `tinyfish` |
| **Server URL** | `https://agent.tinyfish.ai/mcp` |
| **Transport** | `Streamable HTTP` |
| **Authentication** | Custom HTTP header `X-API-Key: <your-tinyfish-api-key>` |

4. Save the server and grant Unity Catalog permissions (`USE CONNECTION`) to the users, groups, or service principals that should call TinyFish tools.

## Call TinyFish from a Databricks Python notebook or Mosaic AI agent

Once registered in Unity Gateway, discover and call TinyFish tools through Databricks' managed MCP proxy (`https://<workspace-host>/api/2.0/mcp/external/tinyfish`):

```python
# %pip install databricks-mcp databricks-sdk
from databricks.sdk import WorkspaceClient
from databricks_mcp import DatabricksMCPClient

w = WorkspaceClient()
mcp_url = f"{w.config.host}/api/2.0/mcp/external/tinyfish"
client = DatabricksMCPClient(server_url=mcp_url, workspace_client=w)

# List governed TinyFish tools
tools = client.list_tools()
print([t.name for t in tools])

# Run a live web search
result = client.call_tool("search", {"query": "Databricks Unity Gateway MCP"})
print(result)
```

## Links

- TinyFish on Databricks Marketplace: https://marketplace.databricks.com/details/9c588280-b601-4b13-aa67-25e94e68b147/TinyFish_TinyFish-MCP-Server-for-Web-Search-and-Browser-Automation
- Databricks External MCP servers: https://docs.databricks.com/en/generative-ai/mcp/external-mcp
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration
- TinyFish docs: https://docs.tinyfish.ai

## License

MIT
