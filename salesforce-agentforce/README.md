# TinyFish in Salesforce Agentforce

Register [TinyFish](https://www.tinyfish.ai)'s hosted [MCP server](https://docs.tinyfish.ai/mcp-integration) in the [Agentforce Registry](https://help.salesforce.com/s/articleView?id=ai.agent_mcp_connect_register.htm&language=en_US&type=5) so Agentforce agents can search the web, read pages and run browser tasks with TinyFish tools.

MCP for Agentforce supports remote MCP servers that use the Streamable HTTP transport, which matches TinyFish's hosted server at `https://agent.tinyfish.ai/mcp`.

## Authentication: read this first

Agentforce currently supports three [authentication methods for MCP servers](https://help.salesforce.com/s/articleView?id=ai.agent_mcp_authentication.htm&language=en_US&type=5):

| Method | Works with TinyFish? |
|---|---|
| **OAuth 2.0** (client credentials) | No. TinyFish's authorization server supports the authorization code, refresh token and device code grants, not client credentials. |
| **Use External Credential** with per-user authentication (browser flow) | Yes. Each user signs in with their own TinyFish account. Available for Agentforce Employee agents only. |
| **No Authentication** | No. TinyFish requires authentication. |

Salesforce lists API keys and personal access tokens as planned, not yet available. Until then, use the per-user external credential with Employee agents.

## Before you start

- A Salesforce org with Agentforce Employee agents, and the **Manage AI Agents** and **Customize Application** permissions.
- A TinyFish account for each user who will use the tools.

## Create the per-user external credential

1. In Setup, open **Named Credentials**, then create an external credential that uses OAuth with the **Browser Flow**.
2. Point it at the TinyFish authorization server, `https://clerk.tinyfish.ai`:
   - Authorization URL: `https://clerk.tinyfish.ai/oauth/authorize`
   - Token URL: `https://clerk.tinyfish.ai/oauth/token`
   - Scopes: `openid profile email offline_access`
3. If TinyFish has not issued you an OAuth client, register one through dynamic client registration at `https://clerk.tinyfish.ai/oauth/register`, using the callback URL that Salesforce shows for the external credential.
4. Create a named credential that uses this external credential, and add a principal with the per-user identity type.

## Register TinyFish

1. From Setup, in the Quick Find box, enter `Agentforce`, then select **Agentforce Registry**.
2. Click **New** and register a server from scratch.
3. Enter a server name such as `TinyFish`, a description, and the URL `https://agent.tinyfish.ai/mcp`.
4. For the authentication method, select **Use External Credential**, then select the external credential you created. The status must be **Configured** before you continue. If it shows **Authenticate**, select **Authenticate** and sign in with your TinyFish account.
5. Click **Create and Continue**. Salesforce connects to TinyFish and lists its tools.
6. Select the tools agents can use, such as `search` and `fetch_content`, then click **Allow and Continue**.
7. Assign the server's permission set to the users who will use the tools, then save.

The selected tools are added to the asset library as agent actions. Add them to an agent from **Agentforce Assets** or in Agent Builder.

You can also register the server from **Setup** > **API Catalog** > **MCP Servers** > **External Servers**.

## Test

Open an Employee agent that has a TinyFish tool action and ask something that needs the live web, for example "Search the web for this week's news about AI agents and cite the sources." The first time a user calls a TinyFish tool, Salesforce asks them to sign in to TinyFish.

## Links

- Register a third-party MCP server in Agentforce Registry: https://help.salesforce.com/s/articleView?id=ai.agent_mcp_connect_register.htm&language=en_US&type=5
- Supported MCP server authentication methods: https://help.salesforce.com/s/articleView?id=ai.agent_mcp_authentication.htm&language=en_US&type=5
- Considerations for MCP for Agentforce: https://help.salesforce.com/s/articleView?id=ai.agent_mcp_considerations.htm&language=en_US&type=5
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration
- TinyFish MCP tools reference: https://docs.tinyfish.ai/mcp-integration/tools

## License

MIT
