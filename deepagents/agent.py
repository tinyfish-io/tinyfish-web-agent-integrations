"""Deep Research Agent powered by LangChain Deep Agents and TinyFish.

Demonstrates replacing basic search snippets with TinyFish's full web stack:
- TinyFishSearch: live ranked web search
- TinyFishFetch: real-browser page rendering for JS-heavy pages (markdown/HTML/JSON)
- TinyFishWebAutomation: multi-step browser agent for interactive flows (forms, pagination, extraction)

Setup:
    pip install deepagents langchain-tinyfish langchain-anthropic
    export TINYFISH_API_KEY="your-tinyfish-api-key"
    export ANTHROPIC_API_KEY="your-anthropic-api-key"

Run:
    python agent.py "Compare enterprise pricing pages for three cloud AI gateways"
"""

from __future__ import annotations

import os
import sys
from datetime import datetime

from deepagents import create_deep_agent
from langchain.chat_models import init_chat_model
from langchain_tinyfish import (
    TinyFishFetch,
    TinyFishSearch,
    TinyFishWebAutomation,
)

RESEARCHER_PROMPT = """You are a web research specialist. Today's date is {date}.

Choose the lightest TinyFish tool that completes the step:
1. Use TinyFishSearch to discover relevant sources and URLs.
2. Use TinyFishFetch to read full page content in clean markdown (handles JS-rendered pages).
3. Use TinyFishWebAutomation only when a site requires interaction (clicking tabs, pagination, forms, or multi-step navigation).

Always cite exact URLs for every claim and return concise, structured findings.
"""

ORCHESTRATOR_PROMPT = """You are a lead research analyst coordinating a deep research workflow.
Break complex questions into focused sub-topics, delegate web lookups to the web-researcher sub-agent,
and synthesize a clear, source-backed final report with inline URLs.
"""


def build_agent(model_name: str | None = None):
    """Create a Deep Agents research agent wired to TinyFish Search, Fetch, and Web Automation."""
    if not os.environ.get("TINYFISH_API_KEY"):
        raise RuntimeError(
            "TINYFISH_API_KEY is not set. Get an API key at https://agent.tinyfish.ai/api-keys?utm_source=deepagents&utm_medium=integration"
        )

    today = datetime.now().strftime("%Y-%m-%d")
    tinyfish_tools = [
        TinyFishSearch(),
        TinyFishFetch(),
        TinyFishWebAutomation(),
    ]

    research_subagent = {
        "name": "web-researcher",
        "description": (
            "Searches the live web, fetches JS-rendered pages, and runs interactive browser "
            "automation via TinyFish. Delegate one focused research sub-topic at a time."
        ),
        "system_prompt": RESEARCHER_PROMPT.format(date=today),
        "tools": tinyfish_tools,
    }

    model = init_chat_model(
        model=model_name or os.environ.get("DEEPAGENTS_MODEL", "anthropic:claude-sonnet-4-5-20250929"),
        temperature=0.0,
    )

    return create_deep_agent(
        model=model,
        tools=tinyfish_tools,
        system_prompt=ORCHESTRATOR_PROMPT,
        subagents=[research_subagent],
    )


def main() -> None:
    query = (
        " ".join(sys.argv[1:]).strip()
        if len(sys.argv) > 1
        else "What are the main capabilities of TinyFish's Search, Fetch, and Web Agent APIs?"
    )
    agent = build_agent()
    result = agent.invoke({"messages": [{"role": "user", "content": query}]})
    messages = result.get("messages", [])
    if messages:
        print(messages[-1].content)
    else:
        print(result)


if __name__ == "__main__":
    main()
