# Changelog

All user-visible changes are documented here. Versions follow Semantic Versioning.

## [1.2.1] - 2026-12-03

- Git is now optional. Airforce Code starts, runs tasks and works normally on machines without Git (previously it exited with `Cannot execute git: spawn git ENOENT`, which was common on Windows). Without Git, the Git tools are not offered to the model, `/git`, `/diff`, `/branch`, `/commit` and `/review` explain how to enable them, and the workspace card, `/status` and `airforce doctor` show "Git not installed".
- Report a missing executable as `[COMMAND_NOT_FOUND]` with a plain explanation instead of a raw `spawn ENOENT` error.
- Security: update `cross-spawn` to 7.1.2 to fix a critical command-injection advisory affecting batch files on Windows (GHSA-ghv9-86vm-4v8m). This advisory blocked the 1.2.0 publish, so 1.2.1 is the first release that contains the 1.2.0 changes.
- `/status` shows `$0.00` instead of "price unavailable" for a session with no usage yet.

## [1.2.0] - 2026-11-28

### Pricing and models

- Use the live, billed api.airforce price table (`customer_price_table`) for cost estimates instead of the advertised list price, which can be lower than what is actually charged.
- Support context-tiered prices, cache-read and cache-write rates, and per-request fees; show savings against the upstream vendor's official price.
- Recognize free-tier models: a new `plan` setting (`free` or `paid`, also `AIRFORCE_PLAN`) makes free-tier models cost $0 and limits the picker to models the Free plan can use. Setup asks for the plan, and `/plan` switches it at any time.
- Request token usage on OpenAI-compatible streams (`stream_options.include_usage`). Before this, streamed sessions never recorded usage or cost.
- Count cached prompt tokens from both OpenAI-compatible and Anthropic-compatible usage reports, and keep only the final usage report when a gateway repeats cumulative usage.
- Cap `max_tokens` to each model's published output limit to avoid rejected requests.
- Hide image, audio and video models from chat model selection, and refuse to start a coding session on a non-chat model.
- Skip individual malformed catalog entries instead of failing model discovery entirely.

### Model picker

- New picker rows show health (● operational, ◐ degraded, ○ outage), a FREE badge, and live input/output prices per million tokens.
- Type `free`, `paid`, `tools`, `vision`, `reasoning` or `online` to filter, and `cheap` to sort by price. `/model free` opens the picker with free models only.
- Healthy and free models rank first after current and recent models.
- `airforce models` prints a readable table; `--free` lists free-tier models only and `--json` keeps the full metadata.
- An interactive launch whose saved model is no longer offered asks for a replacement instead of exiting.

### Terminal UI

- Multi-line pastes stay in the input box (bracketed paste) instead of submitting each line.
- Added readline-style editing: Ctrl+A/E, Ctrl+W, Ctrl+K, Ctrl+D, and Alt/Ctrl+←/→ word movement. Ctrl+L redraws the prompt header.
- Ctrl+C on an empty prompt now asks for a second press before exiting.
- `/help` groups commands by purpose and lists keyboard shortcuts.
- `/sessions`, `/tools`, `/history`, `/context`, `/files`, `/hooks`, `/mcp`, `/doctor` and `/config` inspection render readable tables and checklists instead of raw JSON.
- New `/cost` command; each request ends with a summary line showing duration, tokens, request cost and session cost.
- The workspace card, prompt footer and `/status` show the model's price, free-tier badge and plan.
- Tool results use colored ✓/✗ markers; cancelling a picker returns to the prompt quietly.
- Fixed a stale "Writing response" spinner line left behind after assistant replies.

### Fixes

- Show the provider's structured error message for failed HTTP requests and stream errors, with plan-aware guidance for 402, 403 and 429. Raw, unstructured error bodies are still never shown.
- Retry HTTP 500 responses like other transient server errors.
- Choosing a model on first launch no longer writes environment, flag or project overrides into the user config.
- Replaying conversation history to Anthropic-compatible endpoints no longer crashes on tool arguments that are not valid JSON.
- `/config` uses pickers for the permission mode and plan, so invalid values can no longer be saved.

### Release

- Point package repository metadata at `pupska/Airforce_Code`, the repository that now builds and publishes the package, so npm provenance verification matches.
- The publish workflow now checks the tag, changelog and repository metadata, runs the full verification suite and dependency audit, then publishes with provenance.

### Security

- Update dependencies to resolve published advisories in `zod` (memory exhaustion on oversized collections), and in `proxy-addr`, `fast-uri`, `hono`, `qs` and `ip-address` pulled in by the MCP SDK. The minimum `zod` version is now 4.6.6.

## [1.1.4] - 2026-09-13

- Continue multi-step tasks automatically when a model reaches its output-token limit.
- Discard truncated tool calls instead of executing incomplete arguments, then ask the model to resume with smaller focused edits.
- Apply the same output-limit recovery to OpenAI-compatible and Anthropic-compatible streams.

## [1.1.3] - 2026-09-13

- Keep completed first-run onboarding completed across launches; missing or expired credentials now open the focused authentication flow instead of restarting setup.
- Let interactive launches recover a missing model through the model picker without repeating onboarding.
- Make temporary-workspace tests compare canonical paths on macOS and Windows so the full CI matrix validates the same security behavior.
- Update official GitHub Actions to their Node 24-based releases, normalize text files to LF across platforms, and apply POSIX permission-bit assertions only on POSIX systems.

## [1.1.2] - 2026-09-13

- Show request phases, streamed command output and assistant Markdown lines as work happens.
- Detect stalled API response streams and report stable `STREAM_TIMEOUT` or `API_TIMEOUT` errors.
- Recover session locks left behind by terminated Airforce processes while preserving live-process locks.
- Add repository metadata required for NPM trusted-publishing provenance verification.

## [0.1.1] - 2026-09-13

Release candidate.

- Add explicit default api.airforce or custom endpoint setup, with OAuth restricted to the default service.
- Complete terminal status dashboard and Markdown rendering improvements.

## [0.1.0] - 2026-09-13

Initial, unpublished implementation.

- Add configurable api.airforce provider adapters, live model discovery and terminal onboarding.
- Add native OAuth login/logout using the registered public client, PKCE S256, validated loopback callbacks, expiry handling and revocation.
- Add one-time Airforce Code onboarding, per-directory consent, a branded workspace, and trust management commands.
- Add live searchable slash-command completion and improve searchable model selection.
- Add Escape request cancellation, a terminal-sized scrolling command palette, and visible error codes.
- Rename the NPM package to `airforce-code` while retaining `airforce` and `airforce-code` executables.
- Refine the responsive Airforce Code wordmark and framed prompt, and add a timed activity indicator that follows agent and tool events.
- Add focused `auth` and `/auth` flows for validated API-key replacement and OAuth reauthentication without repeating first-run setup.
- Add searchable project-scoped session resume, durable token totals, model-picker pricing, and running estimated session cost from provider usage.
- Replace `/status` JSON with a compact project, model, context, cost, and Git dashboard; render streamed GFM with terminal typography, tables, links, task lists, and syntax-highlighted code fences.
- Add a multi-step tool agent, headless JSON/JSONL interface, sessions and context compaction.
- Add guarded repository tools, optimistic patches, edit journal, undo/redo, command approvals and Git ownership checks.
- Add instruction-file compatibility and application-enforced question-first mode.
- Add approved stdio MCP, tool hooks and a dedicated PNG generation capability.
- Add adversarial/provider/integration tests, CI, NPM packaging checks and release documentation.

Known release gates and deferred features are tracked in `docs/STATUS.md`.
