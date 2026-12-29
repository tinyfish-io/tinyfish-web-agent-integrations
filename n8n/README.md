# TinyFish Node for n8n

## Overview

The [TinyFish](https://docs.tinyfish.ai/) node gives n8n workflows and AI agents three ways to work with the web:

- **Search:** search the web and get ranked results with title, URL and snippet.
- **Fetch:** read up to 10 pages at once as clean markdown, HTML or JSON. Pages that need JavaScript are rendered in a browser.
- **Web Agent:** describe a goal in plain language and an agent clicks, fills forms and extracts data on the live site.

One API key covers all three.

## Configuration

### 1. Install the TinyFish Node

In your n8n instance, go to **Settings > Community Nodes** and install:

```text
n8n-nodes-tinyfish
```

Or install via npm in a self-hosted instance:

```bash
npm install n8n-nodes-tinyfish
```

Search and Fetch are new in version 0.2.0, which is not on npm yet (the next release, 0.2.1, includes them): npm has 0.1.7, which has the agent operations only. Until then, build the node from this repository (see [Contributing](#contributing), steps 2 to 4) to get Search and Fetch.

### 2. Create a TinyFish API Key

Visit [TinyFish Dashboard](https://agent.tinyfish.ai/api-keys) and generate your API key.

### 3. Authorize TinyFish

Add the **TinyFish** node to a workflow, click the **Credential** dropdown, and select **Create New Credential**. Paste your API key and click **Save**.

![Credentials](https://raw.githubusercontent.com/tinyfish-io/tinyfish-web-agent-integrations/main/n8n/_assets/credentials.png)

## Workflow Usage

### Search and Fetch

1. Add the **TinyFish** node and choose **Search**. Enter a **Query**. Under **Options** you can limit or exclude domains, set a language, a location or a results page, and turn on **Fetch Page Content**.
2. The node outputs one item per result (`title`, `url`, `snippet`, `site_name`, and `date` when known). With **Fetch Page Content** on, each item also has `fetch` with the page's `text`, `title` and `final_url` (plus `description`, `author`, `published_date` or `language` when the page has them), or `fetch_error` when that page could not be read. The search takes longer, and page text is not shortened, so items can be large. To read the pages that came back with `fetch_error`, send just those to Fetch: see step 4.
3. To read the pages, add a second **TinyFish** node with **Fetch** and set **URLs** to `{{ $json.url }}`. It outputs one item per page with `title` and `text`. A page that can't be read comes out with `success: false` and the reason, so one bad URL doesn't stop the workflow. If a request to the Fetch API fails (bad key, no credits, rate limit, server error), the node fails and the workflow's **On Error** setting decides what happens next. With **On Error** set to continue, pages already read in earlier batches of 10 are kept and the URLs not attempted come out as `success: false, error: "request_failed"` with the error in `message`.
4. With **Fetch Page Content** on, send only the results whose page could not be read to Fetch. After the Search node, add an **If** node with one Boolean condition, `{{ $json.fetch_error != null }}` **is true**. Connect its **true** output to the Fetch node from step 3. Then add a **Merge** node in **Append** mode, with the Fetch node's output in one input and the If node's **false** output (the results that already have `fetch`) in the other. Fetch outputs the page as `title` and `text`, while Search results keep it under `fetch.text`, so read the text from whichever field the item has.

A search with no results outputs no items, so the nodes after it don't run. Turn on **Always Output Data** in the Search node's settings if the workflow should continue anyway.

### Web Agent

1. Add the **TinyFish** node to your workflow.
2. Select a **Run** operation and fill in the **URL** and **Goal** fields.
3. Run the workflow to extract any information from a web page.

<p align="center">
  <img src="https://raw.githubusercontent.com/tinyfish-io/tinyfish-web-agent-integrations/main/n8n/_assets/node_configuration.png" alt="Node Configuration" width="400">
</p>

For example, to extract the top headlines from Hacker News:

- **URL:** `https://news.ycombinator.com`
- **Goal:** `Get the top 5 headlines with their scores and comment counts. Return as a JSON array with keys: title, score, comments.`

The node returns structured JSON:

```json
{
  "status": "COMPLETED",
  "runId": "run_abc123",
  "streamingUrl": "https://...",
  "resultJson": [
    { "title": "Show HN: ...", "score": 142, "comments": 58 },
    { "title": "Launch HN: ...", "score": 98, "comments": 33 }
  ]
}
```

The structured output can be piped into downstream n8n nodes — split the results, send Slack alerts, append rows to Google Sheets, or feed data into any other integration.

![Workflow](https://raw.githubusercontent.com/tinyfish-io/tinyfish-web-agent-integrations/main/n8n/_assets/workflow.png)

## Agent Usage

This node is compatible with n8n's AI Agent via `usableAsTool`. Give your agent the ability to search the web, read pages, and act on live sites.

1. Add the **TinyFish** node to your workflow as a tool, once per operation you want the agent to have (for example one Search tool and one Fetch tool).
2. Prompt the Agent in natural language. The Agent fills in the query, URLs, or URL and goal.

**Example prompts:**

- `"Search for the latest n8n release notes and summarize what changed"`
- `"Read https://example.com/pricing and list the plans"`

- `"Extract the blog post titles and authors from https://example.com/blog"`
- `"Go to https://example.com/pricing and extract all plan names and prices"`
- `"List my recent automation runs that have completed"`

## Operations

| Operation | Description |
|---|---|
| **Search** | Search the web. One output item per result. Options: Include Domains, Exclude Domains, Fetch Page Content, Language, Location, Page. |
| **Fetch** | Read up to 10 URLs per request (more are sent in batches) as Markdown, HTML or JSON, optionally with the links and image links on each page. One output item per page. |
| **Run (SSE Streaming)** | Execute automation with real-time streaming and return the final result. Recommended for most use cases. |
| **Run (Sync)** | Execute automation and wait for the complete result in a single response. |
| **Run (Async)** | Start automation and return a run ID immediately. Use with **Get Run** to poll for results. Best for batch processing multiple URLs in parallel. |
| **Get Run** | Get the status and result of an automation run by ID. |
| **List Runs** | List previous automation runs with optional status filter. |

## Options

All Run operations support the following optional settings under **Add Option**:

| Option | Default | Description |
|---|---|---|
| **Browser Profile** | `Lite` | Choose between `Lite` (fast, for standard sites) and `Stealth` (anti-detection mode for sites protected by Cloudflare, DataDome, CAPTCHAs, etc.). Start with Lite and switch to Stealth if you get blocked or see access denied errors. |
| **Enable Proxy** | Off | Route the browser through a geographic proxy. Recommended when using Stealth mode on geo-restricted or bot-protected sites. Available countries: US, GB, CA, DE, FR, JP, AU. |
| **Proxy Country** | US | Select the geographic location for the proxy. Only shown when Enable Proxy is turned on. Choose the country closest to the target site's expected region for best results. |

## Use Cases

- **Competitive Price Monitoring:** Extract pricing data from competitor product pages in parallel and feed it into downstream n8n nodes (e.g., Slack alerts, Google Sheets).
- **AI Agent Web Access:** Give your n8n AI Agent the ability to browse the live web, extract data, and act on it.
- **Lead Generation:** Run agents in parallel across a list of company URLs to extract contact information into a structured format.

## Contributing

We love getting contributions! To get started, here's how to set up development for the TinyFish n8n node:

### 1. Fork this repository

### 2. Clone the repository

Clone the forked repository from your terminal:

```shell
git clone git@github.com:<github_username>/tinyfish-web-agent-integrations.git
```

### 3. Install dependencies

```shell
cd n8n
npm install
```

### 4. Build, lint and run locally

```shell
npm run build
npm run lint
npm link
```

`npm run lint` runs `n8n-node lint`, the official n8n community node linter. To try the node in a local n8n instance instead of linking it, run `npm run dev`.

Then in your n8n installation directory:

```shell
npm link n8n-nodes-tinyfish
```

Restart n8n to load the node.

### 5. Make your changes and save

### 6. Ensure the node works

Run the tests, which build the node first:

```shell
npm test
```

Then rebuild and restart n8n to try your change in a workflow:

```shell
npm run build
# restart n8n
```

### 7. Submit a Pull Request

After confirming that the node works properly, submit a pull request to the `main` branch of this repository. If you run into issues like merge conflicts or don't know how to open a pull request, check out [GitHub's pull request tutorial](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests).

## Resources

- [Documentation](https://docs.tinyfish.ai/)
- [Cookbook](https://github.com/tinyfish-io/tinyfish-cookbook)
- [Templates](https://agent.tinyfish.ai/examples)

## Support

Need help or have a question while using or contributing to the node? File a GitHub issue.
