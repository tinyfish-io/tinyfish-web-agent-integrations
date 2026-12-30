# TinyFish + LangChain Deep Agents

A complete Deep Research example combining [LangChain Deep Agents](https://github.com/langchain-ai/deepagents) with [`langchain-tinyfish`](https://pypi.org/project/langchain-tinyfish/).

## Why TinyFish with Deep Agents

Deep Agents examples typically wire a search-only tool. With TinyFish, the research sub-agent gets the full live web stack through one API key:

| Tool | When the agent uses it |
|---|---|
| `TinyFishSearch` | Live ranked web search to discover sources |
| `TinyFishFetch` | Real-browser page rendering for JS-heavy sites (up to 10 URLs per call) |
| `TinyFishWebAutomation` | Multi-step browser automation for interactive tabs, forms, pagination, and structured extraction |

## Quickstart

```bash
pip install -r requirements.txt
export TINYFISH_API_KEY="your-tinyfish-api-key"
export ANTHROPIC_API_KEY="your-anthropic-api-key"

python agent.py "Compare enterprise features on three AI gateway pricing pages"
```

Get a TinyFish API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=deepagents&utm_medium=integration).

## Customizing the model

Set `DEEPAGENTS_MODEL` to any LangChain `init_chat_model` identifier (default: `anthropic:claude-sonnet-4-5-20250929`), for example:

```bash
export DEEPAGENTS_MODEL="openai:gpt-4.1"
```

## Links

- `langchain-tinyfish` on PyPI: https://pypi.org/project/langchain-tinyfish/
- TinyFish LangChain integration: [`../langchain/`](../langchain/)
- TinyFish Docs: https://docs.tinyfish.ai
