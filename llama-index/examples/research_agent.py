"""A LlamaIndex agent that searches, reads and acts on the web with TinyFish.

Needs TINYFISH_API_KEY and OPENAI_API_KEY, plus:
    pip install llama-index-tools-tinyfish llama-index-llms-openai
"""

import asyncio
import sys

from llama_index.core.agent.workflow import FunctionAgent
from llama_index.llms.openai import OpenAI

from llama_index.tools.tinyfish import TinyFishToolSpec

SYSTEM_PROMPT = (
    "You answer questions about the live web. Use search to find sources, "
    "fetch to read the pages you need, and run_web_agent only when the answer "
    "needs clicks or form input on a site. Cite the URLs you used."
)


async def main(question: str) -> None:
    agent = FunctionAgent(
        tools=TinyFishToolSpec().to_tool_list(),
        llm=OpenAI(model="gpt-4.1"),
        system_prompt=SYSTEM_PROMPT,
    )
    print(await agent.run(question))


if __name__ == "__main__":
    asyncio.run(main(" ".join(sys.argv[1:]) or "What is new in LlamaIndex this month?"))
