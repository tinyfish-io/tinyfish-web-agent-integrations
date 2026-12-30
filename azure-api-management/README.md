# TinyFish behind Azure API Management

Put [TinyFish](https://www.tinyfish.ai)'s hosted [MCP server](https://docs.tinyfish.ai/mcp-integration) behind [Azure API Management](https://learn.microsoft.com/en-us/azure/api-management/expose-existing-mcp-server) so your agents call TinyFish through your own gateway, with your policies for access, rate limits and logging.

TinyFish's MCP server is a remote server that uses the Streamable HTTP transport, which API Management supports for existing MCP servers.

## Before you start

- An Azure API Management instance.
- A TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=azure-api-management&utm_medium=integration). Store it as a named value, ideally backed by Azure Key Vault, instead of pasting it into policies.

## Expose the TinyFish MCP server

1. In the Azure portal, go to your API Management instance.
2. Under **APIs**, select **MCP servers**, then **+ Create MCP server**.
3. Select **Expose an existing MCP server**.
4. In **Backend MCP server base URL**, enter `https://agent.tinyfish.ai/mcp`. Leave **Transport type** as **Streamable HTTP**.
5. In **New MCP server**, enter a **Name** such as `tinyfish` and a **Base path** such as `tinyfish`.
6. Associate a product that requires a subscription, then select **Create**. Callers must present that product's subscription key. Without a subscription requirement, anyone who can reach the gateway URL can spend against the TinyFish key that the policy below adds.

The **Server URL** column shows the gateway URL your agents call.

## Send the TinyFish API key to the backend

TinyFish accepts its API key in the `X-API-Key` header. Add an inbound policy on the MCP server so API Management sends the key and callers do not need it. Check the caller before that header is set: the policy below rejects any request that has no subscription, and only then adds the TinyFish key. This example reads the key from a named value called `tinyfish-api-key`. After the caller is checked, the policy removes the caller's subscription key before the request goes to TinyFish. API Management passes the subscription key to the backend by default, in the `Ocp-Apim-Subscription-Key` header or the `subscription-key` query parameter, so both are deleted. If you authenticate callers with Microsoft Entra ID instead of subscriptions, use the separate Entra ID policy further down instead of this one.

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
    <set-header name="Ocp-Apim-Subscription-Key" exists-action="delete" />
    <set-query-parameter name="subscription-key" exists-action="delete" />
    <set-header name="X-API-Key" exists-action="override">
      <value>{{tinyfish-api-key}}</value>
    </set-header>
    <set-header name="X-TF-Client-Name" exists-action="override">
      <value>azure-api-management</value>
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

If you renamed the subscription key header or query parameter on the API's **Settings** tab, use those names in the two delete statements. The deletes run before `X-API-Key` is set, so the TinyFish key still reaches the backend even if you renamed the subscription header to `X-API-Key`.

### Callers that sign in with Microsoft Entra ID

Do not just swap the `choose` block for a token check. While the MCP server still requires a subscription, API Management rejects a caller that sends only a bearer token before any policy runs, so that caller gets 401. Set up the Entra ID path in this order:

1. Add the policy below to the MCP server, with your tenant ID and the client application ID that is allowed to call it. `validate-azure-ad-token` rejects a request with a missing or invalid token with 401.
2. Only after that policy is saved, open the MCP server's **Settings** and turn off **Subscription required**. Without the token check, turning this off would leave the route open.
3. If the MCP server is associated with a product that has **Requires subscription** turned off (an open product), callers can also reach it without a subscription key. Keep the token check in place in that case too.

The policy deletes the caller's `Authorization` header after validation, because API Management forwards request headers to the MCP server by default and TinyFish authenticates with `X-API-Key`. It also deletes the subscription key header and query parameter, in case a caller still sends one. All caller credentials are deleted before `X-API-Key` is set, so a renamed header can't remove the TinyFish key.

```xml
<policies>
  <inbound>
    <base />
    <validate-azure-ad-token tenant-id="your-entra-tenant-id" header-name="Authorization" failed-validation-httpcode="401" failed-validation-error-message="Unauthorized. Access token is missing or invalid.">
      <client-application-ids>
        <application-id>your-client-application-id</application-id>
      </client-application-ids>
    </validate-azure-ad-token>
    <set-header name="Authorization" exists-action="delete" />
    <set-header name="Ocp-Apim-Subscription-Key" exists-action="delete" />
    <set-query-parameter name="subscription-key" exists-action="delete" />
    <set-header name="X-API-Key" exists-action="override">
      <value>{{tinyfish-api-key}}</value>
    </set-header>
    <set-header name="X-TF-Client-Name" exists-action="override">
      <value>azure-api-management</value>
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

For tokens from another identity provider, use [`validate-jwt`](https://learn.microsoft.com/en-us/azure/api-management/validate-jwt-policy) with the same header and the same order of steps.

To limit calls, add a policy such as `rate-limit-by-key` to the same inbound section.

Do not read the response body with `context.Response.Body` in MCP server policies, and avoid logging response bodies. Both buffer the response and break MCP streaming.

## Test

Connect an MCP client, such as [MCP Inspector](https://github.com/modelcontextprotocol/inspector) or Visual Studio Code with GitHub Copilot, to the gateway **Server URL** over Streamable HTTP. Send the caller's API Management subscription key in the `Ocp-Apim-Subscription-Key` header. Do not send the TinyFish API key: the gateway adds it after the subscription check. A request without the subscription key should get 401. On the Entra ID path, send a valid bearer token in the `Authorization` header instead, and a request without a valid token should get 401. The client should list the TinyFish tools, and a prompt such as "search for TinyFish" should return results.

If the backend returns 401, the `X-API-Key` header is not reaching TinyFish. Check the named value and the `set-header` policy.

## Links

- Expose an existing MCP server in Azure API Management: https://learn.microsoft.com/en-us/azure/api-management/expose-existing-mcp-server
- Secure access to MCP servers in Azure API Management: https://learn.microsoft.com/en-us/azure/api-management/secure-mcp-servers
- Subscriptions in Azure API Management: https://learn.microsoft.com/en-us/azure/api-management/api-management-subscriptions
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration
- TinyFish MCP tools reference: https://docs.tinyfish.ai/mcp-integration/tools

## License

MIT
