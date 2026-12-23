# TinyFish in Apigee

Expose [TinyFish](https://www.tinyfish.ai) Search and Fetch as MCP tools through [MCP in Apigee](https://docs.cloud.google.com/apigee/docs/api-platform/apigee-mcp/apigee-mcp-overview), so agents that connect to your Apigee organization can search the web and read pages under your Apigee policies, quotas and analytics.

## How Apigee exposes MCP tools

Apigee's MCP support turns REST API operations into MCP tools. You deploy an **MCP Discovery Proxy** that carries an OpenAPI 3.0.x specification, and Apigee serves the operations in that specification as MCP tools. Apigee does not document proxying an existing remote MCP server, so this guide uses TinyFish's published OpenAPI specifications instead of the hosted MCP server at `https://agent.tinyfish.ai/mcp`.

The tools call the TinyFish REST APIs directly:

| TinyFish API | OpenAPI spec | Base URL |
|---|---|---|
| Search | https://agent.tinyfish.ai/v1/openapi/search | `https://api.search.tinyfish.ai` |
| Fetch | https://agent.tinyfish.ai/v1/openapi/fetch | `https://api.fetch.tinyfish.ai` |

Both specifications are OpenAPI 3.0.0, which Apigee supports (3.0.0 to 3.0.3).

## Before you start

- An Apigee organization with MCP available, and permission to create and deploy API proxies.
- The hostname of the environment group where you will deploy the proxy.
- A TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys).

## Prepare the OpenAPI specification

1. Download the TinyFish Search spec, and the Fetch spec if you want it:

```bash
curl -s https://agent.tinyfish.ai/v1/openapi/search -o tinyfish-search.json
curl -s https://agent.tinyfish.ai/v1/openapi/fetch -o tinyfish-fetch.json
```

2. Change `servers` so the host is the hostname of your Apigee environment group. Apigee requires this match, and rejects the deployment if the hosts differ. For example, for the environment group hostname `api.example.com`:

```jsonc
"servers": [
  { "url": "https://api.example.com" }
]
```

3. Keep the operations you want as tools. The Search spec exposes `search` (`GET /`), and the Fetch spec exposes `fetchUrls` (`POST /`). Remove the `/usage` and `/runs` operations if agents do not need them.
4. Apigee derives each tool name from the operation's `operationId`, so leave `search` and `fetchUrls` in place. Tool names must be unique across the MCP servers on the same hostname.

Keep a copy of the edited specification with the proxy bundle. The published specifications are the source of truth, so download them again when TinyFish updates its APIs.

## Send the TinyFish API key to the backend

Both TinyFish APIs authenticate with the `X-API-Key` header. The specifications declare this as an `apiKey` security scheme in the header named `X-API-Key`, not as a parameter. Apigee builds backend requests from the parameters an operation declares, so do not rely on the MCP client to supply the key.

Have Apigee call the TinyFish host and add the key there:

1. Create a standard API proxy whose target is the TinyFish API, for example `https://api.search.tinyfish.ai`, and route the tool's path to it.
2. Add an [AssignMessage policy](https://docs.cloud.google.com/apigee/docs/api-platform/reference/policies/assign-message-policy) in the target request flow that sets `X-API-Key` from a value you store securely, such as an encrypted key value map:

```xml
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<AssignMessage name="AM-Add-TinyFish-Key">
  <Set>
    <Headers>
      <Header name="X-API-Key">{private.tinyfish_api_key}</Header>
    </Headers>
  </Set>
  <IgnoreUnresolvedVariables>false</IgnoreUnresolvedVariables>
</AssignMessage>
```

Repeat for Fetch with the target `https://api.fetch.tinyfish.ai`.

## Create and deploy the MCP Discovery Proxy

1. In the Google Cloud console, go to **API proxies** and click **+ Create**.
2. In **Proxy template**, select **MCP Discovery Proxy**.
3. Enter a **Proxy name** such as `tinyfish-mcp`, then click **Next**.
4. In **OpenAPI specs**, upload the prepared TinyFish specification, then click **Next**.
5. Deploy the proxy to the environment, then click **Create**. Creation can take up to ten minutes.
6. Optionally secure the MCP endpoint for your own clients with OAuth or an API key, and bundle it in an API product to manage tool access and quotas. See [Manage MCP tool access with API products](https://docs.cloud.google.com/apigee/docs/api-platform/apigee-mcp/manage-mcp-tool-access).

## Test

Send `tools/list` to the MCP endpoint, `https://<your-hostname>/mcp` by default:

```bash
curl -X POST "https://<your-hostname>/mcp" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "MCP-Protocol-Version: 2025-11-25" \
  -d '{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}'
```

The result should list `search`, and `fetchUrls` if you added Fetch. Then call `search` with a `query` argument and check that TinyFish results come back. If the deployment fails, check that `servers.url` matches the environment group hostname.

## Links

- MCP in Apigee overview: https://docs.cloud.google.com/apigee/docs/api-platform/apigee-mcp/apigee-mcp-overview
- Get started with Apigee and MCP: https://docs.cloud.google.com/apigee/docs/api-platform/apigee-mcp/apigee-mcp-quickstart
- Multiple MCP servers per hostname: https://docs.cloud.google.com/apigee/docs/api-platform/apigee-mcp/multiple-mcp-servers
- TinyFish Search API: https://docs.tinyfish.ai
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration

## License

MIT
