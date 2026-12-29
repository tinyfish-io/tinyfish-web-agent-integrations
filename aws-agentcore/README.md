# TinyFish on Amazon Bedrock AgentCore Gateway & Strands Agents

Connect [TinyFish](https://tinyfish.ai) web search, page fetching and browser automation to [Amazon Bedrock AgentCore Gateway](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway.html) and [AWS Strands Agents](https://strandsagents.com/).

TinyFish is also available on [AWS Marketplace](https://aws.amazon.com/marketplace/pp/prodview-ovb4pfcdeuc4q).

## Before you start

- An AWS account with Amazon Bedrock AgentCore enabled.
- A TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys).

## Option 1: Register TinyFish as an MCP Server target

TinyFish hosts a remote MCP server over Streamable HTTP at `https://agent.tinyfish.ai/mcp`.

1. In **Amazon Bedrock AgentCore**, create an **API Key Credential Provider** with your TinyFish API key and header name `X-API-Key`.
2. Open your **AgentCore Gateway** and add a new **MCP Server target**:

| Field | Value |
|-------|-------|
| **Target Name** | `tinyfish-mcp` |
| **Endpoint URL** | `https://agent.tinyfish.ai/mcp` |
| **Transport** | `Streamable HTTP` |
| **Credential Provider** | Your TinyFish `X-API-Key` provider |

3. Save the target. AgentCore Gateway discovers the TinyFish MCP tools (`search`, `fetch_content`, `run_web_automation`, and browser automation tools). Through the gateway, each tool name is prefixed with the target name, so clients see names such as `tinyfish-mcp___search` and `tinyfish-mcp___run_web_automation`. The gateway exposes them through your gateway's unified MCP endpoint with IAM or OAuth inbound auth.

## Option 2: Register TinyFish Search & Fetch as an OpenAPI target

If you want REST targets for **TinyFish Search** and **TinyFish Fetch** (for example, to expose only search/fetch tools with AgentCore Gateway semantic tool search), use the OpenAPI 3.0.3 spec included in this directory:

- [`tinyfish-search-fetch.openapi.json`](tinyfish-search-fetch.openapi.json) - one target with both operations: `GET https://agent.tinyfish.ai/v1/search` (`operationId: search`) and `POST https://agent.tinyfish.ai/v1/fetch` (`operationId: fetch`)

The specification follows [AgentCore Gateway OpenAPI schema requirements](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-schema-openapi.html) and the AWS Marketplace requirements for AgentCore Gateway integration: OpenAPI 3.0.3, an `operationId` on every operation, one static `https` server URL, `application/json`, simple query parameters, flat object schemas (no `oneOf`/`anyOf`/`allOf`), and no security schemes in the spec. Search and Fetch also answer on `https://api.search.tinyfish.ai` and `https://api.fetch.tinyfish.ai`; this spec uses `https://agent.tinyfish.ai` so both operations share one server URL and fit in one OpenAPI target.

1. Create an **API Key Credential Provider** in AgentCore Identity with your TinyFish API key.
2. In your **AgentCore Gateway**, add an **OpenAPI target** for `tinyfish-search-fetch.openapi.json` (upload inline or via S3).
3. Set outbound authorization to **API key**, choose the TinyFish credential provider, and send it in the header `X-API-Key`.
4. Save. The gateway exposes the tools as `<target-name>___search` and `<target-name>___fetch`.

If you prefer separate targets, [`tinyfish-search.openapi.json`](tinyfish-search.openapi.json) (`GET https://api.search.tinyfish.ai/`) and [`tinyfish-fetch.openapi.json`](tinyfish-fetch.openapi.json) (`POST https://api.fetch.tinyfish.ai/`) can each be added as their own OpenAPI target with the same `X-API-Key` credential provider.

## Use TinyFish with AWS Strands Agents

You can call TinyFish either directly via `https://agent.tinyfish.ai/mcp` or through your AgentCore Gateway URL using Strands Agents' built-in MCP client:

```python
import os
from mcp.client.streamable_http import streamablehttp_client
from strands import Agent
from strands.tools.mcp import MCPClient

tinyfish_mcp = MCPClient(
    lambda: streamablehttp_client(
        url="https://agent.tinyfish.ai/mcp",
        headers={"X-API-Key": os.environ["TINYFISH_API_KEY"]},
    )
)

with tinyfish_mcp:
    tools = tinyfish_mcp.list_tools_sync()
    agent = Agent(tools=tools)
    response = agent("Search the live web for Amazon Bedrock AgentCore Gateway docs and summarize OpenAPI target rules.")
    print(response)
```

To route through AgentCore Gateway instead, replace `url` with your Gateway MCP endpoint URL. The gateway credential replaces the TinyFish `X-API-Key` header: the gateway adds the TinyFish key itself from its credential provider, so do not send `X-API-Key` to the gateway.

- **JWT inbound auth.** Send the caller's token as `Authorization: Bearer <token>`, in place of the `X-API-Key` header.
- **IAM inbound auth.** A bearer token is not enough. Each request must be signed with AWS Signature Version 4 using the caller's IAM credentials, which need `bedrock-agentcore:InvokeGateway`. Use an HTTP client or MCP proxy that signs requests with SigV4, rather than setting an `Authorization` header yourself. See [IAM-based inbound authorization](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-inbound-auth.html).

## Test the OpenAPI endpoints directly

```bash
# Search
curl -sS -H "X-API-Key: $TINYFISH_API_KEY" "https://agent.tinyfish.ai/v1/search?query=TinyFish&page=0"

# Fetch
curl -sS -X POST -H "X-API-Key: $TINYFISH_API_KEY" -H "Content-Type: application/json" \
  -d '{"urls":["https://example.com"],"format":"markdown"}' \
  "https://agent.tinyfish.ai/v1/fetch"
```

## Links

- TinyFish on AWS Marketplace: https://aws.amazon.com/marketplace/pp/prodview-ovb4pfcdeuc4q
- Amazon Bedrock AgentCore Gateway OpenAPI targets: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-schema-openapi.html
- TinyFish MCP setup: https://docs.tinyfish.ai/mcp-integration
- TinyFish docs: https://docs.tinyfish.ai

## License

MIT
