# TinyFish behind Kong AI Gateway

Put [TinyFish](https://www.tinyfish.ai)'s hosted [MCP server](https://docs.tinyfish.ai/mcp-integration) behind [Kong AI Gateway](https://developer.konghq.com/ai-gateway/mcp/) so your agents call TinyFish through your own gateway, with Kong's access control, rate limits and MCP audit logs.

TinyFish's MCP server is a remote server that uses the Streamable HTTP transport. In AI Gateway, the `passthrough-listener` mode of an [AI MCP Server](https://developer.konghq.com/ai-gateway/entities/ai-mcp-server/) "proxies MCP traffic to an upstream MCP server without converting tools", which is the mode to use for TinyFish.

## Before you start

- A Kong AI Gateway in Konnect with a running data plane, and [kongctl](https://developer.konghq.com/kongctl/) or access to the Konnect API.
- A TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys).

## Create the TinyFish MCP server

Create an AI MCP Server in `passthrough-listener` mode with the upstream URL `https://agent.tinyfish.ai/mcp`. With kongctl:

```yaml
ai_gateway_mcp_servers:
  - ref: tinyfish-mcp
    ai_gateway: !lookup {id: !env AI_GATEWAY_ID}
    display_name: TinyFish MCP Server
    name: tinyfish-mcp
    type: passthrough-listener
    config:
      url: https://agent.tinyfish.ai/mcp
      route:
        paths:
          - /tinyfish
```

In the Konnect UI:

1. In the sidebar, click **MCP Servers**, and select your AI Gateway from the **Gateway** dropdown.
2. From the **New** dropdown, select **MCP server**.
3. Set **Display name** to `TinyFish MCP Server` and **Connection** to **Passthrough**.
4. Under **Upstream**, select **Single URL** and enter `https://agent.tinyfish.ai/mcp`.
5. Under **Routing config**, set **Base path** to `/tinyfish`.
6. Click **Create**.

The same file is included as [`tinyfish-mcp-server.yaml`](tinyfish-mcp-server.yaml).

## Send the TinyFish API key

TinyFish accepts its API key in the `X-API-Key` header. There are two ways to supply it:

- **From the gateway.** Attach a [Request Transformer Policy](https://developer.konghq.com/ai-gateway/policies/request-transformer/) to the TinyFish MCP server that adds the header, so clients do not need the key:

```yaml
ai_gateway_policies:
  - ref: tinyfish-api-key
    ai_gateway: !lookup {id: !env AI_GATEWAY_ID}
    display_name: Add TinyFish API key
    name: tinyfish-api-key
    type: request-transformer
    enabled: true
    config:
      add:
        headers:
          - "X-API-Key:<your-tinyfish-api-key>"
```

  Then add the policy to the `policies` list of the `tinyfish-mcp` server.

- **From the client.** Each MCP client sends its own `X-API-Key` header to the gateway route. Passthrough mode forwards the MCP request to TinyFish.

To control who can call the gateway route, attach an [AI Auth Strategy](https://developer.konghq.com/ai-gateway/entities/ai-auth-strategy/) (`key-auth` or `openid-connect`) through `access.auth_strategies`, and use rate limits or ACLs to govern tool calls.

## Test

AI Gateway implements the MCP Streamable HTTP transport. Open a session against the route, send `notifications/initialized`, then list tools (omit the `X-API-Key` header if you attached the gateway Request Transformer Policy above):

```bash
SESSION_ID=$(curl -si -X POST "$KONNECT_PROXY_URL/tinyfish" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "X-API-Key: $TINYFISH_API_KEY" \
  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"tinyfish-check","version":"0"}}}' \
  | grep -i '^mcp-session-id:' | tr -d '\r' | cut -d' ' -f2)

curl -s -X POST "$KONNECT_PROXY_URL/tinyfish" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "X-API-Key: $TINYFISH_API_KEY" \
  -H "Mcp-Session-Id: $SESSION_ID" \
  --data '{"jsonrpc":"2.0","method":"notifications/initialized"}'

curl -s -X POST "$KONNECT_PROXY_URL/tinyfish" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "X-API-Key: $TINYFISH_API_KEY" \
  -H "Mcp-Session-Id: $SESSION_ID" \
  --data '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
```

The response should list the TinyFish tools. If TinyFish returns 401, the `X-API-Key` header is not reaching TinyFish.

## Links

- Kong AI Gateway MCP: https://developer.konghq.com/ai-gateway/mcp/
- AI MCP Server entity: https://developer.konghq.com/ai-gateway/entities/ai-mcp-server/
- Request Transformer Policy: https://developer.konghq.com/ai-gateway/policies/request-transformer/
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration
- TinyFish MCP tools reference: https://docs.tinyfish.ai/mcp-integration/tools

## License

MIT
