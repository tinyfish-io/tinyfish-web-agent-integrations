# TinyFish on the TrueFoundry MCP Gateway

Add [TinyFish](https://www.tinyfish.ai)'s hosted [MCP server](https://docs.tinyfish.ai/mcp-integration) to the [TrueFoundry MCP Gateway](https://www.truefoundry.com/docs/ai-gateway/mcp/mcp-server-getting-started) so your agents and IDEs reach TinyFish through one governed endpoint, with TrueFoundry's access control and tool metrics.

TinyFish's MCP server is a remote server that uses the Streamable HTTP transport. On TrueFoundry you add it as a custom remote MCP server.

## Before you start

- A TrueFoundry account where you can add MCP servers.
- A TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=truefoundry&utm_medium=integration).

## Add TinyFish as a remote MCP server

1. In the TrueFoundry sidebar, open **MCP Gateway** (or **MCP Servers**) and click **Add Server** (or **Add new MCP Server**).
2. Select **Connect any Remote MCP Server**.
3. Fill in the server details:

| Field | Value |
|-------|-------|
| **Name** | `tinyfish` |
| **Display Name** | `TinyFish` |
| **Description** | `Web search, page fetching and browser automation` |
| **URL** | `https://agent.tinyfish.ai/mcp` |

4. For **Auth Data**, select **API Key**, then choose a credential mode:
   - **Shared Credentials**: one TinyFish key is used by everyone. Set the header name to `X-API-Key` and the value to your TinyFish API key.
   - **Individual Credentials**: each user supplies their own TinyFish key. Set the header name to `X-API-Key` and the value to `{{API_KEY}}`. Users add their key later from the server's **Auth Overrides** tab.
5. Save the server.
6. Open the server's menu, select **Access Control**, and click **Grant Access** to give users or teams the **MCP Server User** role.

The equivalent YAML for **Apply using YAML**, with the auth block left out so no key is stored in a file:

```yaml
name: tinyfish
type: mcp-server/remote
description: Web search, page fetching and browser automation
url: https://agent.tinyfish.ai/mcp
```

After applying the YAML, open the `tinyfish` server in the TrueFoundry UI and configure **Auth Data** (API Key with `X-API-Key`, or OAuth2 below) before testing. Unauthenticated MCP initialize requests to `https://agent.tinyfish.ai/mcp` return `401`.

### Per-user sign-in with OAuth2

To let each user sign in with their own TinyFish account, select **OAuth2** as the **Auth Data** type, choose the **Authorization Code** grant, and set **Client Registration Type** to **DCR**. TinyFish's authorization server supports dynamic client registration, so enter its registration URL:

```text
https://clerk.tinyfish.ai/oauth/register
```

Each user then clicks **Connect Now** on the server and approves access with their TinyFish account.

## Test

Open the TinyFish server and go to its **Tools** section. The TinyFish tools should be listed, and **Try** on `search` with a query such as `TinyFish` should return results. To connect an IDE or agent, open the **How To Use** tab on the server page and copy your tenant's gateway URL and client snippet.

If TinyFish returns 401, check the header name is `X-API-Key` and the key is correct.

## Links

- TrueFoundry MCP Server: Getting Started: https://www.truefoundry.com/docs/ai-gateway/mcp/mcp-server-getting-started
- TrueFoundry MCP Gateway overview: https://www.truefoundry.com/docs/ai-gateway/mcp/mcp-overview
- TrueFoundry auth overrides: https://www.truefoundry.com/docs/ai-gateway/mcp/mcp-server-auth-overrides
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration
- TinyFish MCP tools reference: https://docs.tinyfish.ai/mcp-integration/tools

## License

MIT
