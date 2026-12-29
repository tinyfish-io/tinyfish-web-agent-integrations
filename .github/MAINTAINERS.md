# Maintainer notes

This file is for repository maintainers. Do not copy release-process notes into an integration package `README.md`: package READMEs are used as PyPI project descriptions.

## Python integration releases

Python integration publish workflows do not bump package versions automatically. Each workflow reads the package name and version from that integration's `pyproject.toml`, checks PyPI for that exact version, and publishes only when the version does not already exist.

To publish a new version:

1. Update the package version in the relevant `pyproject.toml`.
2. Commit the version bump with the code change.
3. Merge to `main`.
4. Let the push-to-`main` publish workflow run.

Current Python package version files:

| Integration | Package | Version file |
| --- | --- | --- |
| Google ADK | `tinyfish-adk` | `google-adk/pyproject.toml` |
| LangChain | `langchain-tinyfish` | `langchain/pyproject.toml` |
| Pydantic AI | `pydantic-ai-tinyfish` | `pydantic-ai/pyproject.toml` |
| LlamaIndex | `llama-index-tools-tinyfish` | `llama-index/pyproject.toml` |

PyPI versions are immutable. If a version has already been published, bump to a new version such as a patch release before merging.

The publish workflows use the repository `PYPI_API_TOKEN` Actions secret provisioned through `github-control`; never commit token values or package credentials.

## npm integration releases

npm publish workflows follow the same rule as the Python ones: no automatic version bumps. Each workflow reads the name and version from the package's `package.json`, checks npm for that exact version, and publishes only when it does not exist yet. Publishing uses npm Trusted Publisher (OIDC), so there is no token secret. A new package needs one manual first publish, because a trusted publisher cannot be configured on a package that does not exist yet:

1. In the package folder, run `npm ci`, the package's verify script (`npm run verify` for Convex), then `npm publish --access public`.
2. On npmjs.com, open the package's Settings → Trusted Publisher → GitHub Actions and name this repository and the package's publish workflow (for Convex, `convex-publish.yml`). If the form asks which publish methods to allow, allow `npm publish`: these workflows publish directly rather than through staged publishing.
3. Every release after that is the publish workflow, on a version bump.

| Integration | Package | Version files |
| --- | --- | --- |
| Mastra | `@tiny-fish/mastra` | `mastra/package.json` and `mastra/src/version.ts` (a test fails if they differ) |
| Convex | `@tiny-fish/convex` | `convex/package.json` and `convex/src/component/version.ts` |
| Pi | `@tiny-fish/pi` | `pi/package.json` |
| OpenClaw | `@tiny-fish/openclaw-plugin` | `openclaw/package.json` and `TINYFISH_PLUGIN_VERSION` in `openclaw/src/tinyfish-config.ts` |
| Vercel AI SDK | `@tiny-fish/ai-sdk` | `ai-sdk/package.json` and `ai-sdk/src/version.ts` |

For OpenClaw, bump both version files together; a test fails if they differ. The package is published to npm automatically on merge and mirrored on ClawHub via a separate, manual `clawhub package publish --owner tiny-fish`, so users install it with `openclaw plugins install @tiny-fish/openclaw-plugin`.

For Convex and the Vercel AI SDK, bump both version files together: `version.ts` is what the package sends as `X-TF-Client-Version`, and a test fails if the two differ. After changing anything under `convex/src/component`, run `npm run build:codegen` in `convex/` and commit the regenerated `_generated` files; CI builds from the committed copies and has no Convex deployment.

## Kiro power

`kiro/tinyfish/plugin.json`'s `description` names the TinyFish MCP tools and their required arguments on purpose. Kiro cuts a power's activation output at 30,000 characters and shows the agent only the first and last 500, and the hosted server's tool list is about 38,000, so without those names the agent guesses tool names such as `fetch`. Kiro always shows the `description` in full. When a tool used there is renamed or gains a required argument on the server, update the description and bump `version` in `kiro/tinyfish/plugin.json` and `X-TF-Client-Version` in `kiro/tinyfish/mcp.json` together; CI checks that the two versions match. The power lives in `kiro/tinyfish/`, not `kiro/`, because the Kiro IDE names an imported power after its folder (`kiro` would name the server `power-kiro-tinyfish`); Kiro CLI uses `plugin.json`'s `name`.

## Codex plugin

The repository marketplace at `.agents/plugins/marketplace.json` installs
`codex/`. Keep `codex/plugin.json`'s version and
`codex/mcp.json`'s `X-TF-Client-Version` header in sync. Codex Plugin CI checks
the package contract and installs it with a pinned Codex CLI in an isolated
home. Browser OAuth sign-in and live tool calls need a separate manual smoke
test. Merging this package does not submit or publish it to the public plugin
directory.
