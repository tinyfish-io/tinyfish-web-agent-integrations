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
6. Associate a product that requires a subscription, then select **Create**. Callers must present that product's subscription key. Without a subscription requirement, anyone who can reach the gateway URL can spend against the TinyFish key that the policy below adds.

The **Server URL** column shows the gateway URL your agents call.

## Send the TinyFish API key to the backend

TinyFish accepts its API key in the `X-API-Key` header. Add an inbound policy on the MCP server so API Management sends the key and callers do not need it. Check the caller before that header is set: the policy below rejects any request that has no subscription, and only then adds the TinyFish key. This example reads the key from a named value called `tinyfish-api-key`. If you authenticate callers with Microsoft Entra ID instead of subscriptions, put a `validate-jwt` policy in place of the `choose` block, still before `set-header`.

```xml
<policies>
  <inbound>
    <base />
    <choose>
      <when condition="@(context.Subscription == null)">
        <return-response>
          <set-status code="401" reason="Subscription key required" />
        </return-response>
      </when>
    </choose>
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

Connect an MCP client, such as [MCP Inspector](https://github.com/modelcontextprotocol/inspector) or Visual Studio Code with GitHub Copilot, to the gateway **Server URL** over Streamable HTTP. Send the caller's API Management subscription key in the `Ocp-Apim-Subscription-Key` header. Do not send the TinyFish API key: the gateway adds it after the subscription check. A request without the subscription key should get 401. The client should list the TinyFish tools, and a prompt such as "search for TinyFish" should return results.

If the backend returns 401, the `X-API-Key` header is not reaching TinyFish. Check the named value and the `set-header` policy.

## Links

- Expose an existing MCP server in Azure API Management: https://learn.microsoft.com/en-us/azure/api-management/expose-existing-mcp-server
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration
- TinyFish MCP tools reference: https://docs.tinyfish.ai/mcp-integration/tools

## License

MIT
