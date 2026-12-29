# smolagents-tinyfish

[TinyFish](https://tinyfish.ai) web search and page reading tools for [smolagents](https://github.com/huggingface/smolagents) agents.

- `TinyFishSearchTool` (`tinyfish_search`) searches the web, news or research papers with TinySearch and returns ranked results as markdown, with title, URL and snippet.
- `TinyFishFetchTool` (`tinyfish_fetch`) reads up to 10 URLs with TinyFetch and returns each page's main content as markdown. Pages that need a browser are rendered in one, so JavaScript-heavy sites work. A URL that fails is listed with a reason instead of failing the call.

Both work with `CodeAgent` and `ToolCallingAgent` on smolagents 1.21 and later. They run in your own process, so use `CodeAgent` with the default `executor_type="local"`. Remote executors (such as `e2b` or `docker`), `save()` and `push_to_hub()` are not supported.

smolagents' local executor is not a security sandbox: code the model writes can still reach process memory and environment variables, including `TINYFISH_API_KEY` if you set it there. Run agents that read untrusted pages with a key you can revoke, or pass it as `api_key` from a secret store rather than the environment.

## Install

```bash
pip install smolagents-tinyfish
```

Create an API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys) and set it:

```bash
export TINYFISH_API_KEY=your-key
```

The example below uses `InferenceClientModel()`, which calls Hugging Face Inference Providers, so it also needs Hugging Face authentication: set `HF_TOKEN` or run `hf auth login`. Any other smolagents model works too.

```bash
export HF_TOKEN=your-hugging-face-token
```

## Use

```python
from smolagents import CodeAgent, InferenceClientModel
from smolagents_tinyfish import TinyFishFetchTool, TinyFishSearchTool

agent = CodeAgent(
    tools=[TinyFishSearchTool(max_results=5), TinyFishFetchTool()],
    model=InferenceClientModel(),
)
agent.run("Compare the main open-source vector databases and cite sources.")
```

## `TinyFishSearchTool`

The agent passes `query` and, when useful, `domain_type` (`web`, `news`, `research_paper`) and `recency_minutes`. Recency is dropped for research papers.

| Option | Default | Notes |
|---|---|---|
| `api_key` | `TINYFISH_API_KEY` | Not stored on the tool object or shown in `repr`, prompts or errors |
| `max_results` | `10` | 1 to 10 |
| `purpose` | `None` | Why the agent searches; helps ranking |
| `location`, `language` | `None` | Country code such as `US`, language code such as `en` |
| `include_domains`, `exclude_domains` | `None` | Lists of domains |
| `timeout` | `60` | Seconds |

## `TinyFishFetchTool`

The agent passes `urls`, a list of 1 to 10. Code that calls the tool, as `CodeAgent` writes, can also pass a single URL string; `ToolCallingAgent` accepts only a list.

| Option | Default | Notes |
|---|---|---|
| `api_key` | `TINYFISH_API_KEY` | Not stored on the tool object or shown in `repr`, prompts or errors |
| `format` | `markdown` | Or `html` |
| `max_characters` | `20000` | Characters kept per page; longer pages are marked `(truncated)`. `None` keeps all |
| `per_url_timeout_ms` | `None` | A slow page fails alone with `timeout` |
| `timeout` | `150` | Seconds |

Failed URLs come back as `Could not read <url>: <code>`, with codes such as `page_not_found`, `timeout`, `bot_blocked`, `login_required` and `empty_content`. Retrying `bot_blocked` or `login_required` unchanged won't help.

If an API or network error stops a call (a bad key, a rate limit, a timeout), either tool raises `RuntimeError` naming the error type and HTTP status. The original SDK error is not chained, because it holds the request and its key header.

Both tools send `X-TF-Client-Name: smolagents`.

## Development

```bash
cd smolagents
pip install -e . -r requirements-dev.txt
make lint
make test
TINYFISH_LIVE_KEY=... make live_test
```

## Links

- [TinySearch reference](https://docs.tinyfish.ai/tinysearch)
- [TinyFetch reference](https://docs.tinyfish.ai/tinyfetch/api/fetch)
- [Docs index for agents](https://docs.tinyfish.ai/llms.txt)
