#!/usr/bin/env python3
"""Attribution check for tinyfish-web-agent-integrations.

Fails when:
  1. A README in an integration folder links https://agent.tinyfish.ai/api-keys
     without utm_source=<slug> and utm_medium=integration.
  2. An integration folder has code or config that calls TinyFish APIs or the
     hosted MCP server, but nothing in the folder sends X-TF-Client-Name
     (or sets TF_CLIENT_NAME for the Python SDK).

Folders listed in .github/attribution-allowlist.txt are exempt from check 2
(docs-only guides and MCP client configs, where the hosted MCP server records
the client's own name). See ATTRIBUTION.md for the standard.

Usage: python3 scripts/check_attribution.py [--root .]
"""
from __future__ import annotations

import argparse
import os
import re
import sys
from urllib.parse import parse_qs, urlsplit

API_KEY_LINK = re.compile(r"https://agent\.tinyfish\.ai/api-keys(?:\?[^\s)\]<>\"'\`]*)?")
CALL_MARKERS = re.compile(
    r"agent\.tinyfish\.ai|api\.search\.tinyfish\.ai|api\.fetch\.tinyfish\.ai"
    r"|TINYFISH_API_KEY|@tiny-fish/sdk|\bfrom tinyfish\b|\bimport tinyfish\b"
)
HEADER_MARKERS = re.compile(r"X-TF-Client-Name|TF_CLIENT_NAME", re.IGNORECASE)
CODE_EXT = {".py", ".ts", ".js", ".mjs", ".cjs", ".json", ".yaml", ".yml", ".xml", ".toml"}
SKIP_NAMES = {"package.json", "package-lock.json", "tsconfig.json"}
SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "dist", "__pycache__", "_generated"}
NON_INTEGRATION_DIRS = {"docs", "makefiles", "scripts"}


def is_test(path: str) -> bool:
    parts = path.replace(os.sep, "/").split("/")
    name = parts[-1]
    return any(p in {"test", "tests", "__tests__", "e2e"} for p in parts[:-1]) or bool(
        re.search(r"(\.test\.|\.spec\.|^test_)", name)
    )


def load_allowlist(root: str) -> dict[str, str]:
    path = os.path.join(root, ".github", "attribution-allowlist.txt")
    allowed: dict[str, str] = {}
    if not os.path.exists(path):
        return allowed
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            folder, _, reason = line.partition("#")
            allowed[folder.strip().rstrip("/")] = reason.strip()
    return allowed


def read(path: str) -> str:
    try:
        with open(path, encoding="utf-8") as fh:
            return fh.read()
    except (UnicodeDecodeError, OSError):
        return ""


def link_ok(url: str) -> bool:
    qs = parse_qs(urlsplit(url).query)
    src = qs.get("utm_source", [""])[0]
    med = qs.get("utm_medium", [""])[0]
    return bool(re.fullmatch(r"[a-z0-9-]+", src)) and med == "integration"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=".")
    args = ap.parse_args()
    root = os.path.abspath(args.root)
    allow = load_allowlist(root)
    errors: list[str] = []
    checked = 0

    for folder in sorted(os.listdir(root)):
        fpath = os.path.join(root, folder)
        if not os.path.isdir(fpath) or folder.startswith(".") or folder in NON_INTEGRATION_DIRS:
            continue
        checked += 1
        calls: list[str] = []
        has_header = False
        for dirpath, dirnames, filenames in os.walk(fpath):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
            for fn in filenames:
                path = os.path.join(dirpath, fn)
                rel = os.path.relpath(path, root)
                text = read(path)
                if not text:
                    continue
                if fn.lower().startswith("readme") and fn.lower().endswith(".md"):
                    for m in API_KEY_LINK.finditer(text):
                        url = m.group(0).rstrip(".,;")
                        if not link_ok(url):
                            line = text.count("\n", 0, m.start()) + 1
                            errors.append(
                                f"{rel}:{line}: API key link lacks utm_source=<slug>&utm_medium=integration: {url}"
                            )
                ext = os.path.splitext(fn)[1].lower()
                if ext in CODE_EXT and fn not in SKIP_NAMES and not is_test(rel):
                    if CALL_MARKERS.search(text):
                        calls.append(rel)
                    if HEADER_MARKERS.search(text):
                        has_header = True
                elif ext == ".md" and HEADER_MARKERS.search(text) and "<" in text:
                    # Gateway guides that show the header inside a config snippet.
                    has_header = True
        if calls and not has_header and folder not in allow:
            errors.append(
                f"{folder}/: calls TinyFish ({', '.join(calls[:3])}) but no X-TF-Client-Name in the folder. "
                "Add the header, or add the folder to .github/attribution-allowlist.txt if it is docs-only or an MCP config."
            )

    for e in errors:
        print(f"::error::{e}" if os.environ.get("GITHUB_ACTIONS") else f"ERROR: {e}")
    print(f"Checked {checked} integration folders, {len(errors)} problem(s).")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
