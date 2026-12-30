# openai-agents-tinyfish

[TinyFish](https://tinyfish.ai) web search and page reading tools for the [OpenAI Agents SDK](https://github.com/openai/openai-agents-python).

- `tinyfish_search()` makes a `tinyfish_search` tool: TinySearch over the web, news or research papers, returning ranked results as markdown with title, URL and snippet.
- `tinyfish_fetch()` makes a `tinyfish_fetch` tool: TinyFetch reads up to 10 URLs and returns each page's main content as markdown. Pages that need a browser are rendered in one, so JavaScript-heavy sites work. A URL that fails is listed with a reason instead of failing the call.

Both are ordinary `FunctionTool`s with strict schemas, so they work with any model the SDK supports, through `Runner.run`, streaming, handoffs and agents-as-tools.

## Install

```bash
pip install openai-agents-tinyfish
```

Create an API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=openai-agents&utm_medium=integration) and set it:

```bash
export TINYFISH_API_KEY=your-key
```

The example below uses the SDK's default model provider, OpenAI, so it also needs an OpenAI key:

```bash
export OPENAI_API_KEY=your-openai-key
```

To use another model instead, pass `model=` to `Agent` (see [Models](https://github.com/openai/openai-agents-python/blob/main/docs/models/index.md) in the SDK docs).

## Use

```python
import asyncio

from agents import Agent, Runner
from openai_agents_tinyfish import tinyfish_fetch, tinyfish_search

agent = Agent(
    name="Researcher",
    instructions="Search first, read the pages you cite, and link exact URLs.",
    tools=[tinyfish_search(max_results=5), tinyfish_fetch()],
)


async def main() -> None:
    result = await Runner.run(
        agent, "Compare the main open-source vector databases and cite sources."
    )
    print(result.final_output)


asyncio.run(main())
```

## `tinyfish_search()`

The model passes `query` and, when useful, `domain_type` (`web`, `news`, `research_paper`) and `recency_minutes`. Recency is dropped for research papers. Everything below is set in code and the model can't change it.

| Option | Default | Notes |
|---|---|---|
| `api_key` | `TINYFISH_API_KEY` | Read when the tool is called |
| `max_results` | `10` | 1 to 10 |
| `purpose` | `None` | Why the agent searches; helps ranking |
| `location`, `language` | `None` | Country code such as `US`, language code such as `en` |
| `include_domains`, `exclude_domains` | `None` | Lists of domains |
| `timeout` | `60` | Seconds |
| `name` | `tinyfish_search` | Tool name the model sees |

## `tinyfish_fetch()`

The model passes `urls` (1 to 10).

| Option | Default | Notes |
|---|---|---|
| `api_key` | `TINYFISH_API_KEY` | |
| `format` | `markdown` | Or `html` |
| `max_characters` | `20000` | Characters kept per page; longer pages are marked `(truncated)`. `None` keeps all |
| `per_url_timeout_ms` | `None` | A slow page fails alone with `timeout` |
| `timeout` | `150` | Seconds |
| `name` | `tinyfish_fetch` | Tool name the model sees |

Failed URLs come back as `Could not read <url>: <code>`, with codes such as `page_not_found`, `timeout`, `bot_blocked`, `login_required` and `empty_content`. Retrying `bot_blocked` or `login_required` unchanged won't help. Other errors, such as a missing key, reach the model as `TinyFish error: <reason>` instead of the SDK's generic message.

Both tools send `X-TF-Client-Name: openai-agents`.

## Development

```bash
cd openai-agents
pip install -e . -r requirements-dev.txt
make lint
make test
TINYFISH_LIVE_KEY=... make live_test
```

## Links

- [TinySearch reference](https://docs.tinyfish.ai/tinysearch)
- [TinyFetch reference](https://docs.tinyfish.ai/tinyfetch/api/fetch)
- [Docs index for agents](https://docs.tinyfish.ai/llms.txt)
