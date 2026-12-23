# TinyFish behind Azure API Management

Put [TinyFish](https://www.tinyfish.ai)'s hosted [MCP server](https://docs.tinyfish.ai/mcp-integration) behind [Azure API Management](https://learn.microsoft.com/en-us/azure/api-management/expose-existing-mcp-server) so your agents call TinyFish through your own gateway, with your policies for access, rate limits and logging.

TinyFish's MCP server is a remote server that uses the Streamable HTTP transport, which API Management supports for existing MCP servers.

## Before you start

- An Azure API Management instance.
- A TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys). Store it as a named value, ideally backed by Azure Key Vault, instead of pasting it into policies.

## Expose the TinyFish MCP server

1. In the Azure portal, go to your API Management instance.
2. Under **APIs**, select **MCP servers**, then **+ Create MCP server**.
3. Select **Expose an existing MCP server**.
4. In **Backend MCP server base URL**, enter `https://agent.tinyfish.ai/mcp`. Leave **Transport type** as **Streamable HTTP**.
5. In **New MCP server**, enter a **Name** such as `tinyfish` and a **Base path** such as `tinyfish`.
6. Optionally associate a product, then select **Create**.

The **Server URL** column shows the gateway URL your agents call.

## Send the TinyFish API key to the backend

TinyFish accepts its API key in the `X-API-Key` header. Add an inbound policy on the MCP server so API Management sends the key and callers do not need it. This example reads the key from a named value called `tinyfish-api-key`:

```xml
<policies>
  <inbound>
    <base />
    <set-header name="X-API-Key" exists-action="override">
      <value>{{tinyfish-api-key}}</value>
    </set-header>
  </inbound>
  <backend>
    <base />
  </backend>
  <outbound>
    <base />
  </outbound>
  <on-error>
    <base />
  </on-error>
</policies>
```

To limit calls, add a policy such as `rate-limit-by-key` to the same inbound section.

Do not read the response body with `context.Response.Body` in MCP server policies, and avoid logging response bodies. Both buffer the response and break MCP streaming.

## Test

Connect an MCP client, such as [MCP Inspector](https://github.com/modelcontextprotocol/inspector) or Visual Studio Code with GitHub Copilot, to the gateway **Server URL** over Streamable HTTP. Include your API Management subscription key if the MCP server requires one. The client should list the TinyFish tools, and a prompt such as "search for TinyFish" should return results.

If the backend returns 401, the `X-API-Key` header is not reaching TinyFish. Check the named value and the `set-header` policy.

## Links

- Expose an existing MCP server in Azure API Management: https://learn.microsoft.com/en-us/azure/api-management/expose-existing-mcp-server
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration
- TinyFish MCP tools reference: https://docs.tinyfish.ai/mcp-integration/tools

## License

MIT
