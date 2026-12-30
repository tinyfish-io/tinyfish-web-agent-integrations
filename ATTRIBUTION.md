# Integration Attribution Standard

Every TinyFish integration, gateway guide, connector, and example in this repository should carry attribution so TinyFish can measure API usage, active users, and signups per partner surface.

## 1. Request headers (API, SDK, and MCP usage)

Send these HTTP headers on every request to `https://agent.tinyfish.ai`:

| Header | Required | Format | PostHog property |
| --- | --- | --- | --- |
| `X-TF-Client-Name` | Yes | Lowercase platform slug matching the root folder name (for example `langchain`, `n8n`, `dify`, `apigee`, `kong`, `postman`) | `client_name` (Search, Fetch, MCP) and `api_integration` (Agent runs) |
| `X-TF-Client-Version` | Recommended for packages | Package semver (for example `0.2.0`) | `client_version` |

### SDK packages (Python and TypeScript)

- Prefer setting `X-TF-Client-Name` and `X-TF-Client-Version` per client/request rather than mutating global `os.environ["TF_CLIENT_NAME"]`.
- If using the TinyFish Python or JS SDK without custom per-request headers, set `TF_CLIENT_NAME` and `TF_CLIENT_VERSION` only as a default when the caller has not already set them.

### Hosted MCP (`https://agent.tinyfish.ai/mcp`)

- TinyFish's hosted MCP server automatically records the MCP `initialize` `clientInfo.name` into `client_name`.
- Where the client or gateway supports custom HTTP headers (such as `mcp.json`, Kong, Apigee, Azure API Management, Claude Agent SDK, or OpenAI Agents SDK), also send `X-TF-Client-Name: <slug>` so traffic is attributed cleanly even when the underlying MCP client sends a generic name.

## 2. Signup and API-key links (PLG signup attribution)

Append UTM parameters to links pointing to `https://agent.tinyfish.ai/api-keys` or `https://www.tinyfish.ai` in READMEs, marketplace descriptions, and collection docs:

```text
https://agent.tinyfish.ai/api-keys?utm_source=<slug>&utm_medium=integration
```

PostHog automatically captures `utm_source` and `utm_medium` into `$initial_utm_source` and `$initial_utm_medium` on signup.

**Do not use `?ref=` for partner links.** On TinyFish, `?ref=` is reserved for signed user-to-user referral tokens (`v1.<user_id>.<sig>`) and is not recorded as a partner attribution field.

## 3. Naming convention

- Use lowercase letters, digits, and hyphens only (`a-z`, `0-9`, `-`).
- Match the root folder name in this repository (`ai-sdk`, `apigee`, `aws-agentcore`, `azure-api-management`, `claude-agent-sdk`, `convex`, `dify`, `google-adk`, `hermes`, `kiro`, `kong`, `langchain`, `langchain-js`, `mastra`, `n8n`, `openai-agents`, `openai-agents-sdk`, `openclaw`, `pi`, `pipedream`, `postman`, `pydantic-ai`, `zapier`).
- Do not add version numbers, environment names, or spaces into `X-TF-Client-Name`.

## 4. CI check

`.github/workflows/attribution-check.yml` runs `scripts/check_attribution.py` on every pull request. It fails when a README in an integration folder links `https://agent.tinyfish.ai/api-keys` without `utm_source=<slug>&utm_medium=integration`, or when a folder has code or config that calls TinyFish but nothing in the folder sends `X-TF-Client-Name`. Docs-only guides and MCP client configs that rely on the MCP client's own name are listed in `.github/attribution-allowlist.txt`.
