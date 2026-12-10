# llama-index-tools-tinyfish

[![PyPI version](https://img.shields.io/pypi/v/llama-index-tools-tinyfish)](https://pypi.org/project/llama-index-tools-tinyfish/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

LlamaIndex tools for [TinyFish](https://tinyfish.ai). `TinyFishToolSpec` gives a LlamaIndex agent three tools:

| Tool | What it does | Returns |
|---|---|---|
| `search` | Live web search with title, URL and snippet for each result. Filters for country, language, domains and dates. | `List[Document]` |
| `fetch` | Reads up to 10 pages at once in a real browser, including pages built with JavaScript, as Markdown, HTML or JSON. | `List[Document]` |
| `run_web_agent` | Takes a URL and a goal in plain language. TinyFish clicks, fills forms and pages through the site, then returns the result. | JSON string |

Each tool has an async version, which async agents such as `FunctionAgent` use automatically.

Search and Fetch are free within daily allowances. Web agent runs draw from your TinyFish wallet. See the [documentation](https://docs.tinyfish.ai/) for current usage details.

## Install

```bash
pip install llama-index-tools-tinyfish
export TINYFISH_API_KEY="your-api-key"   # https://agent.tinyfish.ai/api-keys
```

## Use with an agent

```python
import asyncio

from llama_index.core.agent.workflow import FunctionAgent
from llama_index.llms.openai import OpenAI
from llama_index.tools.tinyfish import TinyFishToolSpec

tools = TinyFishToolSpec().to_tool_list()

agent = FunctionAgent(
    tools=tools,
    llm=OpenAI(model="gpt-4.1"),
    system_prompt=(
        "Use search to find sources, fetch to read them, and run_web_agent "
        "when the answer needs clicks or form input on a site."
    ),
)


async def main() -> None:
    answer = await agent.run("What changed in the latest LlamaIndex release?")
    print(answer)


asyncio.run(main())
```

To give the agent only some of the tools:

```python
tools = TinyFishToolSpec().to_tool_list(spec_functions=[("search", "asearch")])
```

## Call the tools directly

```python
from llama_index.tools.tinyfish import TinyFishToolSpec

tinyfish = TinyFishToolSpec()

results = tinyfish.search(
    "vector database benchmarks",
    location="US",
    exclude_domains=["reddit.com"],
    after_date="2026-01-01",
)
for doc in results:
    print(doc.metadata["title"], doc.metadata["url"])

pages = tinyfish.fetch([results[0].metadata["url"]])
print(pages[0].text[:500])

print(
    tinyfish.run_web_agent(
        url="https://scrapeme.live/shop",
        goal="Return JSON with the name and price of the first 3 products",
    )
)
```

## Tool reference

### `search(query, ...)`

| Parameter | Description |
|---|---|
| `query` | The search query (required). |
| `location` | Two-letter country code, such as `"US"`. |
| `language` | Two-letter language code, such as `"en"`. |
| `include_domains` / `exclude_domains` | Lists of domains to keep or leave out. |
| `recency_minutes` | Only results published in the last N minutes. |
| `after_date` / `before_date` | Publication date bounds, `YYYY-MM-DD`. |
| `page` | Result page, `0` for the first. |

Each `Document` has the snippet as its text and `url`, `title`, `site_name`, `position` and, when known, `date` in its metadata.

### `fetch(urls, format="markdown")`

Takes 1 to 10 URLs. Each page becomes a `Document` with the page content as text and `url`, `final_url`, `title`, `description` and `published_date` in its metadata when available. A page that could not be read comes back as a `Document` that says why, with `error` in its metadata, so the agent can try another source.

### `run_web_agent(url, goal)`

Starts a browser at `url` and works until `goal` is met. Runs take from several seconds to a few minutes. Returns a JSON string with `status` (`COMPLETED`, `FAILED` or `CANCELLED`), the `result` or an `error`, and the `run_id`. Name the fields you want in the goal to get structured output.

## Options

```python
TinyFishToolSpec(
    api_key="...",      # defaults to TINYFISH_API_KEY
    timeout=600.0,      # seconds per request
    max_retries=2,      # retries on transient errors and rate limits
)
```

## Development

```bash
pip install -e . -r requirements-dev.txt
make lint
make test                                  # unit tests, no network
TINYFISH_API_KEY=... make live_test        # calls the live API
```

## Links

- [TinyFish documentation](https://docs.tinyfish.ai/)
- [Get an API key](https://agent.tinyfish.ai/api-keys)
- [LlamaIndex tools guide](https://developers.llamaindex.ai/python/framework/module_guides/deploying/agents/tools/)
