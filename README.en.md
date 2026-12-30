# dsh-agy-mode — Antigravity Collaboration (Cross-Mode)

> **Judgement belongs to the local Antigravity CLI (`agy`); execution belongs to DeepSeek Harness (DSH).**
> A preset-agnostic planning, review, and quality-gate plugin that toggles per session with zero intrusion when off.

[简体中文](https://github.com/fuyu1993/dsh-agy-mode/blob/main/README.md) · [English](README.en.md) · [Architecture & implementation details](https://github.com/fuyu1993/dsh-agy-mode/blob/main/docs/DETAIL.en.md)

---
Standalone English version: [README.en.md](https://github.com/fuyu1993/dsh-agy-mode/blob/main/README.en.md) · [Architecture in English](https://github.com/fuyu1993/dsh-agy-mode/blob/main/docs/DETAIL.en.md)

## Contents

- [Core Design Goals](#core-design-goals)
- [Installation & Compatibility](#installation--compatibility)
- [Cross-Mode Architecture & Zero Intrusion](#cross-mode-architecture--zero-intrusion)
- [Core Features](#core-features)
  - [Five Built-In Tools & Two Enforced Guardrails](#five-built-in-tools--two-enforced-guardrails)
  - [Objective, Enforced Quality Gate](#objective-enforced-quality-gate)
  - [Three-Tier Routing, Scenes & Cost Guardrails](#three-tier-routing-scenes--cost-guardrails)
  - [Repository-Level Review Policy (`.dsh-agy.json`)](#repository-level-review-policy-dsh-agyjson)
  - [Durable Task State](#durable-task-state)
  - [Headless CLI & Compliant CI Dual Track (ECO-01)](#headless-cli--compliant-ci-dual-track-eco-01)
  - [Monorepo Layered Policy Inheritance (ECO-02)](#monorepo-layered-policy-inheritance-eco-02)
  - [Plan-Driven DAG Orchestration & Compatibility Cleanup (ORC-01 / ENG-04)](#plan-driven-dag-orchestration--compatibility-cleanup-orc-01--eng-04)
- [Entry Points & Orchestration Panel](#entry-points--orchestration-panel)
  - [Three Unified Configuration Entry Points](#three-unified-configuration-entry-points)
  - [Right-Sidebar Orchestration Panel](#right-sidebar-orchestration-panel)
  - [SSE Push & Desktop Notifications (UX-03 / UX-04)](#sse-push--desktop-notifications-ux-03--ux-04)
  - [Visual System: Deep Blue Whale (Follows Host Light/Dark)](#visual-system-deep-blue-whale-follows-host-lightdark)
- [Configuration Reference](#configuration-reference)
- [Boundaries & Limitations](#boundaries--limitations)
- [Documentation, Testing & Contributing](#documentation-testing--contributing)

---

## Core Design Goals

`dsh-agy-mode` adds a preset-independent planning, review, and quality sign-off layer to DeepSeek Harness (DSH), built around five design goals:

1. **Separation of Judgement and Execution**: The local `agy` CLI always runs read-only (`--mode plan`) to inspect the workspace, write plans, answer quick questions, and deliver structured reviews. All edits, commands, tests, and commits remain strictly inside the DSH host mode.
2. **Cross-Mode Overlay with Zero Intrusion When Off**: Mounted at the Host/profile layer, the plugin works on top of **Standard, PTC, Creator, Minimal, or any custom preset** without overriding the host's persona or tools. Inactive sessions receive zero prompt injection, zero turn/subagent interception, zero extra git/fs sampling, and have all `agy_*` tools hidden.
3. **Plugin-Enforced Quality Gate**: Before work is delivered, `agy_review` evaluates changes against a JSON Schema contract. Any `blocker` or `major` finding keeps the gate shut and blocks turn completion until a follow-up review passes; the model has no tool to bypass the gate on its own.
4. **Cost Control & Context Reuse**: Separate `plan`, `consult`, and `review` tiers let you balance quality and spend. Follow-ups in the same task reuse the `agy` conversation (`--conversation`) to avoid cold re-reads, while diff-first delivery, local preflight checks, optional adaptive review, and soft spend limits prevent runaway costs.
5. **Observable, Human-in-the-Loop Workflow**: A status capsule, quick-config modal, `/agy` slash command, zero-quota CLI doctor, and a right-sidebar **Orchestration Panel** expose the full collaboration state, paired with four **user-only** manual controls (interrupt, reset conversation, accept & bypass stalled gate, reset review rounds).

```text
┌─ You (editable anytime: agy capsule / `/agy` / Quick Dialog / Plugin Page) ─┐
│  Per-session toggle · 3-tier models & effort · Subagent budget · Policies   │
└────────────────────────────────────┬────────────────────────────────────────┘
                                     ▼
        Any Host Preset (Standard / PTC / Creator / Minimal / Custom)
           │
           ├─ Active: agy_consult (read-only plan) ─► DSH executes & tests ─► agy_review (gate) ─► Report
           │                                                                      │
           │                                                       blocker/major? Fix & re-review
           │
           └─ Off: Zero prompt injection · Zero hooks · Zero sampling · `agy_*` tools hidden
```

---

## Installation & Compatibility

### Prerequisites

- Node.js `>=22.19.0`
- Local Antigravity CLI installed and authenticated (`agy --version` succeeds and `agy models` lists available models)
- Supported DSH version range (`engines.dsh`): `>=0.2.3-alpha.3 <0.5.0-0`

### Install

```bash
# Install from npm (recommended: enables the Version column & in-app upgrades in DSH)
dsh plugin --profile <your-profile> add dsh-agy-mode

# Or install from GitHub (no Version column; upgrade by reinstalling)
dsh plugin --profile <your-profile> add github:fuyu1993/dsh-agy-mode

# Or clone and install locally
git clone https://github.com/fuyu1993/dsh-agy-mode.git
dsh plugin --profile <your-profile> add /absolute/path/to/dsh-agy-mode
```

Restart DSH once after installation. The plugin no longer adds a separate Agent preset to the mode picker—open any host preset session and toggle collaboration via the `agy` capsule or `/agy`.

---

## Cross-Mode Architecture & Zero Intrusion

`cordis.patch.yml` mounts two Host-level rows without mirroring or modifying any built-in preset:

- `agy-planner-config` (`dsh-agy-mode`): Host configuration row holding `volatile` settings (models, efforts, delegation budgets, review policies, activation defaults) that take effect on the very next `agy` call without restarting.
- `agy-planner` (`dsh-agy-mode/planner`): Host planner runtime providing the five `agy_*` tools, review gate, delegation guard, dynamic system-prompt context, and per-session tool hiding.

### Activation Precedence

Activation is orthogonal to the Agent preset and resolved by one source of truth (`resolveSessionActive`) in descending priority:

1. **Explicit per-session toggle**: Switched on/off via the capsule, quick dialog, or `/agy` (persisted across restarts; subagents inherit the task root).
2. **Per-preset defaults (`defaultPresets`)**: Optional allow-list of host preset IDs (e.g. `standard`, `ptc`) that start active automatically.
3. **Global default (`enabledByDefault`)**: Defaults to `false`, leaving regular sessions untouched.

Switching host presets mid-session (e.g. Standard → PTC) preserves activation state, route overrides, delegation budgets, and quality-gate history.

| Dimension | Host Preset Alone | With Antigravity Collaboration Active |
|---|---|---|
| Technical judgement | Host persona & workflow | External judgement via `agy_consult` / `agy_review` without overriding host persona |
| Edits, shell, tests, commits | Host tools | Unchanged (`agy` is always read-only `--mode plan`) |
| Quality sign-off | Host self-assessment | Structured `agy_review` verdict enforced by the plugin |
| Closing without review | Allowed | Intercepted with review guidance (configurable) |
| Subagent budget | Host defaults | Hard-enforced on host presets with delegation tools; silent when none exist |
| Non-code / no-diff work | Normal output | Gate stays clean; `agy_consult` and visual `screenshots`/`artifacts` review remain available |
| When turned off | Normal usage | Zero injection, zero interception, zero extra processes, `agy_*` tools hidden |

---

## Core Features

### Five Built-In Tools & Two Enforced Guardrails

When active, the root agent gains five tools (hidden via scoped tool restriction when off, or rejected by guard on older hosts). Subagents never see these tools and any call is refused; they only execute assigned work and hand results back to the root agent for unified planning and review:

| Tool | Purpose |
|---|---|
| `agy_consult` | Runs one read-only `agy` turn: `mode: plan` (default, plan tier) for implementation plans, `mode: quick` (consult tier) for cheap lookups, `mode: review` (review tier) for prose critique; with `structured: true` a plan turn returns schema-enforced `steps[]` / `acceptance[]` / `risks[]`. |
| `agy_review` | Quality gate: collects the real working-tree diff (including untracked files and in-task commits; bounded file snapshot for non-Git directories) and returns a structured `verdict` with severity-ranked findings. Supports optional `disputes: [{ findingId, reason }]` (one dispute per finding; withdrawn findings no longer block, upheld ones keep the gate closed), optional `profile` for specialised review, and returns `acceptance` statuses for the latest structured plan (`unmet` counts as major). Supports optional `screenshots` / `artifacts` for visual inspection. |
| `agy_models` | Lists model IDs supported by the local `agy` CLI, available reasoning efforts, and current effective routes. |
| `agy_routes` | Records per-task `agy` model and effort overrides for subsequent root-agent calls; subagents may not call `agy_*` tools and remain governed by the delegation budget. |
| `agy_delegation_budget` | Records per-task subagent rules (allow/deny, max concurrency, max recursion depth); falls back to plugin defaults when unset. |

Two guardrails are enforced only when collaboration is active:

1. **Quality Gate (`agy_review`)**: Turns that mutate workspace files (read-only shell commands are excluded via workspace fingerprinting) cannot finish cleanly until `agy_review` passes; a `fail` verdict keeps the gate closed.
2. **Subagent Budget**: Every delegation call is checked in real time against active child count and caller depth, without false positives on presets lacking subagent tools.

### Objective, Enforced Quality Gate

- **Structured Verdicts**: `agy_review` uses `--json-schema` to enforce `{ verdict, summary, findings: [{ severity, file?, line?, problem, fix? }] }`, evaluated strictly by the plugin:
  - Any `blocker` or `major` → `fail` (gate stays locked; an empty `fail` is treated as one major finding);
  - Only `minor` / `nit` → `pass with notes` (deliverable, with caveats reported to the user);
  - Missing structured output results in an explicit tool error rather than guessing a pass.
- **Diff-First by Default**: `scope: "diff"` (default) sends the real working-tree diff directly in the prompt—ground truth at roughly the same token cost as letting `agy` explore blindly. Use `scope: "repo"` when cross-file caller tracing is needed.
- **Local Preflight (`preflightCommand`)**: Optionally runs a local verification command (e.g. `pnpm test`) before invoking `agy`. Non-zero exit or timeout (default 180s) returns the log tail immediately **without invoking `agy` or spending quota**; passing runs attach trusted verification evidence to the review prompt.
- **Pre-Review Secret Redaction (`redactSecrets`, on by default)**: Diff, non-Git snapshot, `artifacts`, and review context text are scanned for private-key blocks, AWS / GCP / GitHub / OpenAI tokens, JWTs, and high-entropy `KEY=` / `SECRET=` assignments, replaced with `[REDACTED:<TYPE>]`. Sensitive filenames (`.env*`, `*.pem`, `id_rsa*`, etc.) stay out of the diff with only their paths reported; the prompt says how many occurrences were redacted and instructs `agy` to treat exposed secrets as blockers, while the panel and review record show the redaction count. `.dsh-agy.json` `redactionPatterns` can only append rules and cannot disable built-ins.
- **Hardened Preflight (`preflightCommand`)**: Preflight subprocesses get only a minimal environment allowlist (`PATH`, `HOME`, toolchain variables; token-like variables are dropped) and head+tail bounded output with a truncation marker. Repository-sourced preflight commands must be confirmed once in the panel by command hash (repo path + command) and require re-confirmation when the command changes. Output is parsed for `node --test` TAP, Jest / Vitest, pytest, and `go test` pass / fail / skip / coverage summaries, shown in the prompt, tool result, and panel.
- **Official Permission-Engine Hardening**: `cliSandbox` adds official `--sandbox` plus a one-shot `--settings '{"enableTerminalSandbox":true}'`; `cliPermissionDeny` injects session-scoped `permissions.deny` read-only rules in the same one-shot `--settings`; `cliTurbo` controls `--dangerously-skip-permissions` with a diagnostic when managed Workspace policy refuses Turbo. Older CLIs that reject `--sandbox` / `--settings` fall back once per capability; `extraArgs` rejects writable `--mode` overrides, undocumented internal flags, and safety-policy conflicts.
- **Auto Repo Review for Large Diffs (default)**: Under `largeDiffMode: 'repo'`, diffs within `diffMaxBytes` (default 160000 bytes) are sent directly; over-budget diffs automatically switch to a single `scope: "repo"` review with the change manifest, `git diff --stat`, commit list, redaction warnings, and all available context, letting `agy` read the checkout on demand. It is still one call with the same structured verdict and quality gate. `'strict'` preserves `V1.1.1-FIX-05` clipping and the `PARTIAL REVIEW` gate lock when files are omitted.
- **Review Report Export**: The panel review section and `agy_review` tool card offer **Copy as Markdown** and **Export JSON**. Markdown is PR-ready; JSON carries `schemaVersion: 1` with verdict, summary, findings (`file:line`), preflight evidence, round, model, effort, cost, and redaction count.
- **Finding Disputes & False-Positive Loop (REV-03)**: `agy_review` accepts `disputes: [{ findingId, reason }]`; each finding may be disputed once. `agy` rules withdraw or uphold per item — withdrawn findings move to a separate list and stop blocking, unruled disputes stay upheld (fail-closed). Each finding row has a user-only false-positive button whose statistics survive restarts; repeated reports (≥ 2) suggest a rubric rule that is written to `.dsh-agy.json` only after an inline confirmation (`confirm: true`).
- **Structured Plans & Acceptance (REV-04)**: `agy_consult` with `structured: true` returns schema-validated `steps[]` / `acceptance[]` / `risks[]`; the panel can sync plan steps to DSH todos. `agy_review` includes the latest plan's acceptance criteria and returns `met / unmet / uncovered` per criterion; `unmet` counts as a major finding and keeps the gate closed, and the panel shows acceptance progress.
- **Specialised Review Profiles & Rubric Templates (REV-06)**: Four built-in profiles — `security`, `performance`, `accessibility`, `api-compatibility` — can be selected with `agy_review`'s `profile` argument or the repository `.dsh-agy.json` default; their focus and rubric are injected into the review prompt. Copy-ready language/framework templates live in `docs/rubrics/` (Node, Python, Go, frontend).
- **Review Text Roundtrip, Draft Insertion & Accessibility (REV-08 / UX-02 / UX-05)**: `renderReview → parseReviewText` preserves multi-line problem/fix text, spaced paths and `:line`; finding rows can insert a draft through the host input API without submitting; the quick dialog and policy forms now wire labels, `aria-describedby`, `role="alert"` / `role="status"` and the full keyboard path.
- **Configuration Feedback & Source Precedence (UX-06)**: `refreshModels` returns `{ refreshed, count | reason }` without touching the catalog/timestamp on failure and shows the reason in the UI; `POST /config` returns 404 `session-not-found` for an unknown `sessionId` when the host exposes `sessions.get`; Host-row method values win verbatim and only missing methods fall back per method, with preflight layered Host command/timeout > trusted repo preflight > legacy config.
- **Shared Local Server & Read-Only Custom Agents (v1.6.0 PERF-01/02)**: `serverMode` supports `standalone` (default), `attach` (passes `--server` to attach to a running shared local CLI server, falling back safely to standalone for that call when the server is absent or an older CLI rejects the flag), and `no-server` (explicit `--no-server`, with a one-time fallback for older CLIs); sharing remains local single-user only. `planAgent` / `reviewAgent` pass `--agent <name>` for plan and review tiers respectively, falling back once and remembering unavailable names; `extraArgs` rejects `--agent` / `--server` / `--no-server`. Two read-only templates ship under `.agents/agents/dsh-readonly-planner` and `.agents/agents/dsh-diff-reviewer`; the settings page can probe `agy agents` and explicitly export them into the current repository's `.agents/agents/`, never writing to the user's home directory. The stage-2 persistent `--input-format stream-json` session is deferred.
- **Account Quota, Conversation Hygiene & Observability (v1.6.0 PERF-03/04/05, OBS-02/03)**: The diagnostics section adds **Account quota** (calls `agy usage --json` only on click; personal accounts show 5-hour / weekly windows, while Workspace / Team accounts show only informational Team Quota / Workspace AI Credits summaries without a consumer 5-hour countdown and never surface `one.google.com/ai/credits` or `/credits` purchase links; low quota merely suggests switching to the Frugal scene manually), **Conversation hygiene** (calls `agy conversations list` only on click, shows plugin-created conversation count and disk usage, and cleans/compacts only conversation IDs recorded in the plugin state file — user conversations are untouched and later calls cold-start), and a **30-day quality trend** (first-round pass rate, average review rounds, stalls, manual accepts, finding severity mix, average cost per task; pure CSS bars; additive state-store counters survive restarts). Exact call/review metadata persists in a separate `${stateFile}.history/` directory (≤ 40 calls, ≤ 24 reviews per task, 30-day retention, ≤ 200 task roots), so restarts keep precise `model` / `effort` / `ms` / `tokens` / `adaptive` / `preflight` metadata. Orchestration snapshot GET now caches by input signature and reuses serialized bytes, ETag and 304 responses (1200+ event benchmark: ~20ms first, ~2.5ms cached polls). New manual routes: `POST /api/agy-mode/usage`, `POST /api/agy-mode/conversations`, `POST /api/agy-mode/agents`.
- **Incremental Re-Review & Round Cap**: Follow-up reviews include previous findings so `agy` focuses on verification; concurrent workspace edits during a review invalidate a `pass`; hitting `maxReviewRounds` (default 3) stops automatic loops and hands the decision to you.

### Three-Tier Routing, Scenes & Cost Guardrails

Three independent tiers separate deep reasoning from quick lookups and update live without restarts:

| Tier | Used By | Built-In Default (Model / Effort) |
|---|---|---|
| `plan` | `agy_consult` (default) | `gemini-4-hydrogen` / `high` |
| `consult` | `agy_consult` (`mode: quick`) | `gemini-3.8-flash` / `low` |
| `review` | `agy_review`, `agy_consult` (`mode: review`) | `gemini-4-hydrogen` / `high` |

- **Reasoning Efforts**: Supports `none`, `low`, `medium`, `high`, `xhigh`, and `max`. When a model ID already carries an effort suffix (e.g. `gemini-4-hydrogen-high`), the plugin omits `--effort` automatically to prevent CLI conflicts.
- **Account-Aware One-Click Scenes**: Dynamically resolved against your `agy models` catalog so Starter/Free accounts never select unentitled flagship models (updates models and efforts only; never re-enables manually disabled tiers):

| Scene | Plan | Consult | Review |
|---|---|---|---|
| **Frugal** | `gemini-3.8-flash` / `medium` | `gemini-3.8-flash` / `none` | `gemini-3.8-flash` / `medium` |
| **Balanced** | `gemini-4-carbon` (fallback `gemini-4-hydrogen`) / `high` | `gemini-3.8-flash` / `low` | `gemini-4-carbon` (fallback `gemini-4-hydrogen`) / `high` |
| **Strict** | `gemini-4-neon` (fallback `carbon` → `hydrogen`) / `xhigh` | `gemini-4-carbon` (fallback `hydrogen`) / `medium` | `gemini-4-neon` (fallback `carbon` → `hydrogen`) / `xhigh` |

- **Conversation Reuse & Net Usage**: `plan`, `consult`, and `review` share one `agy` conversation per task (up to `maxConversationTurns: 12`), tracking per-call net token increments via high-water marks and reporting cache hit rate as `cache_read / (input + cache_read)`.
- **Adaptive Fast Review (Opt-In)**: Enabling `adaptiveReview` routes first-round, unclipped, attachment-free **docs-only** changes (default ≤ 400 lines, ≤ 20 files) to the `consult` tier using the exact same JSON Schema and gate. Tiny source-code downgrades require explicitly enabling `adaptiveTinyCode` (default ≤ 30 lines, ≤ 3 files).
- **Soft Cost Guardrails**: `softCallLimit` and `softTokenLimit` (counting `input + output + thinking`) highlight warnings in tool results and the orchestration panel without blocking work; the plugin page tracks today's and 7-day cumulative usage.

### Repository-Level Review Policy (`.dsh-agy.json`)

Place `.dsh-agy.json` in the repository root to version team review rules alongside your code:

```json
{
  "profile": "security",
  "rubric": ["Do not commit temporary debug flags", "Public API changes require migration notes"],
  "focus": ["security", "error handling"],
  "ignoreGlobs": ["vendor/**", "fixtures/**"],
  "downweightGlobs": ["**/*.generated.ts"],
  "preflightCommand": "pnpm test",
  "redactionPatterns": ["CORP-[0-9]{6}"]
}
```

`profile` is an optional built-in review profile (`security`, `performance`, `accessibility`, `api-compatibility`); `docs/rubrics/` contains copy-ready Node, Python, Go and frontend templates.

Monorepo packages can add their own `.dsh-agy.json`; layers overlay from repository root to leaf and are trusted independently against the baseline—see [Monorepo Layered Policy Inheritance](#monorepo-layered-policy-inheritance-eco-02).

Security is **fail-closed**:
- If any `.dsh-agy.json` layer was modified in the current task (or no trusted task baseline exists), only that layer's preflight, ignore, downweight, rubric and focus rules are **disabled**, with a warning in the review prompt and UI; trusted other layers remain active.
- `preflightCommand` executes only when `allowRepoPreflight` is explicitly enabled on the plugin page, the file is untampered, and the user has confirmed that command hash in the panel; changing the command requires confirmation again.
- `redactionPatterns` only **appends** to built-in redaction (up to 16 patterns of 160 chars, unsafe/invalid regexes rejected); `redactSecrets` in the repo file is ignored so built-ins cannot be disabled.
- `allowedRoots` inside `.dsh-agy.json` is **always ignored** so a repository file cannot widen read access outside the workspace sandbox.

### Durable Task State

Task state persists to `$DSH_HOME/agy-mode-state.json` using atomic read-merge-write (safe across multiple DSH windows, bounded to 200 task roots, 400 baselines, and 30 days of usage stats):

- **Survives restarts**: `agy` conversation ID & turn counts, task baseline `HEAD`, cumulative spend & daily stats, 30-day quality-trend counters (first-round pass rate / average rounds / stalls / manual accepts / severity mix / average cost per task), per-session route/budget/activation overrides, and durable quality-gate state (dirty dirs, unresolved findings, rounds, stalled state, and manual bypass reason); precise call/review metadata is kept separately under `${stateFile}.history/`.
- **Transient**: In-flight calls and non-Git file snapshots. Deleting the file performs a clean reset.

### Headless CLI & Compliant CI Dual Track (ECO-01)

The package ships an executable `bin/dsh-agy` (npm `bin`: `dsh-agy`) that runs without the DSH runtime and reuses the same diff collection, repository policy/redaction, preflight, review schema, verdict and rendering modules:

```bash
# Local personal mode (uses the signed-in agy on this machine; one person, one machine)
dsh-agy review --base origin/main --format text

# Four output formats: text / json / sarif / github
dsh-agy review --base origin/main --format sarif > review.sarif

# CI/team automation mode (official API/GCP billing)
GEMINI_API_KEY=... dsh-agy review --base origin/main --auth-mode api --format github
```

- **Dual auth tracks and compliance guard**: `CI=1|true|yes` or `--auth-mode api` selects API billing; every call passes a one-shot `--settings '{"modelProvider":"gemini"}'`. Only the presence of official credential environment variables is checked (`GEMINI_API_KEY` / `GOOGLE_API_KEY` / `VERTEX_API_KEY`, `GOOGLE_CLOUD_PROJECT` / `GCLOUD_PROJECT` / `CLOUDSDK_CORE_PROJECT`, `GOOGLE_APPLICATION_CREDENTIALS`); values and local OAuth files are never read or printed. Under `CI=true`, missing compliant credentials or an explicit `--auth-mode local` produces a clear warning and exits `3`—it never falls back to personal OAuth. The official Google Antigravity Python SDK / Gemini API can serve as a separate OAuth-free runner path; the plugin itself never ships a raw model proxy.
- **Consistent verdicts and large diffs**: defaults to `largeDiffMode: repo` with an 8 MB collection ceiling; when the diff exceeds 160000 units, collection was clipped, or untracked files were omitted, it automatically switches to one `scope: "repo"` review (manifest, `git diff --stat`, commits and context; not partial; can pass and exit 0). `--large-diff-mode strict` or `DSH_AGY_LARGE_DIFF_MODE=strict` keeps strict clipping and the `PARTIAL REVIEW` lock.
- **Preflight and redaction**: built-in SEC-01 redaction and sensitive-file omission are always enabled (repository `redactionPatterns` only append). By default the trusted, merged repository `preflightCommand` runs with a minimal environment and bounded head/tail output, failing before `agy` starts; `--no-preflight` disables it. The DSH runtime keeps its `allowRepoPreflight` switch and one-time command confirmation.
- **Outputs and exit codes**: `text`; `json` (`schemaVersion: 1`, stable fields); `sarif` (SARIF 2.1.0 with driver / rules / results / level / file URI / line / fingerprint, consumable by GitHub Code Scanning); `github` (properly escaped Actions workflow commands). stdout carries only the selected format; warnings go to stderr. Exit codes: `0` pass or no changes, `1` failed review / preflight / execution or parse error, `2` usage error, `3` auth/compliance refusal.
- **Pre-push example**: in `.git/hooks/pre-push` or a team hook run `npx --no-install dsh-agy review --base origin/main --format text` to reach the same decision as DSH `agy_review`.

### Monorepo Layered Policy Inheritance (ECO-02)

Both the repository root and package directories (e.g. `packages/web/.dsh-agy.json`) may contain `.dsh-agy.json`. A review reads and overlays layers from repository root down the path:

- `rubric` / `focus` / `redactionPatterns` append root → leaf, deduplicate, and obey the original count/length caps;
- nested `ignoreGlobs` / `downweightGlobs` are scoped to the package directory and reject absolute paths, `..` traversal, `!` negation, control characters and Windows drive / UNC / backslash escapes; root globs keep their historical repository-relative syntax;
- `profile` and `preflightCommand` take the deepest trusted explicit value, otherwise inherit upward;
- trust remains a per-layer baseline blob comparison: changing a package config degrades and warns for that layer only without discarding trusted ancestors or siblings; invalid, oversized, symlinked or gitignored-new configs also affect only themselves. At most 32 layers are read; beyond that the root and deepest layers are kept with a warning. The DSH runtime and `dsh-agy review` share the same merge/trust implementation in `review-core.js`.

### Plan-Driven DAG Orchestration & Compatibility Cleanup (ORC-01 / ENG-04)

- **Structured plan DAG (ORC-01)**: `agy_consult` with `structured: true` may return optional `dependsOn` on plan steps (omitted = depend on the previous step; explicit `[]` = an independent parallel root) and `files` (the step's file/directory scope). The plugin builds and validates a DAG (at most 40 steps; duplicate ids, unknown dependencies, self-dependencies and cycles are rejected) and renders layers, steps, subagents and segmented-review status in the panel's Plan & Progress section. After the user clicks **Start DAG orchestration**, the runtime dispatches subagents in parallel through DSH `subagents.startActivation`, bounded by the task's delegation budget (`maxChildren` / `maxDepth`), using `delivery: 'caller'` so no extra root notices are injected.
- **Segmented and integration reviews**: after each subagent completes, the plugin filters the collected diff to that step's `files` scope and runs a segmented review that does not settle the gate directly; the result is stored on the DAG node. Once every step passes, one integration review focuses on cross-step interfaces, conflicts and overall acceptance criteria, then settles through the normal quality gate. A failed step or failed segmented review blocks its downstream nodes and skips the integration review. The root agent receives a completion notice with the summary.
- **Cost guard**: node, segmented-review and integration-review token usage are recorded and compared with the serial baseline of nodes + integration review. A ratio `≤ 1.2x` is marked within target; higher ratios show a warning in the DAG view rather than failing silently. The panel keeps each step's subagent/review state, integration review and cost ratio available for review.
- **Compatibility cleanup (ENG-04)**: v1.8.0 removes the `diffMaxChars` / `maxPromptChars` legacy aliases, historical forwarding exports from `index.js` and `orchestration-http.js`, compatibility reads for `secondOpinion` / `secondOpinionModel` and `largeDiffMode: 'chunked'`, and the `agentPreset: 'agy'` `legacy-preset` auto-activation/runtime bridge. `index.js` exports only the Cordis plugin contract (`name` / `inject` / `apply`). Legacy configuration emits a one-time migration notice on first mount (`onMigration` / log, the `migration` summary in `GET /api/agy-mode/config`, and `migration` in the doctor report): rename `diffMaxChars` to `diffMaxBytes` and `maxPromptChars` to `maxPromptBytes`, use `largeDiffMode` `repo` or `strict`, and remove deprecated fields. Historical `agy` preset sessions no longer auto-activate; enable them explicitly with the capsule / `/agy` or configure host-preset defaults.

---

## Entry Points & Orchestration Panel

### Three Unified Configuration Entry Points

All entry points read and write the same Host route (`GET/POST /api/agy-mode/config`) and apply immediately on the next `agy` call:

1. **`agy` Capsule (Home & Session Header)**:
   - Subtle muted `agy · off` pill when inactive—one click enables collaboration for the session;
   - When active, opens a lightweight popover (status legend, session switch, 3 scenes, quick shortcuts to full config & orchestration panel);
   - Up to three independent status dots appear on the left in fixed order (**Blue → Green → Orange**):

   | Dot | Meaning | When Shown |
   |---|---|---|
   | **Blue** | Session override | Custom routes or delegation budget saved for this session (simply toggling on does not show it) |
   | **Green (pulsing)** | Running | An `agy_consult` or `agy_review` call is in progress |
   | **Orange** | Gate needs attention | Gate is `dirty`, `fail`, `stalled`, `stale`, `reviewing`, or has unresolved findings |

2. **`/agy` Slash Command**: Available in every mode, grouped into Toggle, Scenes, Tier Models, Subagents, and Diagnostics/Config.
3. **Quick Config Dialog & Plugin Settings Page (`Plugins → dsh-agy-mode`)**:
   - The quick dialog lets you explicitly pick save scope (**This session** vs **Global default**), preview exact field diffs, and confirms before discarding unsaved edits.
   - The settings page organizes controls into a 3-tile status overview, a unified 3-tier model/effort matrix (searchable local catalog + 6-step segmented effort bar), collaboration behavior, review/security policies, cumulative usage grid, and a **zero-quota CLI Doctor** (checks executable path, version, login, CLI capability matrix, safety posture, and local server status).

### Right-Sidebar Orchestration Panel

Open via `◈ Orchestration` in the session header, `/agy`, or the plugin page. Responsive across narrow sidebars and wide two-column layouts, with the header labeling the active host combination (e.g. `Standard + agy`, `PTC + agy`):

| Tab | Contents |
|---|---|
| **Summary** (default) | **Quality Gate** (status, round count, per-directory / per-file summary, `.dsh-agy.json` trust status, false-positive stats / rubric suggestions and manual controls), **Review** (latest verdict, profile badge, severity filters & full-text search, copyable fixes and insert-draft, `new / persisted / resolved` finding evolution, dispute upheld / withdrawn, acceptance progress), **Plan & Progress** (DSH todo progress bar + up to 5 saved `agy` plan versions, structured steps / acceptance / risks and Sync to todos, with a Preview / Markdown switch). |
| **Process** | Task token usage, live streaming activity (`step_update` parsed incrementally from stdout), **agy Calls** (filterable by errors, expandable raw CLI diagnostics), and **Turn Steps** (tagged planner vs executor). |
| **Config** | Effective **Seats** across all three tiers with override source (click to open quick config) and active **Subagent Budget** with live child count. |

`agy` plans and inline `agy_consult` / `agy_review` tool card answers support a **Markdown Preview / Markdown switch**: preview safely renders headings, paragraphs, emphasis, inline code, lists, quotes, fenced code, tables and links (raw HTML from model output is never executed), and `file://` links open through the host file opener when available; structured review raw output keeps the same switch inside its folded details area.

Four **user-only** manual controls (never exposed as tools, unreachable by the model):

Finding false-positive reports, rubric adoption (inline second confirmation) and Sync to todos are also user-click-only.
- **Abort running agy**: Immediately kills all active `agy` subprocesses for the task (also available directly on running tool cards).
- **Reset agy conversation**: Drops the resumed conversation so the next call starts fresh.
- **Accept & bypass**: Appears only when the gate is `stalled` after hitting the round cap; requires a reason and confirmation (future real edits re-dirty the gate).
- **Reset rounds & continue fixing**: Keeps unresolved findings, resets the round counter, and starts a fresh review cycle.

### SSE Push & Desktop Notifications (UX-03 / UX-04)

- **Orchestration snapshot SSE**: a live SSE channel is available at `GET /api/agy-mode/orchestration?sessionId=...&stream=1` (also `Accept: text/event-stream`). It reuses the existing snapshot cache, input signature and serialized bytes; only a changed revision pushes a `snapshot` event, alongside `ready` and heartbeat comments. Slow consumers are cut off after a backpressure deadline, and request/response close plus Host lifecycle clean up timers and sockets. The browser prefers EventSource and stops regular polling once open; 404 / 405 / 403 / 503, network errors, unsupported transports, or no first ready/snapshot within 8 seconds fall back to the existing 2s / 6s polling with `sinceRev` 304.
- **Desktop notifications**: the settings page adds an enable switch (default on) and long-call threshold (default 30 seconds, range 1–3600). Only while the window is hidden, one system notification fires when a long `agy` call completes or the quality gate enters `stalled`; a Host notification service is preferred, otherwise the browser Notification API is used. The same call or stopped state is deduplicated; visible windows never notify, and denied or unsupported permissions are skipped silently. When enabled with `default` permission, the settings page shows an **Allow desktop notifications** button; permission is requested only from that click or an explicit switch-on gesture. Notifications carry generic title/body text only—never prompts, models, file paths or credentials.

### Visual System: Deep Blue Whale (Follows Host Light/Dark)

All browser UI surfaces share the unified **Deep Blue Whale** visual language, aligned with DSH's native light and dark palettes via CSS `light-dark()` tokens in `:root`. Light and dark appearance automatically follows the host `color-scheme` with no separate theme switcher. See [docs/UI-DEEP-BLUE-WHALE.md](docs/UI-DEEP-BLUE-WHALE.md) and [docs/UI-UX-LEIBOX.md](docs/UI-UX-LEIBOX.md) for the full design spec.

Preview every UI surface locally without running DSH (supports light/dark host simulation and 280 / 320 / 380 / 1024 px widths):

```bash
npm run preview:ui
open review/ui-preview/index.html
```

---

## Configuration Reference

Effective precedence (highest first): **Per-call arguments > Per-task `agy_routes` / `agy_delegation_budget` > Plugin Page `agy-planner-config` > Built-in defaults**.

The reader methods on `agy-planner-config` (`preflight` / `repo` / `reviewPolicy` / `cli` / `safety` / `guardrails` / `largeDiffMode` / `redaction` / `serverMode` / `agents` / `project` / `remoteAgent` / `notifications`) are the sole source for those policy blocks: when the Host row exposes a method its value is used verbatim, never mixed with legacy `agy-planner` row config; legacy values are consulted only per missing method. `allowedRoots` remains the additive union of Host and legacy roots.

### 1. `agy-planner-config` (Host Row, Live-Editable in Plugins Page)

| Group | Keys & Defaults | Description |
|---|---|---|
| **Activation** | `enabledByDefault` (`false`), `defaultPresets` (`""`) | Global auto-enable switch; newline-separated host preset IDs enabled by default |
| **Three Tiers** | `{plan,consult,review}{Model,Effort,Enabled}` | Model ID, reasoning effort, and enable toggle per tier |
| **Subagents** | `defaultAllowSubagents` (`true`), `defaultMaxChildren` (`2`), `defaultMaxDepth` (`1`) | Default delegation toggle, concurrency cap, and max recursion depth |
| **Behavior** | `skipStartupQuestions` (`true`), `interruptOnUserMessage` (`true`) | Start immediately with saved defaults; abort in-flight `agy` on new user messages |
| **Preflight & Repo** | `preflightCommand` (`""`), `preflightTimeoutSeconds` (`180`), `allowRepoConfig` (`true`), `allowRepoPreflight` (`false`) | Local preflight command & timeout; `.dsh-agy.json` loading and repo preflight trust switch |
| **Safety & Permissions** | `redactSecrets` (`true`), `cliSandbox` (`false`), `cliPermissionDeny` (`false`), `cliTurbo` (`true`), `largeDiffMode` (`repo`) | Pre-review secret redaction; official sandbox / session deny rules / Turbo switch; auto repo review (default) or strict clipping |
| **Adaptive Review** | `adaptiveReview` (`false`), `adaptiveDocsMaxLines` (`400`), `adaptiveTinyCode` (`false`), `adaptiveMaxLines` (`30`) | Opt-in fast-tier routing for bounded docs-only or tiny source diffs |
| **Cost Guardrails** | `softCallLimit` (`0`), `softTokenLimit` (`0`) | Per-task call and total token (`input + output + thinking`) soft warning limits (`0` = off) |
| **CLI Integration** | `command` (`""`), `allowedRoots` (`""`), `passAllowedRootsToCli` (`true`), `disableSlashCommands` (`true`) | Custom `agy` binary path, extra read roots (`--add-dir`), and slash-command suppression |
| **Shared Server & Read-Only Agents** | `serverMode` (`standalone`), `planAgent` (`""`), `reviewAgent` (`""`) | Shared local CLI server attachment (`standalone` / `attach` / `no-server`); optional read-only `--agent` names for plan and review tiers (empty = no flag) |
| **Team Project & Notifications** | `project` (`""`), `remoteAgent` (`false`), `desktopNotifications` (`true`), `notificationThresholdSeconds` (`30`) | Optional `--project` and `--remote-agent` (off by default; Google Workspace needs an administrator at gemini.admin.google.com, older CLIs fall back safely once); hidden-window notification switch and long-call threshold (1–3600 seconds) |

### 2. `agy-planner` (Host Row, Configurable in `cordis.patch.yml`)

| Key | Default | Description |
|---|---|---|
| `command` | `agy` | Executable name (via PATH) or validated absolute path |
| `timeoutSeconds` | `900` | Per-call `--print-timeout` in seconds (`0` = unlimited) |
| `reuseConversations` | `true` | Resume the same `agy` conversation within one task |
| `maxConversationTurns` | `12` | Max turns before rotating to a fresh `agy` conversation |
| `maxReviewRounds` | `3` | Consecutive review failures before stopping auto-retries |
| `diffMaxBytes` | `160000` | Direct diff budget in bytes; over budget, `repo` mode switches to one repo review |
| `maxPromptBytes` | Linux `120000` / macOS `500000` / Windows `26000` | Prompt byte limit for argv fallback; raised to `1,000,000` over stdin |
| `useStdin` | `true` | Send prompts via stdin (avoids argv limits and process-list leaks) with automatic fallback |
| `allowExternalCwd` | `false` | Whether `cwd` may point outside the session workspace |
| `allowedRoots` | `[]` | Additional allowed directories for `cwd` |
| `extraArgs` | `[]` | Extra CLI arguments forwarded to `agy` |
| `retries` | `1` | Retry count for transient gateway/rate-limit errors |
| `requireReview` | `true` | Set to `false` to disable turn-closing review interception (`agy_review` remains usable) |

---

## Boundaries & Limitations

- **`agy` cannot see your chat history**: Briefs sent via `agy_consult` must be self-contained (goal, paths, constraints, acceptance criteria).
- **Read-only & workspace boundary**: `agy` always runs with `--mode plan` and cannot mutate files; `cwd` is restricted to the session workspace (`realpath` + `relative`) unless explicitly whitelisted.
- **Soft turn-closing guidance**: The review gate injects a steering instruction rather than crashing the session, so a user who explicitly opts out of review can still close the task.
- **Noise filtering & non-Git limits**: `.idea/`, `.vscode/`, `node_modules/`, and `dist/` are excluded from diffs; non-Git workspace snapshots are capped at 200 files and depth 6.
- **Host permissions stay intact**: This plugin never relaxes the DSH profile's own sandbox or approval policy.
- **Headless CLI boundary**: `dsh-agy` does not read DSH Host config and uses static read-only flags (`--mode plan --dangerously-skip-permissions`). API mode checks only the presence of official credential signals; ADC, billing and authorization remain enforced by `agy`/Google. Trusted repository preflight runs by default and can be disabled with `--no-preflight`; Windows `.cmd` / `.bat` shims are not shell-resolved yet.

---

## Documentation, Testing & Contributing

- **Documentation Index**: [docs/README.md](docs/README.md) (current docs and historical archive)
- **Architecture & Implementation Details**: [docs/DETAIL.en.md](docs/DETAIL.en.md) · [中文](docs/DETAIL.md)
- **English Documentation**: [README.en.md](https://github.com/fuyu1993/dsh-agy-mode/blob/main/README.en.md) · [docs/DETAIL.en.md](https://github.com/fuyu1993/dsh-agy-mode/blob/main/docs/DETAIL.en.md)
- **Verification Baseline**: [docs/VERIFICATION.md](docs/VERIFICATION.md) (history in [docs/archive/verification-history.md](docs/archive/verification-history.md))
- **UI & UX Specifications**: [docs/UI-DEEP-BLUE-WHALE.md](docs/UI-DEEP-BLUE-WHALE.md) · [docs/UI-UX-LEIBOX.md](docs/UI-UX-LEIBOX.md)
- **Development Guide**: [docs/development.md](docs/development.md) (completed versions archived under [docs/archive/](docs/archive/))
- **Contributing & Release Workflow**: [CONTRIBUTING.md](CONTRIBUTING.md) (bilingual commits and release notes required; MIT licensed, see [LICENSE](LICENSE))

Common verification and release commands:

```bash
npm test                                    # Run the full test & contract guard suite
npm run check:client                        # Verify shared client/server sync
npm run check:patch                         # Verify cordis.patch.yml structure & exports
npm run preview:ui                          # Build the standalone UI preview page
npm run release:check -- --notes notes.md   # Dry-run release checks
npm run release       -- --notes notes.md   # Transactional release (npm → push → tag → GitHub Release → verify)
```
