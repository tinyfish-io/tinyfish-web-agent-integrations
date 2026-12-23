# tinyfish-haystack

[TinyFish](https://tinyfish.ai) web search and page reading for [Haystack](https://haystack.deepset.ai) pipelines and agents.

- `TinyFishWebSearch` searches the web, news or research papers with TinySearch and returns ranked results as Documents, plus their links.
- `TinyFishFetcher` reads up to 10 URLs with TinyFetch and returns each page's main content as markdown. Pages that need a browser are rendered in one, so JavaScript-heavy sites work. A URL that fails is listed with a reason instead of failing the run.
- `TinyFishWebSearchTool` and `TinyFishFetchTool` wrap both for Haystack agents.

Works with Haystack 2.16 and later, including 3.x.

## Install

```bash
pip install tinyfish-haystack
```

Create an API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys) and set it:

```bash
export TINYFISH_API_KEY=your-key
```

## Agent: search, then read

The agent below uses an OpenAI model, so also set `OPENAI_API_KEY`:

```bash
export OPENAI_API_KEY=your-openai-key
```

```python
from haystack.components.agents import Agent
from haystack.components.generators.chat import OpenAIChatGenerator
from haystack.dataclasses import ChatMessage
from haystack_integrations.tools.tinyfish import TinyFishFetchTool, TinyFishWebSearchTool

agent = Agent(
    chat_generator=OpenAIChatGenerator(model="gpt-5-mini"),
    tools=[TinyFishWebSearchTool(top_k=5), TinyFishFetchTool()],
)
result = agent.run(messages=[ChatMessage.from_user("Compare the main open-source vector databases. Cite sources.")])
print(result["last_message"].text)
```

The agent searches, reads the promising pages, and answers from the page text. The model passes only `query` and `urls`; anything you set on the tools, such as `search_params={"include_domains": ["example.com"]}`, stays fixed.

## Pipeline: search results into a fetcher

```python
from haystack import Pipeline
from haystack_integrations.components.fetchers.tinyfish import TinyFishFetcher
from haystack_integrations.components.websearch.tinyfish import TinyFishWebSearch

pipe = Pipeline()
pipe.add_component("search", TinyFishWebSearch(top_k=3))
pipe.add_component("fetch", TinyFishFetcher(max_characters=20000))
pipe.connect("search.links", "fetch.urls")

result = pipe.run({"search": {"query": "Haystack agents tutorial"}})
for doc in result["fetch"]["documents"]:
    print(doc.meta["url"], len(doc.content))
print(result["fetch"]["meta"]["failed_urls"])
```

## `TinyFishWebSearch`

| Parameter | Default | Notes |
|---|---|---|
| `api_key` | `TINYFISH_API_KEY` | A Haystack `Secret` |
| `top_k` | `10` | Most results returned |
| `search_params` | `None` | `purpose`, `domain_type` (`web`, `news`, `research_paper`), `location`, `language`, `include_domains` and `exclude_domains` (lists), `recency_minutes`, `after_date`, `before_date`, `pub_year_min`, `pub_year_max`, `page`. A `search_params` passed to `run` replaces this one |
| `timeout` | `60` | Seconds |

Outputs: `documents` (the snippet as content; `title`, `url`, `site_name`, `position`, and `date`, `publisher`, `authors`, `venue`, `year`, `cited_by_count` or `pdf_url` when present, in `meta`) and `links`.

Date and recency filters are dropped for `research_paper`, which takes `pub_year_min` and `pub_year_max` instead.

## `TinyFishFetcher`

| Parameter | Default | Notes |
|---|---|---|
| `api_key` | `TINYFISH_API_KEY` | A Haystack `Secret` |
| `format` | `markdown` | Or `html` |
| `max_characters` | `None` | Cut each page to this length and set `meta["truncated"]` |
| `fetch_params` | `None` | Such as `per_url_timeout_ms`, `ttl`, `links`, `image_links` |
| `timeout` | `150` | Seconds; a batch of slow pages can take over a minute |

Outputs: `documents` (page text as content; `url`, `final_url`, `title`, `description`, `language`, `author`, `published_date` in `meta`, plus `links` and `image_links` when requested through `fetch_params`) and `meta["failed_urls"]`, a list of `{url, error}` with codes such as `page_not_found`, `timeout`, `bot_blocked`, `login_required` and `empty_content`. Retrying `bot_blocked` or `login_required` unchanged won't help.

## Development

```bash
cd haystack
pip install -e . -r requirements-dev.txt
make lint
make test
TINYFISH_LIVE_KEY=... make live_test
```

Requests carry `X-TF-Client-Name: haystack`.

## Links

- [TinySearch reference](https://docs.tinyfish.ai/tinysearch)
- [TinyFetch reference](https://docs.tinyfish.ai/tinyfetch/api/fetch)
- [Docs index for agents](https://docs.tinyfish.ai/llms.txt)
