# TinyFish on Databricks (Marketplace & Unity Gateway MCP)

Use [TinyFish](https://tinyfish.ai) web search, page fetching and browser automation inside Databricks agents and notebooks via the [Databricks Marketplace](https://marketplace.databricks.com/details/9c588280-b601-4b13-aa67-25e94e68b147/TinyFish_TinyFish-MCP-Server-for-Web-Search-and-Browser-Automation) listing or by registering TinyFish as an [External MCP Server](https://docs.databricks.com/en/generative-ai/mcp/external-mcp) in Unity Gateway.

## Before you start

- A Databricks workspace with Unity Catalog and Unity Gateway MCP enabled.
- A TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=databricks&utm_medium=integration).

## Option 1: Install from Databricks Marketplace

1. Open the official listing: [TinyFish MCP Server for Web Search and Browser Automation](https://marketplace.databricks.com/details/9c588280-b601-4b13-aa67-25e94e68b147/TinyFish_TinyFish-MCP-Server-for-Web-Search-and-Browser-Automation).
2. Click **Get instant access** and follow the workspace setup prompts to connect your TinyFish API key.

## Option 2: Register as an External MCP Server in Unity Gateway

1. In your Databricks workspace, open **Unity Gateway** and select **MCPs**.
2. Click **Add MCP server** and choose **External MCP server**.
3. Configure the connection. The registration form cannot set a custom `X-API-Key` header, but TinyFish also accepts its API key as a bearer token, so choose **Bearer token** and enter the TinyFish key. If you need the key sent in `X-API-Key` instead, create the connection first with the API, CLI or SDK as a bearer token connection with `auth_header_name` set to `X-API-Key`, then select that connection here.

| Field | Value |
|-------|-------|
| **Name** | `tinyfish` |
| **Server URL** | `https://agent.tinyfish.ai/mcp` |
| **Transport** | `Streamable HTTP` |
| **Authentication** | Bearer token, with your TinyFish API key as the token |

4. Save the server. To let users, groups, or service principals call TinyFish tools, grant `EXECUTE` on the MCP service, plus `USE CATALOG` on its catalog and `USE SCHEMA` on its schema. `USE CONNECTION` alone does not grant access, and end users do not need it. See [Govern an MCP](https://docs.databricks.com/aws/en/ai-gateway/govern-mcp-service).

## Call TinyFish from a Databricks Python notebook or Mosaic AI agent

Once registered in Unity Gateway, discover and call TinyFish tools through the MCP service URL shown on the service page, `https://<workspace-host>/ai-gateway/mcp-services/<catalog>.<schema>.tinyfish`:

```python
# %pip install databricks-mcp databricks-sdk
from databricks.sdk import WorkspaceClient
from databricks_mcp import DatabricksMCPClient

w = WorkspaceClient()
mcp_url = f"{w.config.host}/ai-gateway/mcp-services/<catalog>.<schema>.tinyfish"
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
- Databricks External MCP servers: https://docs.databricks.com/aws/en/ai-gateway/register-mcp-service
- Govern an MCP: https://docs.databricks.com/aws/en/ai-gateway/govern-mcp-service
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration
- TinyFish docs: https://docs.tinyfish.ai

## License

MIT
