#!/usr/bin/env bash
# Live demo on a machine with normal network access.
# Needs: openclaw >= 2026.12.6 on PATH, TINYFISH_API_KEY exported, jq.
# Optional first argument: a local .tgz from `npm pack` (default: install from npm).
set -euo pipefail
: "${TINYFISH_API_KEY:?export TINYFISH_API_KEY first}"
SPEC="${1:+npm-pack:$1}"
openclaw plugins install "${SPEC:-npm:@tiny-fish/openclaw-plugin}" --force --accept-capabilities
openclaw config set tools.web.search.provider tinyfish
openclaw config set tools.web.fetch.provider tinyfish
openclaw config set plugins.entries.tinyfish.config.webSearch.apiKey \
  '{"source":"env","provider":"default","id":"TINYFISH_API_KEY"}' --strict-json

echo "== web search"
openclaw infer web search --query "OpenClaw plugin SDK" --limit 5 --json \
  | jq -r '.outputs[0].result.results[] | "- \(.url)"'

echo "== web fetch through TinyFish (JavaScript app)"
openclaw infer web fetch --url https://excalidraw.com/ --provider tinyfish --json \
  | jq -r '.outputs[0].result | "provider=tinyfish rawLength=\(.rawLength)\n\(.text[0:400])"'

echo "== web_fetch as the agent calls it (direct first, TinyFish on failure)"
openclaw infer web fetch --url https://excalidraw.com/ --json \
  | jq -r '.outputs[0].result | "provider=\(.externalContent.provider // "direct") extractor=\(.extractor) rawLength=\(.rawLength)"'
