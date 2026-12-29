"""TinyFish search and fetch retrievers for GPT Researcher."""

import logging
import os
from importlib.metadata import PackageNotFoundError, version
from typing import Any, Dict, List, Optional, Sequence

from gpt_researcher.retrievers.base import BaseRetriever
from tinyfish import TinyFish

logger = logging.getLogger(__name__)

_INTEGRATION_NAME = "gpt-researcher"
_PACKAGE_NAME = "gpt-researcher-tinyfish"
MAX_SEARCH_RESULTS = 10
MAX_FETCH_URLS = 10

try:
    _PACKAGE_VERSION: Optional[str] = version(_PACKAGE_NAME)
except PackageNotFoundError:
    _PACKAGE_VERSION = None


# The SDK otherwise reads TF_CLIENT_NAME from os.environ, which would tag
# every TinyFish client in the process, so tags are set on this client only.
class _TaggedTinyFish(TinyFish):
    def _build_default_headers(self) -> Dict[str, str]:
        headers = super()._build_default_headers()
        headers["X-TF-Client-Name"] = _INTEGRATION_NAME
        if _PACKAGE_VERSION:
            headers["X-TF-Client-Version"] = _PACKAGE_VERSION
        return headers


def _clean_domains(domains: Optional[Sequence[str]]) -> Optional[str]:
    """The Search API takes domain filters as one comma-separated string."""
    cleaned = [d.strip() for d in domains or [] if isinstance(d, str) and d.strip()]
    return ",".join(cleaned) or None


class TinyFishSearch(BaseRetriever):
    """Links with title and snippet from TinySearch; GPT Researcher scrapes them."""

    requires_scraping = True

    def __init__(
        self,
        query: str,
        query_domains: Optional[Sequence[str]] = None,
        headers: Optional[Dict[str, str]] = None,
        **kwargs: Any,
    ) -> None:
        self.query = query
        self.query_domains = list(query_domains or [])
        self.headers = headers or {}
        self.api_key = self.headers.get("tinyfish_api_key") or os.getenv(
            "TINYFISH_API_KEY"
        )
        self.location = os.getenv("TINYFISH_LOCATION") or None
        self.language = os.getenv("TINYFISH_LANGUAGE") or None

    def __repr__(self) -> str:
        return f"{type(self).__name__}(query={self.query!r})"

    def _client(self, timeout: float) -> Optional[TinyFish]:
        if not self.api_key:
            logger.warning(
                "TinyFish API key not found. Set TINYFISH_API_KEY; create a key at "
                "https://agent.tinyfish.ai/api-keys"
            )
            return None
        return _TaggedTinyFish(api_key=self.api_key, timeout=timeout)

    def _search(self, client: TinyFish, max_results: int) -> List[Any]:
        params: Dict[str, Any] = {
            "include_domains": _clean_domains(self.query_domains),
            "location": self.location,
            "language": self.language,
        }
        response = client.search.query(
            self.query, **{k: v for k, v in params.items() if v is not None}
        )
        results = [r for r in response.results or [] if getattr(r, "url", None)]
        return results[: min(max_results, MAX_SEARCH_RESULTS)]

    def search(self, max_results: int = 7) -> List[Dict[str, Any]]:
        if max_results <= 0:
            return []
        client = self._client(timeout=60)
        if client is None:
            return []
        with client:
            try:
                results = self._search(client, max_results)
            except Exception as e:
                logger.warning(f"TinyFish search failed: {e}")
                return []
        return [
            {"href": r.url, "title": r.title or "", "body": r.snippet or ""}
            for r in results
        ]


class TinyFishSearchFetch(TinyFishSearch):
    """TinySearch links with page text from TinyFetch, so no scraping is needed.

    A page TinyFetch cannot read comes back without ``raw_content``, and GPT
    Researcher scrapes it with its own scraper instead.
    """

    requires_scraping = False

    def _fetch(self, client: TinyFish, urls: List[str]) -> Dict[str, str]:
        pages: Dict[str, str] = {}
        try:
            fetched = client.fetch.get_contents(urls, format="markdown")
            for page in fetched.results or []:
                if isinstance(page.text, str) and page.text.strip():
                    pages[page.url] = page.text
            for error in fetched.errors or []:
                logger.info(f"TinyFish fetch could not read {error.url}: {error.error}")
        except Exception as e:
            logger.warning(f"TinyFish fetch failed, pages will be scraped: {e}")
        return pages

    def search(self, max_results: int = 7) -> List[Dict[str, Any]]:
        if max_results <= 0:
            return []
        client = self._client(timeout=150)
        if client is None:
            return []
        with client:
            try:
                results = self._search(client, min(max_results, MAX_FETCH_URLS))
            except Exception as e:
                logger.warning(f"TinyFish search failed: {e}")
                return []
            if not results:
                return []
            pages = self._fetch(client, list(dict.fromkeys(r.url for r in results)))

        items = []
        for r in results:
            item: Dict[str, Any] = {
                "href": r.url,
                "title": r.title or "",
                "body": r.snippet or "",
            }
            if r.url in pages:
                item["raw_content"] = pages[r.url]
            items.append(item)
        return items
