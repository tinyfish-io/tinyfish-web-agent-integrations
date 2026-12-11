from typing import Any

from dify_plugin import ToolProvider
from dify_plugin.errors.tool import ToolProviderCredentialValidationError

from tools.base import TinyfishAPIError
from tools.search import run_search

# One small search confirms the key works. Only an answer that rejects the key
# itself (401 or 403) fails the check. A rate limit, an empty balance, a Search
# outage or a timeout says nothing against the key, so it is accepted; the
# Web Agent tools don't depend on Search being up.
_KEY_REJECTED_STATUS = {401, 403}


class TinyfishWebAgentProvider(ToolProvider):
    def _validate_credentials(self, credentials: dict[str, Any]) -> None:
        api_key = credentials.get("api_key")
        if not api_key or not isinstance(api_key, str) or not api_key.strip():
            raise ToolProviderCredentialValidationError("API key is required")
        try:
            run_search(api_key.strip(), {"query": "TinyFish"}, timeout=20.0)
        except TinyfishAPIError as error:
            if error.status_code in _KEY_REJECTED_STATUS:
                raise ToolProviderCredentialValidationError(str(error)) from None
