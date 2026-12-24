# Swarm IT

[![CI](https://github.com/christinezh00/swarm-it/actions/workflows/ci.yml/badge.svg)](https://github.com/christinezh00/swarm-it/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![GitHub release](https://img.shields.io/github/v/release/christinezh00/swarm-it)](https://github.com/christinezh00/swarm-it/releases)

English | [简体中文](README.md)

Swarm IT is an open-source **native-subagent scheduling layer and runtime
control panel for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)
(DSH)**. It turns medium-to-large tasks into a tiered fan-out of real native
subagents, keeps the run observable from both the main chat and a Mission
Control drawer, and optionally adds an XQC pre-review layer and a budget gate.

It does not replace DSH's Agent, LLM, tools, permissions, sandbox or presets.
Workers are started through `ctx.subagents.startActivation()`; the plugin never
simulates workers or bypasses native concurrency limits.

> Requires DSH `0.3.0-rc.2+` (`engines.dsh: ^0.3.0-rc.2`); validated on
> `0.3.0-rc.3` desktop profile. Full Chinese guide: [README.md](README.md) and
> [docs/DETAIL.md](docs/DETAIL.md).

## What you get

- **Tier confirmation**: Eco (cap 8), Balance (cap 16, default), Turbo (cap 24)
  and XQC (cap 64). A tier changes scheduling, display and optional XQC
  validation, not the reasoning/result standard of a worker.
- **Three-candidate planning**: the evaluator proposes conservative, balanced
  and fine splits; local weighted scoring picks one. No model-side self-ranking
  can override the local selection.
- **Allocation tuned for useful parallelism**:

  | Tier | Cap | First-tick floor | First-tick ceiling | Plan targets (cons / bal / fine) |
  | --- | ---: | ---: | ---: | --- |
  | Eco | 8 | 4 | 8 | 2 / 4 / 8 |
  | Balance | 16 | 8 | 16 | 4 / 8 / 16 |
  | Turbo | 24 | 12 | 24 | 6 / 12 / 24 |
  | XQC | 64 | 16 | 32 | 16 / 32 / 64 |

  Initial concurrency is
  `min(effective cap, task count, tier first-tick ceiling, max(tier floor, DAG width, model suggestion))`.
  Healthy scaling grows against remaining headroom (~25% per sample); recovery
  after an alert uses ~12.5%. A single transient error does not freeze the
  target for the 60s error window.
- **Runtime Mission Control**: phase hero with progress, a pinned *Needs
  attention* strip, live Agent cards with stream excerpts, a chronological
  activity stream, Plan/Walkthrough artifacts, a filterable agent board, and
  collapsible run controls and system health.
- **Output tab (Walkthrough)**: final summary rendered as safe Markdown plus
  completed Agent reports and their full result/pre-review detail.
- **In-conversation live dock**: while Swarm IT owns a run, a compact strip
  appears above the composer (`conversation.input.dock`) with phase, counts,
  latest activity, progress, elapsed time and attention count. Click it to open
  Mission Control; after completion it offers Output. It reads the same SSE
  snapshot and never writes into the DSH session log.
- **Reliability controls**: dynamic concurrency, native-capacity awareness,
  retry cooldowns, sliding-window circuit breaker, token budget gate, global
  timeout, result/stream caps and debug diagnostics.
- **XQC middle validation** (optional, XQC only): advisory annotations for
  off-topic risk, hallucination risk, format and conflicts; the original worker
  text is never rewritten. A validator failure disables the layer and lets the
  run continue.
- **Session-scoped history and background continuation**: switch or create a
  conversation without stopping a run; return to the same conversation to see
  live progress and history (host-process memory only).

The runtime information architecture is inspired by Antigravity's Overview,
"needs you first" triage, chronological agent verification stream and
Plan/Walkthrough artifacts. Swarm IT is not affiliated with, endorsed by, or
sponsored by Google or the Antigravity project, and copies none of its branding
or visual assets. The UI follows DSH theme tokens in light and dark mode.

## Install

No npm dependencies or build step are required.

1. Clone this repository to a local directory:

   ```bash
   git clone https://github.com/christinezh00/swarm-it.git
   ```

2. In DSH, open **Plugins → Add plugin** and enter the absolute local path.
   Alternatively, ask an Agent to call `plugin_manager` with
   `install_bundle` and the absolute path as `target`.
3. Confirm **Swarm IT** is enabled (row id `swarm-it`). Reload with
   `plugin_manager set_plugin` (`target: include:swarm-it`) if needed, then
   **refresh the DSH page** so client changes are loaded. A new conversation is
   recommended for prompt/tool composition.
4. You should see the **Swarm IT** button at the left of the composer. Type a
   task draft and click it, or let the root agent emit `[SWARM_CONFIRM]` when it
   judges the task suitable for parallel fan-out.

The bundle patch raises DSH's native `maxActiveSubagents` to 64 (with
`maxDepth: 1`) so XQC can reach its cap. This limit is shared by the whole
subagent tree (native subagents, Agent Teams members and Swarm workers).
Swarm IT reads live occupancy through `capacityOf(root)`. A higher-priority
profile patch on the `subagent` row replaces the bundle config; keep
`maxDepth` and `maxActiveSubagents` together if you manage it manually. If you
mix Swarm IT with native workflow/Team runs, lower **Plugins → Subagent →
Subagent parallelism limit** to the concurrency you actually want.

`provider` defaults to `spawn` and only supports independent in-process
spawn-type providers. `fork` (inherits the parent conversation) and external
backends are rejected.

## Runtime at a glance

1. Start from a draft via the composer button, or via the root agent's fixed
   marker. Pick a tier (and optional XQC validation, summary mode and budget).
2. The Mission Control drawer opens. While the run is active, the live dock is
   visible above the main chat composer even when the drawer is closed.
3. Use **Plan** to inspect/edit the three candidate splits, **Output** to read
   the final Walkthrough and agent reports, **History** for previous runs, and
   **Preferences** for defaults, live stress test and debug logs.
4. To change tier, XQC validation, summary mode or budget during a run, expand
   **Run controls**. Critical conditions (budget gate, open breaker, broken
   validator) expand it automatically.

The stress-test button starts **72 real native workers** (initial target 64,
8 queued) and consumes real model tokens; it is not part of the default test
suite.

## Configuration highlights

Override the `swarm-it` row in the profile's `cordis.patch.yml` (row
replacement; omitted fields use defaults):

```yaml
- id: swarm-it
  name: '@local/swarm-it'
  config:
    autoSuggest: true
    defaultTier: balance
    defaultXqcValidator: true
    defaultSummaryMode: strict
    provider: spawn
    debug: false
```

Notable defaults: `evalMaxTokens: 16000`, `evalTimeoutMs: 120000`,
`workerTimeoutMs: 300000`, `globalTimeoutMs: 1800000`,
`retry.rateMaxRetries: 1` (native `llm-retry` already retries up to five times
inside each worker step), `retry.invalidMaxRetries: 1`. See the full table in
the [Chinese README](README.md#62-配置项).

## Tests

Tests are dependency-free Node scripts using mocked native subagents/LLM calls;
they do not spend model tokens. Node.js 22+ (validated on 24):

```bash
node scripts/test-allocation.mjs

for mode in basic retry budget budget-late validator-fail actions circuit half-open emergency prepare stressTest background; do
  node scripts/test-host.mjs . "$mode"
done

node scripts/check-client.mjs .
node scripts/render-client.mjs .
node scripts/validate-package.mjs .
node scripts/import-check.mjs .
```

CI runs the same set on Ubuntu. The stressTest mode uses a mock native backend;
the real 64-worker stress test is intentionally not run in CI.

## Compatibility and known limits

- Validated on DSH `0.3.0-rc.3` desktop profile; `engines.dsh` allows
  `^0.3.0-rc.2`.
- Run state, pending confirmations and history are held in the plugin Host
  process memory. Restarting the Host or reloading/unloading the plugin clears
  them (worker session logs remain in DSH).
- Worker tool isolation is prompt-level plus `maxDepth: 1`; a dedicated Agent
  Preset that removes `send_message`/Team/workflow tools from workers is a
  future hardening step.
- All workers, evaluation, validation and summary currently inherit the root
  model route. Per-role model selection via native `agentOptions` is not yet
  implemented.
- Real browser interaction and real-model end-to-end runs are not part of the
  automated suite; see the verification record in [README.md](README.md#11-验证记录).

## Security

Please report vulnerabilities privately through
[GitHub Security Advisories](https://github.com/christinezh00/swarm-it/security/advisories/new).
Do not include API keys, cookies or private task content in public issues.
See [SECURITY.md](SECURITY.md) for scope and design notes.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md)
and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) first; run the test commands above
before submitting. For UI changes, include a screenshot or state what could not
be visually verified.

## License

[MIT](LICENSE) © 2026 Swarm IT contributors.

Swarm IT is an independent community project. DeepSeek, DeepSeek Harness,
Google and Antigravity are names of their respective owners; no affiliation or
endorsement is implied.
