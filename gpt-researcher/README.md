# gpt-researcher-tinyfish

TinyFish Search and Fetch as [GPT Researcher](https://github.com/assafelovic/gpt-researcher) retrievers.

The package registers two retrievers through GPT Researcher's `gpt_researcher.retrievers` plugin entry point, so no change to GPT Researcher is needed:

| `RETRIEVER` | What it returns |
|---|---|
| `tinyfish` | Links with title and snippet from TinyFish Search. GPT Researcher scrapes each page (`requires_scraping=True`). |
| `tinyfish_fetch` | The same links, with each page's text from TinyFish Fetch as `raw_content`, so GPT Researcher skips its own scraper (`requires_scraping=False`). A page Fetch cannot read comes back without `raw_content`, and GPT Researcher scrapes that page instead. |

## Install

Python 3.12+ and GPT Researcher 0.16.1+, in the same environment as GPT Researcher:

```bash
pip install gpt-researcher-tinyfish
export TINYFISH_API_KEY="your-tinyfish-api-key"
export RETRIEVER=tinyfish          # or tinyfish_fetch
```

Create an API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys).

Combine with a built-in retriever, for example `RETRIEVER=tinyfish,arxiv`.

```python
import asyncio

from gpt_researcher import GPTResearcher


async def main() -> None:
    researcher = GPTResearcher(query="What changed in the EU AI Act in 2026?")
    await researcher.conduct_research()
    print(await researcher.write_report())


asyncio.run(main())
```

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `TINYFISH_API_KEY` | required | Your TinyFish API key. GPT Researcher builds plugin retrievers from the query and domains only, so set this variable for research runs. |
| `TINYFISH_LOCATION` | unset | Country code for localized results, for example `US`. |
| `TINYFISH_LANGUAGE` | unset | Language code for results, for example `en`. |

Domains in `query_domains` are passed to TinyFish Search as `include_domains`. Each search returns at most 10 results.

When you construct `TinyFishSearch` or `TinyFishSearchFetch` yourself, you can pass the key as `headers={"tinyfish_api_key": "..."}`, which takes precedence over `TINYFISH_API_KEY`.

## Errors

On a missing key or a failed search, the retriever logs a warning and returns `[]`, so one failing provider does not stop a research run. If Fetch fails, `tinyfish_fetch` still returns the links and GPT Researcher scrapes them.

## Development

```bash
pip install -e . -r requirements-dev.txt
make lint
make test        # unit tests, no network
make live_test   # needs TINYFISH_API_KEY
```

## Links

- [TinyFish docs](https://docs.tinyfish.ai)
- [GPT Researcher retriever plugins](https://github.com/assafelovic/gpt-researcher/blob/main/docs/docs/gpt-researcher/search-engines/retriever-plugins.md)
