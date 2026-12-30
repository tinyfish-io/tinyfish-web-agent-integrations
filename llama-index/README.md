# LlamaIndex tools for TinyFish

[TinyFish](https://tinyfish.ai) gives AI agents the web: TinyFish Search finds pages, TinyFish Fetch reads them, and the TinyFish Web Agent acts on them. This package exposes the three as LlamaIndex tools.

| Tool | Use it for |
| --- | --- |
| `tinyfish_search` | Pages about a topic, news, or research papers. Returns ranked results with title, URL and snippet, with filters for country, language, domains, recency and result type; page text is off unless you turn it on with `fetch_page_content`. |
| `tinyfish_fetch` | The content of URLs you already have. Reads up to 10 URLs per call, including pages that need JavaScript, as clean markdown or HTML. |
| `tinyfish_web_agent` | Something done on a site: a form, a multi-step flow, or data that only appears after clicking. Give it a URL and a goal; it runs a real browser and returns JSON. |

When reading a page is enough, `tinyfish_fetch` is faster and cheaper than `tinyfish_web_agent`.

## Install

```bash
pip install llama-index-tools-tinyfish llama-index-llms-openai
```

`llama-index-llms-openai` is only for the agent example below, which also needs `OPENAI_API_KEY`; use any LlamaIndex LLM integration instead.

Get an API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=llama-index&utm_medium=integration) and set it:

```bash
export TINYFISH_API_KEY="your-api-key"
```

## Use with an agent

```python
import asyncio

from llama_index.core.agent.workflow import FunctionAgent
from llama_index.llms.openai import OpenAI
from llama_index.tools.tinyfish import TinyFishToolSpec

tinyfish = TinyFishToolSpec()  # reads TINYFISH_API_KEY

agent = FunctionAgent(
    tools=tinyfish.to_tool_list(),
    llm=OpenAI(model="gpt-4.1"),
    system_prompt="Search first, then fetch the pages you need. Cite URLs.",
)

async def main() -> None:
    response = await agent.run("What changed in the latest Python release?")
    print(response)


asyncio.run(main())
```

To give the agent only search and fetch, pick those tools:

```python
tools = [t for t in tinyfish.to_tool_list() if t.metadata.name != "tinyfish_web_agent"]
```

## Call the tools directly

```python
from llama_index.tools.tinyfish import TinyFishToolSpec

tinyfish = TinyFishToolSpec()

# Search: one Document per result (title, URL, snippet)
results = tinyfish.tinyfish_search(
    "llama-index release notes",
    include_domains=["github.com"],
    recency_minutes=7 * 24 * 60,
)
for doc in results:
    print(doc.metadata["title"], doc.metadata["url"])

# Fetch: one Document per URL (URL, title, then the page)
pages = tinyfish.tinyfish_fetch(["https://docs.llamaindex.ai/en/stable/"])
print(pages[0].text)

# Web agent: the result as JSON text
print(
    tinyfish.tinyfish_web_agent(
        url="https://www.scrapethissite.com/pages/forms/",
        goal="Search for 'Boston' and return the team names and years in the first table",
    )
)
```

Every tool has an async version (`atinyfish_search`, `atinyfish_fetch`, `atinyfish_web_agent`), which LlamaIndex agents use automatically.

## Options

`TinyFishToolSpec(api_key=None, browser_profile="lite", agent_timeout=600.0, max_page_chars=20000, fetch_page_content=None)`

- `api_key`: defaults to `TINYFISH_API_KEY`.
- `browser_profile`: `"lite"` for speed, `"stealth"` for sites with bot protection (web agent only).
- `agent_timeout`: seconds to wait for a web agent run.
- `max_page_chars`: most characters of each result's page text kept when page content is on.
- `fetch_page_content`: `None` (default) or `False` keeps page content off: the input is left out of `tinyfish_search`'s schema and description, and a value sent anyway is ignored. `True`, or a dict of fetch options sent as the Search API's `fetch` parameter (at most 256 characters of JSON), turns it on by default and the model may turn it off.

### `tinyfish_search`

| Argument | Description |
| --- | --- |
| `query` | The search query |
| `location` | Country code, e.g. `"US"`, `"DE"` |
| `language` | Language code, e.g. `"en"` |
| `include_domains` / `exclude_domains` | Lists of domains |
| `recency_minutes` | Only results from the last N minutes |
| `domain_type` | `"web"` (default), `"news"` or `"research_paper"` |
| `page` | Result page, starting at 0; up to 10 results per page |
| `fetch_page_content` | Only with `TinyFishToolSpec(fetch_page_content=True)`: `False` skips each result's page text |

Each document's text starts with the title and URL, so the agent can cite and fetch them; the metadata has `url`, `title`, `site_name`, `position` and, when known, `date`.

With page content on, each document's text continues with the page as markdown, cut to `max_page_chars` (default 20,000) and ending with `[truncated]` when cut, and the metadata adds `final_url` and, when known, `description`, `language`, `author` and `published_date`. When a page could not be read, the text says why and the metadata has `fetch_error` (the reason) and, when known, `fetch_status`:

```python
from llama_index.tools.tinyfish import TinyFishToolSpec

tinyfish = TinyFishToolSpec(fetch_page_content=True)
for doc in tinyfish.tinyfish_search("IANA example domains"):
    print(doc.metadata["url"], doc.metadata.get("fetch_error") or len(doc.text))
```

### `tinyfish_fetch`

| Argument | Description |
| --- | --- |
| `urls` | Up to 10 URLs |
| `format` | `"markdown"` (default) or `"html"` |

A URL that cannot be read comes back as a document whose text says why, with `error` in its metadata, so the agent can move on.

### `tinyfish_web_agent`

| Argument | Description |
| --- | --- |
| `url` | Where to start |
| `goal` | What to do and what to return, in plain language |
| `output_schema` | Optional JSON Schema for the result |

A run that the API reports as `FAILED` comes back as the text `TinyFish Web Agent run FAILED: <reason>`, so the agent can try another route. A request the API refuses (for example HTTP 402 or 422) raises the SDK error. The request is sent once and never retried: a timeout, a server error or a response that cannot be parsed comes back as text saying the run may have started, because sending it again could start the same run twice.

## Links

- [TinyFish docs](https://docs.tinyfish.ai)
- [TinyFish Python SDK](https://pypi.org/project/tinyfish/)
- [LlamaIndex tools](https://docs.llamaindex.ai/en/stable/module_guides/deploying/agents/tools/)
