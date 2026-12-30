# TinyFish behind Portkey MCP Gateway

Put [TinyFish](https://www.tinyfish.ai)'s hosted [MCP server](https://docs.tinyfish.ai/mcp-integration) behind the [Portkey MCP Gateway](https://docs.portkey.ai/docs/product/mcp-gateway/mcp-registry) (Prisma AIRS AI Gateway) so your agents call TinyFish through your own gateway, with Portkey's access control, tool provisioning and logs.

TinyFish's MCP server is a remote server that uses the Streamable HTTP transport, which Portkey supports for remote MCP servers.

## Before you start

- A Portkey organization where you can manage the MCP Registry, and an organization admin to edit the egress allowlist.
- A TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=portkey&utm_medium=integration).

## Allow the TinyFish host

Portkey rejects an MCP server whose host is not on your organization's [egress allowlist](https://docs.portkey.ai/docs/product/administration/egress-allowlist). Add `agent.tinyfish.ai` to the allowlist before you save the server. If you use OAuth 2.1 instead of an API key, also add `clerk.tinyfish.ai`, the TinyFish authorization server.

## Add TinyFish to the MCP Registry

1. Go to **MCP Registry** in your organization settings, then click **Add MCP Integration** (or **Add Server**).
2. Fill in the server details:

| Field | Value |
|-------|-------|
| **Name** | `TinyFish` |
| **Slug** | `tinyfish` |
| **Server URL** | `https://agent.tinyfish.ai/mcp` |
| **Server Type** | `HTTP` |
| **Auth Type** | `Headers` |

3. Under **Auth Type**, choose **Headers** and add the TinyFish API key as a static header. Portkey sends static headers on every request to the MCP server:

```json
{
  "headers": {
    "X-API-Key": "<your-tinyfish-api-key>"
  }
}
```

4. In **Access Control & Limits** (or **Workspace Provisioning**), select the workspaces that can use TinyFish.
5. Save the server.

Use a static header rather than asking clients to send the key. Portkey treats `x-api-key` as a [protected header](https://docs.portkey.ai/docs/product/mcp-gateway/authentication/forwarding-headers) and never forwards it from the client, even when header forwarding is on. A static header is shared by every user who can access the server.

### Per-user sign-in with OAuth

If each user should sign in with their own TinyFish account, set **Auth Type** to **OAuth 2.1** instead. TinyFish supports OAuth 2.1 with PKCE and dynamic client registration, so Portkey can register itself as a client. On the first tool invocation, Portkey returns an upstream authorization URL: open that URL in a browser, complete the TinyFish consent screen, and retry the tool call.

## Give access to tools

Open the TinyFish server and use tool provisioning to choose which TinyFish tools each workspace or user can call, for example only `search` and `fetch_content`.

## Test

1. In your workspace sidebar, open the **MCP** page and copy the TinyFish connection URL. Portkey's current docs show it in this form:

```text
https://aigw.portkey.ai/m/tinyfish/mcp
```

2. Connect an MCP client, such as [MCP Inspector](https://github.com/modelcontextprotocol/inspector), to that URL over Streamable HTTP. Sign in to Portkey with OAuth, or send a Portkey workspace API key that has **MCP Invoke** permission in the `x-portkey-api-key` header.
3. The client should list the TinyFish tools you provisioned. In MCP Inspector, select the `search` tool, pass `{"query": "TinyFish"}`, and run it to verify results come back.

If TinyFish returns 401, the static `X-API-Key` header is missing or the key is wrong. If saving the server fails, check that `agent.tinyfish.ai` is on the egress allowlist.

## Links

- Portkey MCP Registry: https://docs.portkey.ai/docs/product/mcp-gateway/mcp-registry
- Portkey external MCP servers: https://docs.portkey.ai/docs/product/mcp-gateway/external-mcp-servers
- Portkey custom auth with headers: https://docs.portkey.ai/docs/product/mcp-gateway/authentication/custom-auth
- Portkey using MCP servers: https://docs.portkey.ai/docs/product/mcp-gateway/using-mcp-servers
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration
- TinyFish MCP tools reference: https://docs.tinyfish.ai/mcp-integration/tools

## License

MIT
