# TinyFish for Lindy

Connect Lindy to TinyFish's hosted Streamable HTTP MCP server to give your Lindy agents live web search, clean page extraction, goal-based browser automation, cloud browsers, and page monitoring.

- **Hosted MCP URL:** `https://agent.tinyfish.ai/mcp`
- **Transport:** Streamable HTTP (public HTTPS)
- **Authentication:** OAuth (recommended) or `X-API-Key` custom header
- **API keys:** [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=lindy&utm_medium=integration)
- **Lindy MCP docs:** [docs.lindy.ai/integrations/mcp](https://docs.lindy.ai/integrations/mcp)

## Setup

1. **Open the MCP dialog in Lindy.**
   In **Integrations**, select **MCP server** (or select **+ Add** and choose **MCP**).

2. **Enter the TinyFish MCP link.**
   In **Connect MCP server**:
   - **MCP link:** `https://agent.tinyfish.ai/mcp`
   - **Display name:** `TinyFish` (optional, recommended so the connection is easy to distinguish in Integrations)

3. **Choose authentication.**
   - **OAuth (recommended):** Leave **Advanced** empty, select **Connect**, and complete the TinyFish sign-in prompt.
   - **API key:** Open **Advanced**, use **Send as** to choose **custom header**, and configure:
     - Header name: `X-API-Key`
     - Header value: your TinyFish API key (from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=lindy&utm_medium=integration))

4. **Connect and verify.**
   Select **Connect**. After sign-in completes, open **TinyFish** in **Integrations** to confirm the server's reported tools and the tools available in Lindy.

## Managing the connection in Lindy

Open **TinyFish** from **Integrations** to configure three settings cards:

- **Availability:** Starts as **Only you**. Switch to **Your workspace** to share the connection with everyone in your workspace and Lindy Teammate.
- **Guardrails:** Personal setting per user - choose **Always allow** (calls TinyFish tools without asking) or **Ask for approval** (prompts before each tool call).
- **Actions:** Lindy enables every supported tool on connect. For focused agent performance, select **Disable all** and enable only the tools your workflow needs (for example, `search`, `fetch_content`, or `run_web_automation`).

## Example tools

- `search` - Live web, news, and research paper search with ranked titles, URLs, and snippets.
- `fetch_content` - Fetch up to 10 URLs in parallel (including JavaScript-rendered pages) as Markdown, HTML, or JSON.
- `run_web_automation` - Run goal-based browser workflows (clicking, filling forms, navigating multi-step flows).
- `create_monitor` - Schedule recurring page and topic monitoring.

See the full TinyFish MCP tool catalog in the [TinyFish MCP documentation](https://docs.tinyfish.ai/mcp-integration).
