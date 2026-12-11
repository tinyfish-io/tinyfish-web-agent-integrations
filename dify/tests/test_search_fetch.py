import json
import os
from pathlib import Path
from typing import Any

import httpx
import pytest
import yaml
from dify_plugin.entities.tool import ToolInvokeMessage, ToolProviderConfiguration
from dify_plugin.errors.tool import ToolProviderCredentialValidationError

from provider.tinyfish_web_agent import TinyfishWebAgentProvider
from tools import fetch as fetch_module
from tools import search as search_module
from tools.base import TinyfishAPIError
from tools.constants import FETCH_API_URL, PLUGIN_VERSION, SEARCH_API_URL
from tools.fetch import FetchTool, build_fetch_payload, format_fetch_results, parse_urls
from tools.search import SearchTool, build_search_params, format_search_results

ROOT = Path(__file__).resolve().parents[1]
API_KEY = "tf_test_key_do_not_leak"


class Recorder:
    """Stands in for httpx.get / httpx.post and records the last call."""

    def __init__(self, response: httpx.Response | Exception) -> None:
        self.response = response
        self.calls: list[dict[str, Any]] = []

    def __call__(self, url: str, **kwargs: Any) -> httpx.Response:
        self.calls.append({"url": url, **kwargs})
        if isinstance(self.response, Exception):
            raise self.response
        return self.response


def _response(
    status: int, body: Any, method: str = "GET", url: str = SEARCH_API_URL
) -> httpx.Response:
    return httpx.Response(status, json=body, request=httpx.Request(method, url))


SEARCH_BODY = {
    "query": "dify plugins",
    "page": 0,
    "total_results": 2,
    "results": [
        {
            "position": 1,
            "site_name": "docs.dify.ai",
            "title": "Plugin development",
            "snippet": "Build tools for Dify.",
            "url": "https://docs.dify.ai/plugins",
        },
        {
            "position": 2,
            "site_name": "example.com",
            "title": "News item",
            "snippet": "Something happened.",
            "url": "https://example.com/news",
            "date": "2026-12-01",
            "publisher": "Example News",
        },
    ],
}


def _messages(generator) -> tuple[list[str], list[dict]]:
    texts, jsons = [], []
    for message in generator:
        assert isinstance(message, ToolInvokeMessage)
        if message.type == ToolInvokeMessage.MessageType.TEXT:
            texts.append(message.message.text)
        elif message.type == ToolInvokeMessage.MessageType.JSON:
            jsons.append(message.message.json_object)
    return texts, jsons


# ---------------------------------------------------------------- search params


def test_search_params_map_and_clean_input() -> None:
    params = build_search_params(
        {
            "query": "  latest ai news  ",
            "location": "gb",
            "language": "EN",
            "include_domains": "bbc.co.uk, reuters.com\nft.com",
            "exclude_domains": "",
            "domain_type": "news",
            "recency_minutes": 1440.0,
            "page": 2,
            "purpose": "weekly digest",
        }
    )
    assert params == {
        "query": "latest ai news",
        "location": "GB",
        "language": "en",
        "include_domains": "bbc.co.uk,reuters.com,ft.com",
        "domain_type": "news",
        "recency_minutes": 1440,
        "page": 2,
        "purpose": "weekly digest",
    }


def test_search_params_research_paper_years() -> None:
    assert build_search_params(
        {
            "query": "rag",
            "domain_type": "research_paper",
            "pub_year_min": 2020,
            "pub_year_max": 2025.0,
        }
    ) == {
        "query": "rag",
        "domain_type": "research_paper",
        "pub_year_min": 2020,
        "pub_year_max": 2025,
    }


def test_search_params_defaults_send_only_query() -> None:
    assert build_search_params({"query": "q", "domain_type": "web", "page": 0}) == {
        "query": "q"
    }


def test_search_params_treat_zero_and_blank_as_unset() -> None:
    # What an LLM typically sends for optional fields it does not use.
    params = {
        "query": "q",
        "domain_type": "web",
        "recency_minutes": 0,
        "pub_year_min": 0,
        "pub_year_max": 0,
        "after_date": "",
        "before_date": None,
        "location": "",
        "include_domains": " ",
        "page": 0,
    }
    assert build_search_params(params) == {"query": "q"}


@pytest.mark.parametrize(
    ("params", "message"),
    [
        ({}, "query is required"),
        ({"query": "x" * 2001}, "at most 2000"),
        ({"query": "q", "page": 11}, "between 0 and 10"),
        ({"query": "q", "page": 1.5}, "whole number"),
        ({"query": "q", "recency_minutes": -5}, "between 1 and"),
        (
            {"query": "q", "recency_minutes": 60, "after_date": "2026-01-01"},
            "cannot be combined",
        ),
        ({"query": "q", "after_date": "01/02/2026"}, "YYYY-MM-DD"),
        ({"query": "q", "after_date": "2026-02-30"}, "not a valid date"),
        (
            {"query": "q", "after_date": "2026-05-01", "before_date": "2026-01-01"},
            "on or before",
        ),
        (
            {"query": "q", "domain_type": "research_paper", "after_date": "2026-01-01"},
            "not supported",
        ),
        (
            {"query": "q", "domain_type": "research_paper", "recency_minutes": 60},
            "not supported",
        ),
        (
            {"query": "q", "pub_year_min": 2020},
            "only apply when domain_type is research_paper",
        ),
        (
            {
                "query": "q",
                "domain_type": "research_paper",
                "pub_year_min": 2024,
                "pub_year_max": 2020,
            },
            "less than or equal",
        ),
        ({"query": "q", "domain_type": "images"}, "domain_type must be one of"),
        (
            {"query": "q", "include_domains": "a" * 600, "exclude_domains": "b" * 600},
            "1000 characters",
        ),
    ],
)
def test_search_params_reject_invalid_input(params: dict, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        build_search_params(params)


# ---------------------------------------------------------------- search tool


def test_search_tool_calls_api_and_returns_text_and_json(monkeypatch) -> None:
    recorder = Recorder(_response(200, SEARCH_BODY))
    monkeypatch.setattr(search_module.httpx, "get", recorder)

    tool = SearchTool.from_credentials({"api_key": API_KEY})
    texts, jsons = _messages(
        tool.invoke({"query": "dify plugins", "domain_type": "news"})
    )

    call = recorder.calls[0]
    assert call["url"] == SEARCH_API_URL
    assert call["params"] == {"query": "dify plugins", "domain_type": "news"}
    assert call["headers"]["X-API-Key"] == API_KEY
    assert call["headers"]["X-TF-Client-Name"] == "dify"
    assert call["headers"]["X-TF-Client-Version"] == PLUGIN_VERSION
    assert call["timeout"] > 0

    assert jsons == [SEARCH_BODY]
    assert len(texts) == 1
    assert "1. [Plugin development](https://docs.dify.ai/plugins)" in texts[0]
    assert "Example News | 2026-12-01" in texts[0]


def test_search_tool_no_results() -> None:
    assert (
        format_search_results({"query": "zzz", "results": []})
        == 'No results found for "zzz".'
    )


def test_search_research_paper_formatting() -> None:
    text = format_search_results(
        {
            "query": "rag",
            "page": 0,
            "results": [
                {
                    "position": 1,
                    "title": "RAG paper",
                    "url": "https://arxiv.org/abs/1",
                    "snippet": "Abstract",
                    "site_name": "arxiv.org",
                    "authors": ["A. Author", "B. Author"],
                    "venue": "NeurIPS",
                    "year": 2020,
                    "pdf_url": "https://arxiv.org/pdf/1",
                }
            ],
        }
    )
    assert "A. Author, B. Author | arxiv.org | NeurIPS | 2020" in text
    assert "PDF: https://arxiv.org/pdf/1" in text


@pytest.mark.parametrize(
    ("status", "body", "expected"),
    [
        (401, {"error": {"code": "UNAUTHORIZED", "message": "bad key"}}, "HTTP 401"),
        (429, {"error": {"code": "RATE_LIMITED", "message": "slow down"}}, "HTTP 429"),
        (
            400,
            {
                "error": {"code": "INVALID_REQUEST", "message": "page too large"},
                "request_id": "req_1",
            },
            "TinyFish API error (HTTP 400) INVALID_REQUEST: page too large (request_id: req_1)",
        ),
        (500, "upstream down", "TinyFish API error (HTTP 500)"),
    ],
)
def test_search_http_errors_are_readable_and_keyless(
    monkeypatch, status, body, expected
) -> None:
    monkeypatch.setattr(search_module.httpx, "get", Recorder(_response(status, body)))
    tool = SearchTool.from_credentials({"api_key": API_KEY})
    with pytest.raises(TinyfishAPIError) as caught:
        list(tool.invoke({"query": "q"}))
    assert expected in str(caught.value)
    assert caught.value.status_code == status
    assert API_KEY not in str(caught.value)


def test_search_timeout_and_network_errors(monkeypatch) -> None:
    monkeypatch.setattr(search_module.httpx, "get", Recorder(httpx.ReadTimeout("slow")))
    with pytest.raises(TinyfishAPIError, match="timed out"):
        list(SearchTool.from_credentials({"api_key": API_KEY}).invoke({"query": "q"}))

    monkeypatch.setattr(search_module.httpx, "get", Recorder(httpx.ConnectError("dns")))
    with pytest.raises(
        TinyfishAPIError, match="Could not reach TinyFish Search: ConnectError"
    ):
        list(SearchTool.from_credentials({"api_key": API_KEY}).invoke({"query": "q"}))


# ---------------------------------------------------------------- credentials


def test_credentials_validated_with_one_search(monkeypatch) -> None:
    recorder = Recorder(_response(200, SEARCH_BODY))
    monkeypatch.setattr(search_module.httpx, "get", recorder)
    TinyfishWebAgentProvider().validate_credentials({"api_key": f"  {API_KEY} "})
    assert len(recorder.calls) == 1
    assert recorder.calls[0]["headers"]["X-API-Key"] == API_KEY


@pytest.mark.parametrize("status", [401, 403])
def test_credentials_rejected_when_the_key_is_refused(monkeypatch, status) -> None:
    monkeypatch.setattr(
        search_module.httpx,
        "get",
        Recorder(_response(status, {"error": {"message": "no"}})),
    )
    with pytest.raises(ToolProviderCredentialValidationError) as caught:
        TinyfishWebAgentProvider().validate_credentials({"api_key": API_KEY})
    assert API_KEY not in str(caught.value)


@pytest.mark.parametrize("status", [402, 429, 500, 503])
def test_credentials_accepted_when_error_is_not_about_the_key(
    monkeypatch, status
) -> None:
    monkeypatch.setattr(
        search_module.httpx,
        "get",
        Recorder(_response(status, {"error": {"message": "later"}})),
    )
    TinyfishWebAgentProvider().validate_credentials({"api_key": API_KEY})


@pytest.mark.parametrize(
    "error",
    [httpx.ReadTimeout("slow"), httpx.ConnectError("down")],
)
def test_credentials_accepted_when_search_is_unreachable(monkeypatch, error) -> None:
    def fail(*args, **kwargs):
        raise error

    monkeypatch.setattr(search_module.httpx, "get", fail)
    TinyfishWebAgentProvider().validate_credentials({"api_key": API_KEY})


@pytest.mark.parametrize("value", [None, "", "   ", 123])
def test_credentials_require_a_key(value) -> None:
    with pytest.raises(
        ToolProviderCredentialValidationError, match="API key is required"
    ):
        TinyfishWebAgentProvider().validate_credentials({"api_key": value})


# ---------------------------------------------------------------- fetch


def test_parse_urls_splits_and_dedupes() -> None:
    assert parse_urls(
        "https://a.com, https://b.com\nhttps://a.com  http://c.com/x?y=1"
    ) == [
        "https://a.com",
        "https://b.com",
        "http://c.com/x?y=1",
    ]


def test_parse_urls_keeps_commas_inside_urls() -> None:
    assert parse_urls(
        "https://example.com/a?ids=1,2,https://en.wikipedia.org/wiki/Washington,_D.C.\n"
        "https://b.com,\nhttps://c.com/x,y HTTPS://D.com"
    ) == [
        "https://example.com/a?ids=1,2",
        "https://en.wikipedia.org/wiki/Washington,_D.C.",
        "https://b.com",
        "https://c.com/x,y",
        "HTTPS://D.com",
    ]


@pytest.mark.parametrize(
    ("value", "message"),
    [
        ("", "urls is required"),
        ("ftp://example.com", "Not a valid http"),
        ("example.com", "Not a valid http"),
        (" ".join(f"https://e.com/{i}" for i in range(11)), "at most 10 URLs"),
    ],
)
def test_parse_urls_rejects_bad_input(value, message) -> None:
    with pytest.raises(ValueError, match=message):
        parse_urls(value)


def test_fetch_payload_defaults_and_options() -> None:
    assert build_fetch_payload({"urls": "https://a.com"}) == {
        "urls": ["https://a.com"],
        "format": "markdown",
    }
    assert build_fetch_payload(
        {
            "urls": "https://a.com",
            "format": "JSON",
            "purpose": "pricing",
            "links": True,
            "image_links": "true",
        }
    ) == {
        "urls": ["https://a.com"],
        "format": "json",
        "purpose": "pricing",
        "links": True,
        "image_links": True,
    }
    with pytest.raises(ValueError, match="format must be one of"):
        build_fetch_payload({"urls": "https://a.com", "format": "pdf"})


FETCH_BODY = {
    "results": [
        {
            "url": "https://example.com",
            "final_url": "https://example.com/",
            "title": "Example Domain",
            "description": None,
            "language": "en",
            "format": "markdown",
            "text": "# Example Domain\n\nThis domain is for use in examples.",
            "author": None,
            "published_date": None,
        }
    ],
    "errors": [
        {"url": "https://example.com/missing", "error": "page_not_found", "status": 404}
    ],
    "request_id": "req_42",
}


def test_fetch_tool_posts_payload_and_reports_partial_errors(monkeypatch) -> None:
    recorder = Recorder(_response(200, FETCH_BODY, "POST", FETCH_API_URL))
    monkeypatch.setattr(fetch_module.httpx, "post", recorder)

    tool = FetchTool.from_credentials({"api_key": API_KEY})
    texts, jsons = _messages(
        tool.invoke({"urls": "https://example.com\nhttps://example.com/missing"})
    )

    call = recorder.calls[0]
    assert call["url"] == FETCH_API_URL
    assert call["json"] == {
        "urls": ["https://example.com", "https://example.com/missing"],
        "format": "markdown",
    }
    assert call["headers"]["X-API-Key"] == API_KEY
    assert 0 < call["timeout"] < 120

    assert jsons == [FETCH_BODY]
    text = texts[0]
    assert "## Example Domain\nURL: https://example.com/" in text
    assert "This domain is for use in examples." in text
    assert "- https://example.com/missing: page_not_found (HTTP 404)" in text
    assert "request_id: req_42" in text


def test_fetch_formats_live_response_shape() -> None:
    # Trimmed copy of a real TinyFish Fetch response (via the TinyFish MCP fetch tool, 2026-12-09).
    live = {
        "results": [
            {
                "url": "https://example.com",
                "final_url": "https://example.com",
                "title": "Example Domain",
                "description": None,
                "language": "en",
                "text": "This domain is for use in documentation examples without needing permission.",
                "author": None,
                "published_date": None,
                "latency_ms": 247.68,
                "format": "markdown",
            },
            {
                "url": "https://docs.tinyfish.ai/tinysearch/api/search.md",
                "final_url": "https://docs.tinyfish.ai/tinysearch/api/search.md",
                "title": None,
                "description": None,
                "language": None,
                "text": "# TinySearch Reference — Search",
                "author": None,
                "published_date": None,
                "latency_ms": 1434.59,
                "format": "markdown",
            },
        ],
        "errors": [
            {
                "url": "https://example.com/this-page-does-not-exist-404",
                "error": "page_not_found",
                "status": 404,
            }
        ],
    }
    text = format_fetch_results(live)
    assert "## Example Domain\nURL: https://example.com" in text
    assert (
        "## https://docs.tinyfish.ai/tinysearch/api/search.md" in text
    )  # title is null: fall back to URL
    assert (
        "- https://example.com/this-page-does-not-exist-404: page_not_found (HTTP 404)"
        in text
    )
    assert "request_id" not in text


def test_fetch_json_format_renders_object_text() -> None:
    body = {
        "results": [
            {
                "url": "https://a.com",
                "title": "A",
                "text": {"type": "doc", "children": []},
            }
        ],
        "errors": [],
    }
    text = format_fetch_results(body)
    assert json.dumps({"type": "doc", "children": []}, indent=2) in text


def test_fetch_raises_when_every_url_failed(monkeypatch) -> None:
    body = {
        "results": [],
        "errors": [{"url": "https://a.com", "error": "bot_blocked"}],
        "request_id": "r",
    }
    monkeypatch.setattr(
        fetch_module.httpx,
        "post",
        Recorder(_response(200, body, "POST", FETCH_API_URL)),
    )
    with pytest.raises(
        TinyfishAPIError, match="could not fetch any URL: https://a.com: bot_blocked"
    ):
        list(
            FetchTool.from_credentials({"api_key": API_KEY}).invoke(
                {"urls": "https://a.com"}
            )
        )


def test_fetch_http_error_is_keyless(monkeypatch) -> None:
    body = {
        "error": {"code": "INSUFFICIENT_CREDITS", "message": "No balance"},
        "request_id": "r9",
    }
    monkeypatch.setattr(
        fetch_module.httpx,
        "post",
        Recorder(_response(402, body, "POST", FETCH_API_URL)),
    )
    with pytest.raises(TinyfishAPIError) as caught:
        list(
            FetchTool.from_credentials({"api_key": API_KEY}).invoke(
                {"urls": "https://a.com"}
            )
        )
    assert "HTTP 402" in str(caught.value) and "INSUFFICIENT_CREDITS" in str(
        caught.value
    )
    assert API_KEY not in str(caught.value)


# ---------------------------------------------------------------- declarations


def test_provider_declaration_loads_with_sdk(monkeypatch) -> None:
    monkeypatch.chdir(
        ROOT
    )  # the SDK resolves tool yaml paths relative to the plugin root
    data = yaml.safe_load(
        (ROOT / "provider/tinyfish_web_agent.yaml").read_text(encoding="utf-8")
    )
    config = ToolProviderConfiguration(**data)
    names = [tool.identity.name for tool in config.tools]
    assert names == [
        "tinyfish_search",
        "tinyfish_fetch",
        "run_sse",
        "run_sync",
        "run_async",
        "get_run",
        "list_runs",
    ]
    for tool in config.tools:
        for lang in ("en_US", "zh_Hans", "ja_JP", "pt_BR"):
            assert tool.identity.label.model_dump(by_alias=True)[lang]
            assert tool.description.human.model_dump(by_alias=True)[lang]
        for parameter in tool.parameters:
            assert parameter.human_description.en_us
        assert (ROOT / tool.extra.python.source).is_file()


def test_manifest_identity_unchanged_for_update() -> None:
    manifest = yaml.safe_load((ROOT / "manifest.yaml").read_text(encoding="utf-8"))
    assert manifest["author"] == "tinyfish"
    assert manifest["name"] == "tinyfish-web-agent"
    assert manifest["privacy"] == "PRIVACY.md" and (ROOT / "PRIVACY.md").is_file()
    assert (ROOT / "_assets" / manifest["icon"]).is_file()
    assert set(manifest["network"]["domains"]) == {
        "api.search.tinyfish.ai",
        "api.fetch.tinyfish.ai",
        "agent.tinyfish.ai",
    }


@pytest.mark.skipif(
    os.environ.get("TINYFISH_LIVE_TEST") != "1" or not os.environ.get("TINYFISH_API_KEY"),
    reason="live test: set TINYFISH_LIVE_TEST=1 and TINYFISH_API_KEY",
)
def test_live_search() -> None:
    tool = SearchTool.from_credentials({"api_key": os.environ["TINYFISH_API_KEY"]})
    texts, jsons = _messages(
        tool.invoke({"query": "Dify plugin marketplace", "domain_type": "web"})
    )
    assert jsons[0]["results"], "live search returned no results"
    assert jsons[0]["results"][0]["url"].startswith("http")
    assert texts[0].startswith('Search results for "Dify plugin marketplace"')
