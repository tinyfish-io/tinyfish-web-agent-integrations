# TinyFish in Apigee

Expose [TinyFish](https://www.tinyfish.ai) Search, Fetch, and Web Agent as MCP tools through [MCP in Apigee](https://docs.cloud.google.com/apigee/docs/api-platform/apigee-mcp/apigee-mcp-overview), so agents that connect to your Apigee organization can search the web and read pages under your Apigee policies, quotas and analytics.

## How Apigee exposes MCP tools

Apigee's MCP support turns REST API operations into MCP tools. You deploy an **MCP Discovery Proxy** that carries an OpenAPI 3.0.x specification, and Apigee serves the operations in that specification as MCP tools. Apigee does not document proxying an existing remote MCP server, so this guide uses TinyFish's published OpenAPI specifications instead of the hosted MCP server at `https://agent.tinyfish.ai/mcp`.

The tools call the TinyFish REST APIs directly:

| TinyFish API | OpenAPI spec | Base URL |
|---|---|---|
| Search | https://agent.tinyfish.ai/v1/openapi/search | `https://api.search.tinyfish.ai` |
| Fetch | https://agent.tinyfish.ai/v1/openapi/fetch | `https://api.fetch.tinyfish.ai` |
| Web Agent (async runs) | [`tinyfish-web-agent.openapi.json`](tinyfish-web-agent.openapi.json) | `https://agent.tinyfish.ai` |
| Remote Browser (optional) | https://agent.tinyfish.ai/v1/openapi/browser | `https://api.browser.tinyfish.ai` |

All specifications are OpenAPI 3.0.0, which Apigee supports (3.0.0 to 3.0.3). The Web Agent spec uses the async JSON endpoints (`POST /v1/automation/run-async`, `GET /v1/runs/{run_id}`, `GET /v1/runs`) instead of the SSE stream so it works cleanly behind Apigee HTTP proxies.

## Before you start

- An Apigee organization with MCP available, and permission to create and deploy API proxies.
- The hostname of the environment group where you will deploy the proxy.
- A TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=apigee&utm_medium=integration).

## Prepare the OpenAPI specification

1. Download the TinyFish Search spec, and the Fetch spec if you want it:

```bash
curl -s https://agent.tinyfish.ai/v1/openapi/search -o tinyfish-search.json
curl -s https://agent.tinyfish.ai/v1/openapi/fetch -o tinyfish-fetch.json
```

2. Change `servers` so the host is the hostname of your Apigee environment group. Apigee requires this match, and rejects the deployment if the hosts differ. Give each API its own base path, so the two backends can be routed separately. Search is `GET /` and Fetch is `POST /`, so if both specs kept the root path on the same host, one route could not tell them apart. For example, for the environment group hostname `api.example.com`:

Search spec:

```jsonc
"servers": [
  { "url": "https://api.example.com/tinyfish-search" }
]
```

Fetch spec:

```jsonc
"servers": [
  { "url": "https://api.example.com/tinyfish-fetch" }
]
```

3. Keep the operations you want as tools. The Search spec exposes `search` (`GET /`), the Fetch spec exposes `fetchUrls` (`POST /`), and [`tinyfish-web-agent.openapi.json`](tinyfish-web-agent.openapi.json) exposes `runWebAgent` (`POST /v1/automation/run-async`), `getWebAgentRun` (`GET /v1/runs/{run_id}`), and `listWebAgentRuns` (`GET /v1/runs`). For Web Agent, update `servers[0].url` to `https://api.example.com/tinyfish-agent` and create a backing proxy with base path `/tinyfish-agent` targeting `https://agent.tinyfish.ai` using the same KVM + AssignMessage policies.
4. Apigee derives each tool name from the operation's `operationId`, so leave `search` and `fetchUrls` in place. Tool names must be unique across the MCP servers on the same hostname.

Keep a copy of the edited specification with the proxy bundle. The published specifications are the source of truth, so download them again when TinyFish updates its APIs.

## Send the TinyFish API key to the backend

Both TinyFish APIs authenticate with the `X-API-Key` header. The specifications declare this as an `apiKey` security scheme in the header named `X-API-Key`, not as a parameter. Apigee builds backend requests from the parameters an operation declares, so do not rely on the MCP client to supply the key.

Have Apigee call the TinyFish host and add the key there. Do this once for Search and once for Fetch:

1. Create a standard API proxy whose target is the TinyFish API. Use base path `/tinyfish-search` and target `https://api.search.tinyfish.ai` for Search, and base path `/tinyfish-fetch` and target `https://api.fetch.tinyfish.ai` for Fetch.
2. Require caller authentication on each backing proxy before the TinyFish key is added. For example, add a [VerifyAPIKey](https://docs.cloud.google.com/apigee/docs/api-platform/reference/policies/verify-api-key-policy) policy in the proxy request flow that checks a caller credential in the `x-client-api-key` header. Use a header other than `X-API-Key`, so the caller's credential is not confused with the TinyFish key. If these routes are left open, anyone who can reach them can spend against the shared TinyFish key.
3. Load the TinyFish key from an encrypted key value map with a [KeyValueMapOperations](https://docs.cloud.google.com/apigee/docs/api-platform/reference/policies/key-value-map-operations-policy) policy, then remove the caller credential and add the TinyFish key with an [AssignMessage policy](https://docs.cloud.google.com/apigee/docs/api-platform/reference/policies/assign-message-policy). VerifyAPIKey checks `x-client-api-key` but leaves it on the request, so it can be passed on to the TinyFish backend. The AssignMessage policy deletes that header before it sets `X-API-Key`. AssignMessage runs its actions in the order they appear, so `<Remove>` comes before `<Set>`. Removing the caller key before the request reaches the backend is an Apigee best practice. Nothing else sets `private.tinyfish_api_key`, and `IgnoreUnresolvedVariables` is `false`, so the lookup has to run first. Store the key in a KVM named `tinyfish` under the entry `tinyfish_api_key`. Attach both policies to the target request flow, lookup first:

```xml
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<KeyValueMapOperations name="KVM-Get-TinyFish-Key" mapIdentifier="tinyfish">
  <Scope>environment</Scope>
  <Get assignTo="private.tinyfish_api_key" index="1">
    <Key>
      <Parameter>tinyfish_api_key</Parameter>
    </Key>
  </Get>
</KeyValueMapOperations>
```

Then set the header:

```xml
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<AssignMessage name="AM-Add-TinyFish-Key">
  <Remove>
    <Headers>
      <Header name="x-client-api-key"/>
    </Headers>
  </Remove>
  <Set>
    <Headers>
      <Header name="X-API-Key">{private.tinyfish_api_key}</Header>
    </Headers>
  </Set>
  <IgnoreUnresolvedVariables>false</IgnoreUnresolvedVariables>
</AssignMessage>
```

Use the same policies on the Fetch proxy.

## Create and deploy the MCP Discovery Proxy

1. In the Google Cloud console, go to **API proxies** and click **+ Create**.
2. In **Proxy template**, select **MCP Discovery Proxy**.
3. Enter a **Proxy name** such as `tinyfish-mcp`, then click **Next**.
4. In **OpenAPI specs**, upload the prepared TinyFish specification, then click **Next**.
5. Deploy the proxy to the environment, then click **Create**. Creation can take up to ten minutes.
6. Secure the MCP endpoint for your own clients with OAuth or an API key, and bundle it in an API product to manage tool access and quotas. Do not leave the MCP endpoint open: tools on it call the backing routes, and those routes add the shared TinyFish key. See [Manage MCP tool access with API products](https://docs.cloud.google.com/apigee/docs/api-platform/apigee-mcp/manage-mcp-tool-access).

## Test

Send `tools/list` to the MCP endpoint, `https://<your-hostname>/mcp` by default:

```bash
curl -X POST "https://<your-hostname>/mcp" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "MCP-Protocol-Version: 2025-11-25" \
  -H "x-client-api-key: $APIGEE_CLIENT_KEY" \
  -d '{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}'
```

The result should list `search`, `fetchUrls` (if you added Fetch), and `runWebAgent` / `getWebAgentRun` / `listWebAgentRuns` (if you added Web Agent). Then call `search` with a `query` argument and check that TinyFish results come back. If the deployment fails, check that `servers.url` matches the environment group hostname.

## Links

- MCP in Apigee overview: https://docs.cloud.google.com/apigee/docs/api-platform/apigee-mcp/apigee-mcp-overview
- Get started with Apigee and MCP: https://docs.cloud.google.com/apigee/docs/api-platform/apigee-mcp/apigee-mcp-quickstart
- Multiple MCP servers per hostname: https://docs.cloud.google.com/apigee/docs/api-platform/apigee-mcp/multiple-mcp-servers
- TinyFish Search API: https://docs.tinyfish.ai
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration

## License

MIT
