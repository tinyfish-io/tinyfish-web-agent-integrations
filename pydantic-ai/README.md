# TinyFish for Pydantic AI

[TinyFish](https://tinyfish.ai) gives AI agents the web: TinyFish Search finds pages, TinyFish Fetch reads them, and the TinyFish Web Agent acts on them. This package adds all three to a [Pydantic AI](https://ai.pydantic.dev) agent as one [capability](https://ai.pydantic.dev/capabilities/overview/): the tools plus short instructions on when to use each.

| Tool | Use it for |
| --- | --- |
| `tinyfish_search` | Pages about a topic, news, or research papers. Ranked results with title, URL, snippet and site, with filters for country, language, recency, result type and page; page text is off unless you turn it on with `fetch_page_content`. |
| `tinyfish_fetch` | The content of URLs you already have. Up to 10 URLs per call, including pages that need JavaScript, as markdown or HTML. |
| `tinyfish_web_agent` | Something done on a site: a form, a multi-step flow, or data that only appears after clicking. Give it a URL and a goal; it runs a real browser and returns JSON. |

## Install

```bash
pip install pydantic-ai-tinyfish "pydantic-ai-slim[anthropic]"
```

The `anthropic` extra is only for the examples below, which also need `ANTHROPIC_API_KEY`; install the extra for whichever model provider you use.

Get an API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=pydantic-ai&utm_medium=integration) and set it:

```bash
export TINYFISH_API_KEY="your-api-key"
```

## Use

```python
from pydantic_ai import Agent
from pydantic_ai_tinyfish import TinyFish

agent = Agent("anthropic:claude-sonnet-4-6", capabilities=[TinyFish()])

result = agent.run_sync("What changed in the latest Python release? Cite sources.")
print(result.output)
```

A research agent that only reads the web, limited to some sites:

```python
agent = Agent(
    "anthropic:claude-sonnet-4-6",
    capabilities=[
        TinyFish(
            include_web_agent=False,
            include_domains=["docs.python.org", "peps.python.org"],
        )
    ],
)
```

## Options

| Option | Default | Description |
| --- | --- | --- |
| `api_key` | `TINYFISH_API_KEY` | TinyFish API key |
| `include_web_agent` | `True` | Expose `tinyfish_web_agent`; set `False` for read-only agents |
| `max_page_chars` | `20000` | Most characters of each page passed to the model, from `tinyfish_fetch` or a search with `fetch_page_content` |
| `fetch_page_content` | `None` | Page content in `tinyfish_search`. `None` or `False`: off; the input is left out of the tool's schema and a value sent anyway is ignored. `True`, or a dict of fetch options sent as the Search API's `fetch` parameter (at most 256 characters of JSON): on by default, the model may turn it off |
| `include_domains` / `exclude_domains` | none | Fixed domain filters for every search (use one or the other) |
| `browser_profile` | `"lite"` | Web agent browser; `"stealth"` for sites with bot protection |
| `agent_timeout` | `600.0` | Seconds to wait for a web agent run |
| `guidance` | built-in | Replace the capability's instructions; `""` adds none |
| `client` | none | A ready `tinyfish.AsyncTinyFish` client for search and fetch; web agent runs use its key and base URL with `agent_timeout` and no retries |

What the tools return:

- `tinyfish_search`: a list of `{title, url, snippet, site_name, date}`. With page content on, each result also has `fetch` (the page: `text`, `title`, `final_url`, and `description`, `author`, `published_date` or `language` when known; `text` cut to `max_page_chars`), or `fetch_error` when its page could not be read.
- `tinyfish_fetch`: a list of `{url, title, text, error}`, one per URL. A page that can't be read has `text: None` and an `error` such as `page_not_found`, so the model can move on. Passing more than 10 URLs asks the model to split the call.
- `tinyfish_web_agent`: `{status, result, error}`. A failed run comes back with `status: "FAILED"` and the reason instead of raising, so the model can try another route.

If a search or fetch request fails for a reason the model can work around (network error, rate limit, server error, or input the SDK rejects, such as `page=11`), the tool raises `ModelRetry` with the reason. A bad key, no credit or no access (HTTP 401, 402, 403) raises the SDK error and ends the run, since retrying cannot help. A web agent run is never retried on its own: a timeout, a server error or a response that cannot be parsed comes back as `status: "FAILED"` with a note that the run may have started, because sending the request again would start a second run.

## Agent specs

`TinyFish` works in [agent specs](https://ai.pydantic.dev/agent-spec/); the key comes from `TINYFISH_API_KEY`. YAML specs need `pip install "pydantic-ai-slim[spec]"`.

```yaml
# agent.yaml
model: anthropic:claude-sonnet-4-6
capabilities:
  - TinyFish:
      include_web_agent: false
      exclude_domains: [pinterest.com]
```

```python
from pydantic_ai import Agent
from pydantic_ai_tinyfish import TinyFish

agent = Agent.from_file("agent.yaml", custom_capability_types=[TinyFish])
```

## Links

- [TinyFish docs](https://docs.tinyfish.ai)
- [TinyFish Python SDK](https://pypi.org/project/tinyfish/)
- [Pydantic AI capabilities](https://ai.pydantic.dev/capabilities/overview/)
