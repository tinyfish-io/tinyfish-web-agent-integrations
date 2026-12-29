"""TinyFish clients tagged with this integration's name."""

from importlib.metadata import PackageNotFoundError, version
from typing import Dict, List, Optional

from tinyfish import AsyncTinyFish, TinyFish

_INTEGRATION_NAME = "haystack"
_PACKAGE_NAME = "tinyfish-haystack"

try:
    _PACKAGE_VERSION: Optional[str] = version(_PACKAGE_NAME)
except PackageNotFoundError:
    _PACKAGE_VERSION = None


def _tag_headers(headers: Dict[str, str]) -> Dict[str, str]:
    headers["X-TF-Client-Name"] = _INTEGRATION_NAME
    if _PACKAGE_VERSION:
        headers["X-TF-Client-Version"] = _PACKAGE_VERSION
    return headers


# The SDK otherwise reads TF_CLIENT_NAME from os.environ, which would tag
# every TinyFish client in the process, so tags are set on these clients only.
class _TaggedTinyFish(TinyFish):
    def _build_default_headers(self) -> Dict[str, str]:
        return _tag_headers(super()._build_default_headers())


class _TaggedAsyncTinyFish(AsyncTinyFish):
    def _build_default_headers(self) -> Dict[str, str]:
        return _tag_headers(super()._build_default_headers())


def sync_client(api_key: str, timeout: float) -> TinyFish:
    return _TaggedTinyFish(api_key=api_key, timeout=timeout)


def async_client(api_key: str, timeout: float) -> AsyncTinyFish:
    return _TaggedAsyncTinyFish(api_key=api_key, timeout=timeout)


def join_domains(domains: Optional[List[str]]) -> Optional[str]:
    """The Search API takes domain filters as one comma-separated string."""
    if not domains:
        return None
    return ",".join(d.strip() for d in domains if d and d.strip()) or None
