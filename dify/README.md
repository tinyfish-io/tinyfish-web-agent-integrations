# TinyFish: Web Search, Fetch and Web Agent

**Author:** tinyfish
**Version:** 0.1.0
**Type:** tool
**Source repository:** https://github.com/tinyfish-io/tinyfish-web-agent-integrations/tree/main/dify

## Overview

This plugin gives Dify apps, workflows and agents three ways to work with the live web through [TinyFish](https://www.tinyfish.ai/):

- **Web Search** finds pages, news and research papers and returns ranked results with title, URL and snippet.
- **Fetch Web Pages** reads up to 10 URLs at once and returns each page's main content as clean Markdown, HTML or JSON. It handles JavaScript-rendered pages and reports failures per URL.
- **Web Agent** tools run a browser agent that follows a natural-language goal on a real website, for tasks that need clicking, typing or several steps.

A common pattern is to search, fetch the best results, and only start a web agent when the task needs interaction with the page.

## Tools

| Tool | Name in Dify | What it does |
| --- | --- | --- |
| **Web Search** | `tinyfish_search` | Search the web. Filters: result type (web, news, research papers), location, language, include/exclude domains, recency in minutes or an after/before date range, publication years for papers, and page. |
| **Fetch Web Pages** | `tinyfish_fetch` | Fetch 1 to 10 URLs in parallel as Markdown (default), HTML or JSON. Optionally returns outbound links and image URLs. |
| **Run Synchronously** | `run_sync` | Run a browser automation and wait for the result in a single response. |
| **Run Asynchronously** | `run_async` | Start a browser automation and return a `run_id` right away. Use **Get Run** to poll for the result. |
| **Run with SSE Streaming** | `run_sse` | Run a browser automation and stream progress updates. |
| **List Runs** | `list_runs` | List previous automation runs, with optional status filter and pagination. |
| **Get Run** | `get_run` | Get the status and result of one automation run by its ID. |

**Web Search** and **Fetch** return a readable text output and the full API response as JSON, so workflows can reference fields such as `results[0].url`. The Web Agent tools return their own outputs: **Run Synchronously** returns the run's `result` as JSON, **Run Asynchronously** returns `{"run_id": ...}`, and **Get Run** and **List Runs** return the run records.

## Setup

### 1. Install the plugin

In Dify, open **Plugins > Marketplace**, search for **TinyFish**, and install it.

### 2. Get a TinyFish API key

Sign in at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=dify&utm_medium=integration) and create an API key. The same key is used for Search, Fetch and the Web Agent tools.

### 3. Authorize the plugin

Go to **Plugins > TinyFish > To Authorize** and paste your API key. Dify checks the key with one small search request before saving it.

![Authorization](./_assets/authorization.png)

## Connection requirements

The plugin calls three HTTPS endpoints, authenticated with your API key in the `X-API-Key` header:

| Endpoint | Used by |
| --- | --- |
| `https://api.search.tinyfish.ai` | Web Search, credential check |
| `https://api.fetch.tinyfish.ai` | Fetch Web Pages |
| `https://agent.tinyfish.ai` | Web Agent tools |

Self-hosted Dify instances need outbound HTTPS access to these hosts. TinyFish servers perform the page fetching and browsing; the plugin itself never connects to the URLs you pass in.

## Usage

### In an agent or chatflow

Add **Web Search** and **Fetch Web Pages** (and the Web Agent tools if you need them) to the agent. Example prompts:

- "What did the major AI labs announce this week? Cite your sources."
- "Find the pricing page for example.com and summarize the plans."
- "Find recent research papers on retrieval-augmented generation and list the five most cited."
- "Go to https://example.com/careers and extract every open role with its location." (Web Agent)

The agent decides which tool to call. Search results include URLs that the agent can pass straight to Fetch.

### In a workflow

1. Add a **Web Search** node and map your query variable to **Query**.
2. Add a **Fetch Web Pages** node and map the URLs you want to read, for example from a Code node that picks `results[*].url` out of the search node's `json` output.
3. Send the fetch node's `text` output to an LLM node.

![Workflow](./_assets/workflow.png)

### Search parameters

| Parameter | Notes |
| --- | --- |
| Query | Required, up to 2000 characters. |
| Result Type | `web` (default), `news` or `research_paper`. |
| Location / Language | Two-letter country code (e.g. `US`) and language code (e.g. `en`). |
| Include / Exclude Domains | Comma-separated, e.g. `github.com,arxiv.org`. |
| Recency (minutes) | 1 to 5,256,000. Cannot be combined with dates or used for research papers. |
| After / Before Date | `YYYY-MM-DD`. Not available for research papers. |
| Published From / Until (year) | Research papers only: publication year range. |
| Page | 0 to 10. |
| Purpose | Optional note on why you are searching, used to rank results. |

### Fetch parameters

| Parameter | Notes |
| --- | --- |
| URLs | 1 to 10 `http(s)` URLs, separated by commas, spaces or new lines. |
| Output Format | `markdown` (default), `html` or `json`. |
| Purpose | Optional note on what you need from the pages. |
| Include Links / Include Image Links | Return outbound links or image URLs in the JSON output. |

If some URLs fail, Fetch returns the pages that worked and lists each failed URL with its error code (for example `page_not_found`, `bot_blocked` or `login_required`). If every URL fails, the tool raises an error so a workflow can branch on it.

## Upgrading from 0.0.x

Version 0.1.0 adds **Web Search** and **Fetch Web Pages**. The five Web Agent tools, their parameters and outputs are unchanged, and your saved API key keeps working. There are no breaking changes.

## Development

The plugin source lives in [tinyfish-io/tinyfish-web-agent-integrations](https://github.com/tinyfish-io/tinyfish-web-agent-integrations/tree/main/dify). To run it against a Dify instance in remote debug mode:

```shell
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # fill in REMOTE_INSTALL_URL and REMOTE_INSTALL_KEY from Dify's plugin page
python -m main
```

Unit tests run with `pip install pytest && python -m pytest tests` and make no network calls. The one live Search test runs only with `TINYFISH_LIVE_TEST=1` and `TINYFISH_API_KEY` set.

## Support

Open an issue in the [source repository](https://github.com/tinyfish-io/tinyfish-web-agent-integrations/issues) or email support@tinyfish.ai. TinyFish API documentation: [docs.tinyfish.ai](https://docs.tinyfish.ai/).
