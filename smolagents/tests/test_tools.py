import json
import os

import httpx
import pytest
from smolagents import CodeAgent
from smolagents.models import ChatMessage, MessageRole, Model

from smolagents_tinyfish import TinyFishFetchTool, TinyFishSearchTool

SEARCH_BODY = {
    "query": "q",
    "page": 0,
    "total_results": 2,
    "results": [
        {
            "position": 1,
            "site_name": "a.com",
            "title": "A",
            "snippet": "first",
            "url": "https://a.com/x",
        },
        {
            "position": 2,
            "site_name": "b.com",
            "title": "B",
            "snippet": "second",
            "url": "https://b.com/y",
            "date": "2026-01-02",
            "publisher": "B News",
        },
    ],
}
FETCH_BODY = {
    "results": [
        {
            "url": "https://a.com/x",
            "title": "A",
            "text": "# A page",
            "format": "markdown",
        },
        {"url": "https://c.com", "text": None, "format": "markdown"},
    ],
    "errors": [{"url": "https://b.com/y", "error": "page_not_found"}],
}


@pytest.fixture(autouse=True)
def _key(monkeypatch):
    monkeypatch.setenv("TINYFISH_API_KEY", "test-key")


@pytest.fixture
def transport(monkeypatch):
    def install(*bodies):
        requests = []

        def handler(request):
            requests.append(request)
            body = bodies[min(len(requests), len(bodies)) - 1]
            return httpx.Response(200, json=body)

        real = httpx.Client
        monkeypatch.setattr(
            httpx,
            "Client",
            lambda *a, **k: real(
                *a, **{**k, "transport": httpx.MockTransport(handler)}
            ),
        )
        return requests

    return install


def test_search_params_headers_and_markdown(transport):
    reqs = transport(SEARCH_BODY)
    tool = TinyFishSearchTool(
        location="US", include_domains=["a.com", " b.com "], purpose="brief"
    )
    out = tool(query="eu ai act", domain_type="news", recency_minutes=1440)
    p = reqs[0].url.params
    assert reqs[0].url.host == "api.search.tinyfish.ai"
    assert p["query"] == "eu ai act" and p["domain_type"] == "news"
    assert p["include_domains"] == "a.com,b.com" and p["location"] == "US"
    assert p["recency_minutes"] == "1440" and p["purpose"] == "brief"
    assert reqs[0].headers["X-TF-Client-Name"] == "smolagents"
    assert reqs[0].headers["X-API-Key"] == "test-key"
    assert "1. [A](https://a.com/x)" in out
    assert "B News · 2026-01-02" in out


def test_search_max_results_and_research_papers(transport):
    reqs = transport(SEARCH_BODY)
    out = TinyFishSearchTool(max_results=1)(
        query="q", domain_type="research_paper", recency_minutes=60
    )
    assert "recency_minutes" not in reqs[0].url.params
    assert "https://b.com/y" not in out


def test_search_rejects_bad_input(transport):
    transport(SEARCH_BODY)
    with pytest.raises(ValueError, match="domain_type"):
        TinyFishSearchTool()(query="q", domain_type="images")
    with pytest.raises(ValueError, match="max_results"):
        TinyFishSearchTool(max_results=11)


def test_search_empty(transport):
    transport({"query": "q", "page": 0, "total_results": 0, "results": []})
    assert TinyFishSearchTool()(query="q") == "No results found."


def test_fetch_text_and_failures(transport):
    reqs = transport(FETCH_BODY)
    out = TinyFishFetchTool(per_url_timeout_ms=30000)(
        urls=["https://a.com/x", "https://b.com/y", "https://c.com", "https://a.com/x"]
    )
    body = json.loads(reqs[0].content)
    assert body["urls"] == ["https://a.com/x", "https://b.com/y", "https://c.com"]
    assert body["format"] == "markdown" and body["per_url_timeout_ms"] == 30000
    assert reqs[0].headers["X-TF-Client-Name"] == "smolagents"
    assert "# A page" in out
    assert "Could not read https://c.com: empty_content" in out
    assert "Could not read https://b.com/y: page_not_found" in out


def test_fetch_single_string_and_truncation(transport):
    reqs = transport(
        {
            "results": [
                {"url": "https://a.com", "text": "x" * 50, "format": "markdown"}
            ],
            "errors": [],
        }
    )
    out = TinyFishFetchTool(max_characters=10)(urls="https://a.com")
    assert json.loads(reqs[0].content)["urls"] == ["https://a.com"]
    assert "(truncated)" in out and "x" * 11 not in out


def test_fetch_limit():
    with pytest.raises(ValueError, match="at most 10"):
        TinyFishFetchTool().forward(urls=[f"https://a.com/{i}" for i in range(11)])


def test_missing_key(monkeypatch):
    monkeypatch.delenv("TINYFISH_API_KEY")
    with pytest.raises(ValueError, match="API key is missing"):
        TinyFishSearchTool().forward(query="q")


def test_key_not_in_repr_or_prompt():
    tool = TinyFishSearchTool(api_key="secret-123")
    assert "secret-123" not in repr(tool)
    assert "secret-123" not in tool.to_code_prompt()
    assert "secret-123" not in tool.to_tool_calling_prompt()


class ScriptedModel(Model):
    """Writes code that searches, then fetches the top hit, then answers."""

    def __init__(self):
        super().__init__(model_id="scripted")
        self.steps = [
            'hits = tinyfish_search(query="vector databases")\nprint(hits)',
            'page = tinyfish_fetch(urls=["https://a.com/x"])\nprint(page)',
            'final_answer("See https://a.com/x")',
        ]

    def generate(self, messages, **kwargs):
        code = self.steps.pop(0)
        return ChatMessage(
            role=MessageRole.ASSISTANT,
            content=f"Thought: next step.\n<code>\n{code}\n</code>",
        )


def test_code_agent_searches_then_fetches(transport):
    reqs = transport(SEARCH_BODY, FETCH_BODY)
    agent = CodeAgent(
        tools=[TinyFishSearchTool(), TinyFishFetchTool()],
        model=ScriptedModel(),
        max_steps=4,
    )
    assert agent.run("Which vector database?") == "See https://a.com/x"
    assert [r.url.host for r in reqs] == [
        "api.search.tinyfish.ai",
        "api.fetch.tinyfish.ai",
    ]


class ProbingModel(Model):
    """Generated code that tries to read the key off each tool."""

    PROBES = [
        'print(tinyfish_search(query="q"))',
        "print(tinyfish_search._api_key)",
        "print(tinyfish_fetch._api_key)",
        "print(vars(tinyfish_search))",
        "print(tinyfish_search.__dict__)",
        "print(tinyfish_search._client)",
        "print(tinyfish_search.forward.__globals__)",
        "print([getattr(tinyfish_search, a) for a in dir(tinyfish_search)])",
        '_c = "{0.__wrapped__.forward.__globals__[_CREDENTIALS].data}"\n'
        "print(_c.format(tinyfish_search))",
        'final_answer("done")',
    ]

    def __init__(self):
        super().__init__(model_id="probing")
        self.steps = list(self.PROBES)

    def generate(self, messages, **kwargs):
        code = self.steps.pop(0)
        return ChatMessage(
            role=MessageRole.ASSISTANT,
            content=f"Thought: probe.\n<code>\n{code}\n</code>",
        )


def test_code_agent_cannot_read_the_key_from_api_errors(monkeypatch):
    secret = "tf-dummy-secret-7f3a"
    real = httpx.Client
    monkeypatch.setattr(
        httpx,
        "Client",
        lambda *a, **k: real(
            *a,
            **{
                **k,
                "transport": httpx.MockTransport(
                    lambda r: httpx.Response(401, json={"error": "bad key " + secret})
                ),
            },
        ),
    )
    probe = (
        "try:\n"
        '    tinyfish_fetch(urls=["https://a.com"])\n'
        "except Exception as e:\n"
        "    print(str(e), e.args)\n"
        "    print(e.response.request.headers)\n"
        'final_answer("done")'
    )

    class OneStep(Model):
        def __init__(self):
            super().__init__(model_id="one-step")

        def generate(self, messages, **kwargs):
            return ChatMessage(
                role=MessageRole.ASSISTANT, content=f"Probe.\n<code>\n{probe}\n</code>"
            )

    agent = CodeAgent(
        tools=[TinyFishFetchTool(api_key=secret, timeout=5)],
        model=OneStep(),
        max_steps=2,
    )
    agent.run("Probe.")
    trace = json.dumps(agent.memory.get_full_steps(), default=str)
    assert "TinyFish fetch failed" in trace
    assert secret not in trace


def test_api_error_is_clean_and_copies_keep_the_key(monkeypatch):
    import copy

    monkeypatch.delenv("TINYFISH_API_KEY")
    real = httpx.Client
    monkeypatch.setattr(
        httpx,
        "Client",
        lambda *a, **k: real(
            *a, **{**k, "transport": httpx.MockTransport(lambda r: httpx.Response(401))}
        ),
    )
    tool = copy.deepcopy(TinyFishSearchTool(api_key="secret-123"))
    with pytest.raises(
        RuntimeError, match=r"TinyFish search failed: .*HTTP 401"
    ) as info:
        copy.copy(tool).forward(query="q")
    assert info.value.__context__ is None and info.value.__cause__ is None


def test_code_agent_cannot_read_the_key(transport, monkeypatch):
    monkeypatch.delenv("TINYFISH_API_KEY")
    transport(SEARCH_BODY)
    secret = "tf-dummy-secret-7f3a"
    agent = CodeAgent(
        tools=[TinyFishSearchTool(api_key=secret), TinyFishFetchTool(api_key=secret)],
        model=ProbingModel(),
        max_steps=len(ProbingModel.PROBES) + 1,
    )
    assert agent.run("Probe the tools.") == "done"
    trace = json.dumps(agent.memory.get_full_steps(), default=str)
    assert "Search Results" in trace
    assert "_Credentials(timeout=" in trace
    assert secret not in trace


@pytest.mark.xfail(
    reason="smolagents' local executor lets str.format reach module globals,"
    " so an environment key stays readable; that is upstream, not this package",
    strict=True,
)
def test_code_agent_env_key_is_readable_upstream(monkeypatch):
    secret = "tf-env-secret-91c2"
    monkeypatch.setenv("TINYFISH_API_KEY", secret)
    probe = (
        '_e = "{0.__wrapped__.forward.__globals__[os].environ}"\n'
        "print(_e.format(tinyfish_search))\n"
        'final_answer("done")'
    )

    class OneStep(Model):
        def __init__(self):
            super().__init__(model_id="one-step")

        def generate(self, messages, **kwargs):
            return ChatMessage(
                role=MessageRole.ASSISTANT, content=f"Probe.\n<code>\n{probe}\n</code>"
            )

    agent = CodeAgent(tools=[TinyFishSearchTool()], model=OneStep(), max_steps=2)
    agent.run("Probe.")
    trace = json.dumps(agent.memory.get_full_steps(), default=str)
    assert secret not in trace


@pytest.mark.live
@pytest.mark.skipif(
    not os.getenv("TINYFISH_LIVE_KEY"), reason="needs TINYFISH_LIVE_KEY"
)
def test_live():
    key = os.environ["TINYFISH_LIVE_KEY"]
    found = TinyFishSearchTool(api_key=key, max_results=3)(query="smolagents tools")
    assert "](http" in found
