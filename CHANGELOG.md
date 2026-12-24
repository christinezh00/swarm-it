# Changelog

All notable changes to Swarm IT are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and releases use
[Semantic Versioning](https://semver.org/).

## [1.4.0] - 2026-12-24

The first public open-source release of the mission-control UI and allocation
tuning work. Requires DeepSeek Harness `0.3.0-rc.2+`; validated on `0.3.0-rc.3`.

### Added

- **Mission Control runtime tab**: phase/status hero with progress and key
  numbers, a pinned "Needs attention" strip (alerts and failed tasks with
  view/rerun actions), collapsible run controls, live Agent cards with stream
  excerpts, a chronological activity stream, Plan/Walkthrough artifact cards,
  a filterable virtualized Agent board and collapsible system health.
- **Output tab**: the final Walkthrough summary is rendered as safe Markdown
  (React nodes, no HTML injection), followed by completed Agent reports and
  their full result/pre-review detail.
- **In-conversation live dock** on `conversation.input.dock`
  (`id: swarm-it.live`, `order: 12`): phase, running/reviewing/queued/done
  counts, latest activity, progress, elapsed time and attention count above
  the composer. It links to Mission Control or Output and never writes to the
  DSH session log.
- `lib/allocation.js`: pure, tested allocation policy helpers.
- `scripts/test-allocation.mjs`: regression tests for tier targets, initial
  concurrency, ramp/recovery, scoring normalization, eval budget and retry
  defaults; wired into CI.
- Community health files: contributing guide, security policy, code of
  conduct, issue forms, pull-request template and this changelog.
- English overview in `README.en.md`.

### Changed

- **Allocation defaults**: tier start floors `4 / 8 / 12 / 16`, XQC first-tick
  ceiling `32`, and plan targets `2/4/8`, `4/8/16`, `6/12/24`, `16/32/64`
  for Eco / Balance / Turbo / XQC.
- Initial concurrency is now
  `min(effective cap, task count, tier initial ceiling, max(tier floor, DAG width, model suggestion))`.
- Healthy scaling grows against remaining headroom (`~25%` per sample,
  clamped to active + queued) instead of a fixed `+1`; recovery after an
  alert uses `~12.5%`. A single transient error no longer freezes the target
  for the rest of the 60s error window.
- Plan scoring normalizes parallel benefit against the largest plan in the
  candidate set (capped by the effective tier ceiling), not the raw tier cap;
  default weights are cost `0.30` / parallel `0.40` / risk `0.30` (XQC keeps
  `0.15 / 0.45 / 0.40`).
- Evaluation planning asks for tier-scaled subtask targets bounded by a
  natural parallel-unit estimate, and `recommendedConcurrency` near the DAG
  width. `evalMaxTokens` is `16000` and `evalTimeoutMs` is `120000` so the
  XQC `16+32+64` candidate JSON is not truncated.
- The final summary moved from the Run tab to the Output tab; the drawer is
  wider (about 560px), uses five tabs and DSH theme tokens only.
- Prompt precedence now coordinates Swarm IT with native `subagent`,
  Agent Teams and `workflow`, instead of competing with them.
- Worker prompt forbids `send_message`, team tasks, workflow and further
  delegation; each worker is launched with an explicit `maxDepth: 1`.
- Default whole-worker retry for 429/timeouts is `1` (native `llm-retry`
  already retries up to 5 times inside each worker step).

### Fixed

- Invalid/out-of-range dependency indices now invalidate the evaluation and
  degrade safely instead of being silently dropped.
- Worker session mappings are released at settlement/preemption boundaries.
- Compaction calls are excluded from worker stream detail and token usage.
- Pending native reservations are subtracted from available capacity to avoid
  over-dispatching when sibling subagents or Team members occupy the tree.
- Rejected starts no longer leave empty session records; progress-cache
  invalidation is exact per session.
- HTTP action bodies accept valid long Chinese tasks (4MB cap).
- Stream truncation no longer drops already-collected payloads;
  `ErrorWindow.lastErrorAt` ignores later successes; `task.phase` reaches
  `generating`; the concurrency label renders values instead of placeholders.
- `provider: fork` and external/non-local providers are rejected at start.

## [1.0.0] - 2026-12-16

- Initial release: tiered native-subagent scheduling (Eco/Balance/Turbo/XQC),
  three-candidate split evaluation and local weighted scoring, XQC middle
  validation, dynamic concurrency and circuit breaker, budget gate, result
  caching, session-scoped history and the original side panel.

[1.4.0]: https://github.com/christinezh00/swarm-it/releases/tag/v1.4.0
[1.0.0]: https://github.com/christinezh00/swarm-it/releases/tag/v1.0.0
