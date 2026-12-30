# TinyFish behind Gravitee

Put [TinyFish](https://www.tinyfish.ai)'s hosted [MCP server](https://docs.tinyfish.ai/mcp-integration) behind Gravitee so your agents call TinyFish through your own gateway. This guide covers Gravitee Agent Management MCP Proxies, and Gravitee AI Gateway MCP servers.

TinyFish's MCP server is a remote server that uses the Streamable HTTP transport.

## Before you start

- A Gravitee environment with Agent Management or AI Gateway.
- A TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=gravitee&utm_medium=integration).

## Option 1: Agent Management MCP Proxy

An [MCP Proxy](https://documentation.gravitee.io/agent-management/build/mcp-proxies/create-an-mcp-proxy) in proxy mode sits in front of an existing upstream MCP server and adds authentication, authorization and observability.

1. In the Gravitee console, open **Agent Management**. Under **Secure**, select **MCP Proxies**, then **+ Create MCP proxy** and **Create from scratch**.
2. Choose **Proxy mode**, enter a **Name** such as `TinyFish`, and enter a **Context path** such as `/tinyfish`.
3. Choose how clients authenticate to the proxy, for example **API Key** or **JWT**.
4. In **Connect to the upstream MCP server**, set **Server URL** to `https://agent.tinyfish.ai/mcp` and choose **Static credential**.
5. Select **Create & deploy**.
6. Open the proxy, go to **Design** > **Endpoint**, and in **Upstream authentication** select **Static credential**. Set **Credential type** to **API key**, **Injection location** to **x-api-key header**, and enter your TinyFish API key in **Credential**. Click **Save changes**.

The gateway then sends `X-API-Key` to TinyFish on every call, so clients only authenticate to Gravitee.

## Option 2: AI Gateway MCP server

In [Gravitee AI Gateway](https://documentation.gravitee.io/ai-gateway/connect/mcp-servers), apps and agents get tools from registered MCP servers through one endpoint.

1. Click **Tools**, then **MCP servers**, then **Add MCP server**.
2. Set **Name** to `TinyFish` and **Server URL** to `https://agent.tinyfish.ai/mcp`.
3. Set **Authentication** to **API key**, and use a credential that names the `X-API-Key` header and holds your TinyFish API key. **Bearer token** also works, because TinyFish accepts its API key as `Authorization: Bearer <key>`.
4. Optionally turn on **Prefix its tool names with the server name**, so callers see names such as `tinyfish_search`.
5. Click **Add server**. AI Gateway connects to TinyFish and lists its tools.
6. Put the TinyFish tools in a toolset or access group so callers can use them.

## Test

- MCP Proxy: connect an MCP client, such as [MCP Inspector](https://github.com/modelcontextprotocol/inspector), to the proxy's context path with the credentials your consumer plan requires.
- AI Gateway: connect a client to the address in the **MCP endpoint** card, with an AI Gateway key in the `Authorization` header.

The client should list the TinyFish tools, and a prompt such as "search for TinyFish" should return results. If TinyFish refuses the credentials, check the upstream credential and header name.

## Links

- Create an MCP proxy: https://documentation.gravitee.io/agent-management/build/mcp-proxies/create-an-mcp-proxy
- Configure your MCP proxy: https://documentation.gravitee.io/agent-management/build/mcp-proxies/configure-your-mcp
- Register MCP servers in AI Gateway: https://documentation.gravitee.io/ai-gateway/connect/mcp-servers
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration
- TinyFish MCP tools reference: https://docs.tinyfish.ai/mcp-integration/tools

## License

MIT
