# Antigravity Collaboration (Cross-Mode)

An **Agent-preset-independent** external planning, review, and quality-gate layer for DeepSeek Harness (DSH): the local Antigravity CLI (`agy`) provides judgement, and DSH executes. It overlays Standard / PTC / Creator / Minimal or any custom preset, toggles independently per session, and has zero intrusion in inactive sessions. Quality sign-off belongs to `agy` and is enforced by the plugin instead of letting DSH grade its own work.

[简体中文](DETAIL.md) · [English](DETAIL.en.md) · [README](../README.en.md)

## Relationship to Host Modes

| | Host mode alone | With Antigravity Collaboration active |
|---|---|---|
| Technical judgement | Host persona / tools / workflow | `agy` provides external judgement through `agy_consult` / `agy_review` without overriding the host persona |
| Edits, commands, tests, commits | Host tools | Host tools (unchanged; `agy` is read-only) |
| Quality sign-off | Host self-assessment | Structured verdict from `agy_review` |
| Closing without review | Allowed | Guided back to review (can be disabled per configuration) |
| Models and reasoning effort | Host settings | Three persisted `agy` tiers, editable at any time |
| Subagent budget | Host settings | Persistent defaults + per-task overrides, enforced when delegation tools exist; no false alarms otherwise |
| Live `agy` progress | None | Embedded tool cards show elapsed time and a final verdict |
| Orchestration view | None | Right-sidebar orchestration page labeled with the active host combination, e.g. `Standard + agy` |
| When off | Normal use | Zero injection, zero interception, zero extra subprocesses, and `agy_*` tools hidden from that session |

## Mount Structure (ARCH-01/02)

Since v1.1.0, `cordis.patch.yml` inserts only two Host/profile rows and declares no `@deepseek-ai/dsh-agent-preset`:

```yaml
- id: agy-planner-config   # name: dsh-agy-mode, config row with live-editable volatile fields
- id: agy-planner          # name: dsh-agy-mode/planner, planner runtime
```

The supported DSH range lives in `package.json` `engines.dsh`: `>=0.2.3-alpha.3 <0.5.0-0`. DSH's compatibility gate reads this field (ignoring peer declarations when `engines.dsh` exists) and compares with `semver.satisfies(range, { includePrerelease: true })`; the `<0.5.0-0` sentinel admits `0.4.0-alpha.1` and the whole 0.4 line while still rejecting `0.5.0-0` and later prereleases.

The registration model below was verified against installed DSH 0.3.0-rc.4 sources and a real `dsh --profile web` process. `0.4.0-alpha.1` was audited against its upgrade guide; the plugin's actual surface is unaffected (see the v1.1.0 archive in [development-history.md](./archive/development-history.md)):

- **Tools**: `ctx.tools` inherits root-level registrations down each scope chain, so the five `agy_*` tools registered by the Host planner are visible to Standard / PTC / Creator / Minimal. `ctx.tools.restrict({ deny })` hides inherited tools per session on `agent.ctx`, so an inactive session sees exactly the host preset's tool catalog.
- **System prompts**: Global `ctx.systemPrompt.section/context/variable` registrations are visible to every scope, with the nearest scope winning on name collisions. The plugin uses non-conflicting names (`agy-mode-collaboration`, `agy-mode-startup-policy`, `agy_startup_policy`) and never overrides the host persona. `AssembleContext` carries `agent`/`session`, so text providers gate on session activation and return an empty string when off (no prompt entry and no runtime-context snapshot). DSH 0.3.0-rc.4 Minimal (and Chat) marks the persona `complete: true` / `includeRuntimeContext: false`, calls `suppressRuntimeContext()`, and `dsh-system-prompt` filters contexts with `!runtimeContextSuppressed || entry.required === true`. Both plugin contexts therefore set `required: true`; variables are computed before context filtering, so `{{agy_startup_policy}}` still interpolates in Minimal when active. Both providers return `''` when inactive, and empty sections are omitted without adding tokens.
- **Events**: Unmarked listeners on the root for `tools.guard`, `tools/execute`, `agent/turn-stopping`, `agent/inbox/inserted`, `agent/created`, `agent/disposed`, and `session/event` receive scoped events. Every hook first short-circuits on session activation; inactive sessions perform no git/fs sampling, write no baselines, receive no closure interception, and are not interrupted.
- **Legacy sessions (cleaned up in v1.8.0)**: the `legacy-preset` auto-activation/runtime bridge for `agentPreset: 'agy'` is removed. Historical sessions are no longer silently mapped to the default preset; enable collaboration explicitly with the capsule / `/agy` or configure `enabledByDefault` / `defaultPresets`.

Pure low-level helpers are split into `agy-git.js` (prompt budget, `git status`/diff parsing, untracked filtering, non-Git snapshots), `shared.js` (zero-dependency leaf helpers such as `boundedSet`, tool sets, `liveDescendants`, `findRepoRootSync`), and `review-parser.js` (the single `agy_review` text parser, synced into the client by `scripts/sync-client-shared.mjs`). `index.js` exports only the Cordis plugin contract (`name` / `inject` / `apply`) and no longer forwards historical helpers (v1.8.0 ENG-04), while `config-model.js` is the single source of truth for `resolveSessionActivation` / `resolveSessionActive` and activation defaults.

## Cross-Mode Activation State (ARCH-03)

Activation is orthogonal to the Agent preset and uses global/preset defaults plus per-session overrides:

- **Global/preset defaults**: Volatile fields `enabledByDefault` (default `false`) and `defaultPresets` (one host preset ID per line, e.g. `standard`, `ptc`) on the `agy-planner-config` row, writable from the settings page, quick dialog, and `POST /api/agy-mode/config`.
- **Per-session override**: `state-store.js` persists `activation` (`rootId → boolean`, 200-root LRU); `agyRuntimeState` exposes `getActivation/setActivation/clearActivation/onActivationChange`. Child sessions resolve through the `parentSession` chain to the task root.
- **Precedence**: `resolveSessionActive(rootId, preset, defaults)` resolves explicit session override (`session`) > preset default (`preset-default`) > global default (`global-default`). `GET/POST /api/agy-mode/config` returns `active` and `activeSource` and retains `preset`; orchestration snapshots carry the same fields.
- **Preset switches preserve activation**: `config-runtime.js` listens to `agent-preset/selected`. If a session was active only through `defaultPresets`, the new preset is not in the list, and no explicit override exists, the runtime writes an explicit `true` override. Explicit `false` is never overwritten.
- **Old state files**: documents without `activation` load as an empty map; `preset === 'agy'` no longer grants implicit activation—enable it explicitly or configure host-preset defaults.

## Non-Intrusive Dynamic Prompts (ARCH-04)

The old `persona.prefix` and `plan-mode.section` from `preset-agy` are gone, replaced by Host-level dynamic `systemPrompt.context` entries:

- `agy-mode-collaboration` (order 120, `required: true`): generalized collaboration rules—separation of judgement and execution, three-tier cost policy for `agy_consult`, and `agy_review` sign-off/gate rules. It explicitly states that it overlays the current Agent mode and respects the host persona, tool catalog, and workflow. `buildCollaborationGuidance({ planModeActive, delegationAvailable })` adds the plan-first section only when the host plan mode is active (resolved from `agentPresets.serviceFor(agent, 'planMode')`, preferring pending state; false on Minimal/Chat without the service) and switches wording when no delegation tools exist; `run_code` counts as delegation-capable because PTC top-level code can call the `subagent` binding.
- `agy-mode-startup-policy` (order 125, `required: true`) and variable `agy_startup_policy`: carry saved route/budget startup policy; the variable registration remains for callers and tests that depend on it.

Both providers check activation before producing content; inactive sessions return empty strings and leave the host preset untouched. Subagent assembly is also empty (including the variable); only the root agent receives collaboration guidance and startup policy, and all `agy_*` tools are root-only. Registrations live in the global layer and never overwrite a same-named host section. The historical `COLLABORATION_GUIDANCE` export remains for compatibility.

## DSH 0.3 Runtime Compatibility Fixes (v1.1.0 Boundary Audit)

- **Minimal prompt survival**: Both contexts set `required: true`, so Minimal/Chat (`runtimeContextSuppressed === true`) still renders both active prompts and interpolates the startup-policy variable, while inactive sessions render zero length.
- **Legacy `agentPreset: 'agy'` bridge (removed in v1.8.0)**: `installLegacyPresetBridge`, `mountLegacyBridge`, and the `legacy-preset` activation branch are gone; historical `agy` preset sessions are neither auto-mapped nor auto-activated.
- **Tool execution fields and `workdir`**: DSH 0.3 `tools/execute` emits parameters at `execution.arguments` (older test doubles use `execution.args`); the planner reads `execution.args ?? execution.arguments`. `resolveCwd(args, exec)` picks an explicit `cwd` (absolute or session-relative), otherwise resolves `bash` / `pwsh` `workdir` relative to the session workspace (`workingDirectory.get(session) ?? session?.header.cwd ?? process.cwd()`), otherwise the session working directory, then validates containment for explicit `agy_consult` / `agy_review` `cwd`. All `execution.args` references were audited.
- **DSH 0.4 audit (v1.1.0)**: Both `0.4.0-alpha.1` and `0.3.0-rc.4` upgrade guides were checked; the plugin used no removed interface. `engines.dsh` was widened and route authentication tightened. DSH's Web Server authenticates routes by `auth` (default `required`) through `dsh-client-connection` `webserver/authorize`; neither route declares `auth` (doing so would expose config/orchestration endpoints anonymously). Both handlers receive the third `peer` parameter: when `peer !== undefined`, only `peer?.principal?.kind === 'owner'` is allowed (non-owner → 403; loopback does not matter because reverse proxies can make remote calls look local); with `peer === undefined` (pre-0.2.2-rc.2 hosts or two-argument calls), the legacy `requestRejection` / loopback fallback applies. Host authentication already ran, so handlers do not call `connection.admit(request)`. FIX-10: owner Peers (including remote paired owners) are no longer blocked by loopback checks; non-owner remote policies and real remote pairing remain covered by unit tests, not real-device verification. See [development-history.md](./archive/development-history.md) for line-by-line evidence.

## Cross-Mode Interaction (ARCH-06)

- **Capsule**: `conversation.hero.options` and `conversation.session.header.actions` render the `agy` capsule in every host mode. Inactive: muted `agy · off` (`agy-pill-off`), one click enables the session. Active: highlighted (`agy-pill-on`), opens the quick configuration popover and shows the `◈ Orchestration` entry.
- **`/agy`**: Always available in every mode. Its first item toggles collaboration for the session; when active it also offers the orchestration panel, one-click scenes, three-tier models, and subagent controls. When off, only the toggle, environment diagnostics, and full settings entry remain.
- **Quick configuration dialog**: Adds the **Enable Antigravity Collaboration for this session** switch (writes only the `sessionActive` override) and global/per-preset default controls (written on global save or when **Also save as global default** is checked), and displays the active source.
- **Plugin page**: Adds the default activation section editing `enabledByDefault` and `defaultPresets`; `settings/document-updated` makes the Host runtime re-resolve activation and synchronize online Agents' tool visibility.
- **POST write paths**: `active` (session or global by `scope`), `sessionActive` (`true`/`false`/`null`), `clearActive`, `activation: { enabledByDefault, defaultPresets }`, and `clearSession` are independent and do not clobber each other.

## Start Work Immediately: Saved Defaults, Questions Only When Needed

Three `agy` tiers and the subagent budget persist on `agy-planner-config`, so a new task starts from saved values instead of a question sequence. The mode publishes this state as `agy_startup_policy`, telling DSH to start immediately and use `ask_user_question` only for real ambiguity.

Turning off **Use saved defaults (skip startup confirmation)** restores the old flow: call `agy_models`, ask once with `ask_user_question` for tiers, budget, and missing specifics, then record the answers via `agy_routes` / `agy_delegation_budget`.

The subagent guard is always active: per-task answers win, otherwise persistent defaults apply, and live child count and caller depth are enforced in real time.

## Configure Without Opening the Plugin Page

All three entry points write the same Host route (`GET/POST /api/agy-mode/config`):

- the `agy` capsule beside the home mode selector (`conversation.hero.options`);
- the same capsule in the session header (`conversation.session.header.actions`);
- the `/agy` slash command (searchable models and subagent budget controls).

Before a conversation starts, writes affect global defaults; during a conversation they become this session's override and can optionally also become the global default. Session overrides show a dot on the capsule and can be reset to global defaults.

## Live Progress and Interruption

`agy_consult` and `agy_review` register a `tool.call.toolview`, so the conversation row shows tier badge, model, and elapsed time, followed by the verdict (`PASS`, `PASS with notes`, `FAIL`) and a collapsible findings list. Token usage is returned as `agy so far: …` with each answer. Running cards show the latest activity (step number, type, status, short output): `runAgy` reads stdout incrementally by offset, passes only complete lines to the parser, and throttles `step_update` writes to the shared record. Cross-turn overview lives in the right-sidebar orchestration page, not the conversation stream; the old running dashboard was removed.

A real user message during a call triggers `agent/inbox/inserted`, aborts the active `agy` subprocess, and returns an interruption notice so DSH can answer the new message first. Collapsed notifications (`source.kind === 'plugin:agy-mode'`) do not trigger this; the plugin page has a switch.

## Orchestration Panel

The right-sidebar orchestration page answers how the current task is divided. It is composed of small modules with explicit visibility boundaries:

```text
index.js (Host planner) ──writes┐
                                ├─ orchestration-store.js (shared record, Symbol/service singleton)
config-runtime.js (Host config) ┘                    │
                                                     ▼
                            orchestration-snapshot.js (pure: events + record → snapshot)
                                                     │
                                                     ▼
                 orchestration-http.js (GET /api/agy-mode/orchestration)
                                                     │
                                                     ▼
                        client.js (right-sidebar tab: poll → three tabs)
```

- **Shared record** (`orchestration-store.js`) lives on `agyRuntimeState`, the same object as `agy_routes` / `agy_delegation_budget`. The planner writes calls, plans, reviews, gates, live activity, repo-policy summaries, and turn counts; the Host config row's panel route reads them. Records are bounded snapshots (40 calls / 24 reviews / 200 task roots) and reads return deep clones. The live record is not persisted: after restart, calls/reviews/plans are reconstructed from logs, while the durable gate half is hydrated before publication so the first screen shows unresolved gate state.
- **Snapshot assembly** (`orchestration-snapshot.js`) is pure: `buildOrchestrationSnapshot({ events, record, defaults, routes, budget, … })`. It prefers the live record and otherwise reconstructs calls, review rounds, plans, and gates from session events, marking sources in `derived`. Derived gates are weaker (reads can look like writes), so the route passes `derived.gate` to the client and the panel labels it **from session log**.
- **Route** (`orchestration-http.js`) serves `GET` snapshots and `POST` user controls. Both reuse config routes' authentication and `POST` adds a same-origin check. Revision combines record revision and snapshot digest; unchanged `sinceRev` returns `304`; any record write (calls, gate, activity), route/budget/default change, subagent change, or preset switch invalidates the digest. Child requests resolve to the task root. Missing `sessionId` → 400, unknown session → 404, missing bridge → 503, missing runtime controls → 409.
- **Client** (`client.js`) uses `createSnapshotHub()` for one polling channel per session (timer, in-flight request, `revision`, latest snapshot; panel and running tool cards subscribe by reference, and the channel stops/aborts when the last subscriber leaves). It registers `sidebar.right.pane.tab` and `.title` with `kind` `agy-mode/orchestration`, `id` `dsh-agy-mode/orchestration`. No `guide` entry is registered so the guide does not advertise a page in every mode. Entry points are limited to the three mode-specific ones: header `◈ Orchestration`, `/agy`, and the plugin page button.

Activation gating is preset-independent: `◈ Orchestration` visibility uses the unified activation model; routes and snapshots compute `active` / `activeSource` for any preset and include `preset` and `hasHistory`; only `active: false && hasHistory: false` shows the disabled state and closes the tab, while historical data remains readable with a banner.

The three `ORCH_TAB_IDS` tabs are: **Summary** (default)—**Quality Gate** (status, rounds, unreviewed dirs, closure interception, next step, per-directory / per-file summary, active `.dsh-agy.json` state, four manual controls; unresolved items show counts linking to Review), **Review** (latest round and revisitable round timeline), **Plan & Progress** (todo progress bar + `todo/write` list + expandable `agy` plan versions with Preview / Markdown switch). **Process** shows usage, live activity, **agy Calls** (tier, model, duration, tokens; failures expand raw errors), and **Steps**. **Config** shows effective **Seats** for all tiers with override source (click to open quick config) and active **Subagent Budget** with live child count.

Four **user-only** manual controls (never registered as tools): **Abort running agy**, **Reset agy conversation** (shows `continued 7/12 turns`), **Accept & bypass** (only when gate is `stalled` after the round cap; requires reason and confirmation; future real edits re-dirty the gate), and **Reset rounds & continue fixing** (keeps unresolved findings, resets rounds). They are plain functions published to `agyRuntimeState.controls` and invoked directly by the Host route's `POST`, so the model has no reachable entry point. Finding false-positive reports, rubric adoption (inline second confirmation), and Sync to todos are also user-click-only.

## Durable Task State

`state-store.js` writes task state to `$DSH_HOME/agy-mode-state.json` (atomic writes, 250 ms debounce, bounded to 200 task roots / 400 baselines / 30 days of stats). It stores conversation ID, turns and invocations, usage high-water marks, task-start `HEAD`, cumulative spend, daily usage, route/budget overrides, per-root activation overrides (since 1.1.0), last CLI `init` tool count, and the durable half of the quality gate (up to 32 dirty dirs, 12 unresolved/previous findings, rounds, acceptance cycles, stall and manual-bypass reasons; since 1.0.3). It deliberately does not persist in-flight review counters or the per-round nudge cursor; in-flight calls and non-Git file snapshots are transient.

Writes are **read-merge-write** with a monotonic `revision` and per-instance `writerId` (since 1.0.3): two DSH windows sharing a profile can coexist; key/value maps use last-writer-wins per dirty/deleted key, while additive counters rebuild from disk base plus local pending deltas so totals are never double-added. On Windows, busy `rename` retries with backoff and falls back to `copyFileSync` replacement without a delete-then-rename gap.

`createRuntimeState()` on the Host row shares one object across session/route/budget/activation state and panel routes. The planner hydrates its synchronous maps at startup and mirrors every write back; the store returns deep clones so local mutations cannot corrupt future writes. `activation` participates in per-key merge and LRU trimming like `routes` / `budgets` / `gates`.

## Repository-Level Review Policy

`.dsh-agy.json` (in the review directory, normally the repo root) travels with code and can append rubric, default focus, ignore/downweight globs, preflight commands, and redaction rules. Parsing is bounded and rejects symlinks, oversized files, and path escapes. Security decisions:

- `allowedRoots` in this file is ignored: `agy` runs read-only with permission flags that could read arbitrary directories, so a repository file must not widen the sandbox. Extra read roots only come from the plugin page.
- `preflightCommand` runs only when the user explicitly enables repository preflight and `.dsh-agy.json` was not modified by the current task. More generally, if that file appears in the task diff, all of its preflight, ignore, and downweight rules are disabled, and the prompt says the file was modified. Rubric/focus are also dropped so tampered rules cannot steer review.
- Trust is fail-closed (1.0.1): `trusted` requires the file to be clean in the working tree **and** `git diff baseHead -- .dsh-agy.json` to be empty, where `baseHead` is the task baseline normalized to the repo root (`baselineDir()`). Without a baseline, trust is never assumed; rules are disabled with a reason (`changed-since-baseline` / `dirty` / `no-task-baseline` / `git-failed`). This prevents a task committing at the repo root while reviewing `cwd: .../packages/a` from missing its baseline.

`ignoreGlobs` matches skip diff content and untracked file content and report skipped counts in the prompt; `downweightGlobs` only affects clipping priority for large diffs, not whether content is reviewed. Since 1.0.3, the effective trust outcome is published to the orchestration panel and quick dialog: `trusted` lists active fields and ignored path count; `degraded` gives the reason; parse failures show `invalid`; disabled loading shows `disabled`; absent files render no row. Doctor `repoConfig` searches upward from the repo root and merges live runtime conclusions when available.

## Adaptive Fast Review and Cost Guardrails

`adaptiveReview` (default off) routes only first-round, diff-scope, no-explicit-model/effort, no-attachments, unclipped, non-sensitive **docs-only** changes (default ≤ 400 lines, ≤ 20 files; `adaptiveDocsMaxLines` adjustable) to the `consult` tier. Tiny **source** diffs require separate `adaptiveTinyCode` (default off, `adaptiveMaxLines` 30): a few lines can still be auth, condition, or SQL bugs. The contract and gate stay identical (`REVIEW_SCHEMA`, `resolveVerdict`); only the model changes, and the footer, review record, and panel show `adaptive: consult (…)`.

`softCallLimit` / `softTokenLimit` are soft: exceeding them appends `⚠ agy budget warning` to tool results and marks `costGuard` in the snapshot, but never blocks calls. Token accounting uses **input + output + thinking** (since 1.0.1). Daily usage is persisted and the settings page shows today and last 7 days in two five-metric grids (calls, input, output, thinking, cache hit rate), highlighting limits and offering manual refresh.

## Manual Doctor

`POST /api/agy-mode/doctor` uses the same authentication as writes. It runs zero-quota probes: `--version`, `--help` (flags `stdin` / `stream-json` / `json-schema` / `--disable-slash-commands` / `--add-dir`, plus the 1.6.x `capabilities` matrix: `sandbox` / `settings` / `server` / `agent` / `streamJsonInput` / `usage` / `conversations`), and `models` (login + model count); when `agy server` is supported it also runs `agy server status` (`server: { supported, active, status }`). The report includes `safety` posture (`readOnlyMode` / `sandbox` / `turbo` / `permissionDeny` / `sharedServer` / `customReadOnlyAgent`), sharing the `CLI_SAFETY` definitions used to build actual argv. Tool count comes from the latest real `init` event persisted in state, so cold start shows “not observed”. The plugin page and `/agy` render grouped checklists (version / login / catalog / capabilities / safety / runtime) with suggestions and copyable raw JSON; legacy reports fall back to `doctorLines`. No background polling and no prompt calls.

## Plan Versions and Finding Evolution

`recordPlan` keeps the latest 5 versions; `plan` remains the latest for old readers; event logs reconstruct versions too. The panel shows version chips when there is more than one.

Finding evolution compares only within the same review cycle: normalize file case and slashes, then match greedily one-to-one when line distance ≤ 5 and problem Jaccard ≥ 0.35, or Jaccard ≥ 0.6 without line numbers. Matches are **persisted**, unmatched new findings are **new**, and unmatched previous findings become `resolvedFindings`. After a pass, a new cycle is not compared against the previous review.

## Workflow

1. DSH reads the repo and writes a self-contained brief.
2. `agy_consult` returns an implementation plan (plan tier). `agy` sees the repo but not the chat history.
3. DSH implements with its own tools and verifies using the project's normal checks.
4. `agy_review` returns a structured verdict.
5. Fix blockers/majors and re-review; report minors honestly.

The mode enforces step 4 for workspace-mutating turns: closure is guided back until `agy_review` runs. This is steering, not a hard failure, so a user who explicitly opts out can still finish.

## Review Contract

`agy_review` passes a JSON Schema through `--json-schema` and reads `structured_output`:

```json
{
  "verdict": "pass" | "fail",
  "summary": "...",
  "findings": [{ "severity": "blocker|major|minor|nit", "file": "...", "line": 1, "problem": "...", "fix": "..." }]
}
```

The plugin, not the model, decides the verdict: any blocker or major forces `fail`; a minor-only pass renders `PASS with notes`; missing structured output is an explicit tool error rather than a guessed pass.

### Local Preflight Before Review

`preflightCommand` (Host row, editable in settings) runs in the review directory before diff collection. Failure or timeout (default 180 s) returns exit code and log tail without starting `agy`, spending quota, or counting a review round; success includes command, duration, and log tail in the review prompt and records/results.

The prompt limits `agy` to the original requirements, so restrictions not covered by requirements are only minor rather than blocker. Observed effect: the same intentionally loose code changed from `fail` (major) to `pass` (minor) after adding that constraint.

### Failed Verdict Keeps the Gate Closed

Review failure means unfinished work, not a clean gate. The gate opens only on `pass`; until then, closure is redirected with the remaining findings listed. A `fail` with no findings is still locked as one major. After `maxReviewRounds` consecutive failures, automatic guidance stops and asks the agent to report the disagreement honestly, capping stuck loops at three calls rather than burning quota indefinitely.

### Diff-First by Default

The plugin collects changes itself—`git diff HEAD` plus porcelain status—and puts them in the prompt, along with the author's description when present. The review target is the diff, not the description.

Evidence: reviewing the same diff in the prompt cost 10,913 tokens, while letting `agy` rediscover changes from the repo cost 10,807 tokens and answered after one turn without reading a file. The cost was identical and the answer was not verifiable. Use `scope: "repo"` for cross-file caller tracing.

### Large Changes: Automatic Repo Review by Default

`diffMaxBytes` defaults to 160000 bytes. `largeDiffMode` has two valid values:

- `repo` (default): within budget, send the diff directly; over budget, make one `scope: "repo"` call with the change manifest, `git diff --stat`, commits, redaction warnings, and all context so `agy` reads the checkout as needed. It still uses the `review` tier, `REVIEW_SCHEMA`, and quality gate; records carry `autoSwitch: { from, to, reason, diffBytes, diffBudget }`.
- `strict`: preserves `V1.1.1-FIX-05` clipping; omitted files mark the review `partial` and lock the gate as `PARTIAL REVIEW`.

Legacy `largeDiffMode: "chunked"` mapped to `repo` in v1.5.1; v1.8.0 ENG-04 removes that compatibility read entirely; chunked review (`planner/chunked-review.js`), cost estimates, panel chunk lists, and export sections were removed.

## Cost

Three tiers exist because one effort for every call is either wasteful or too shallow:

| Tier | Used by | Default |
|---|---|---|
| `plan` | `agy_consult` (default) | `gemini-4-hydrogen` / `high` |
| `consult` | `agy_consult` with `mode: quick` | `gemini-3.8-flash` / `low` |
| `review` | `agy_review` | `gemini-4-hydrogen` / `high` |

Two facts shaped the design. First, every `agy` call carries roughly 10.8k fixed input tokens, so the levers are **how many calls** and **which tier**, not wording. Second, `agy` resumes conversations (`--conversation`), so follow-ups need not rediscover the repo.

Conversations belong to the task root and are shared across tiers. Changing directories, exceeding `maxConversationTurns`, or a CLI that cannot resume drops the conversation (the non-resumable call retries cold rather than failing the task).

Spend accumulates per task and reports `agy so far: N call(s), X in (Y% cached), Z out[, T thinking]`. `X` is only uncached new input; `cache_read_tokens` is the other half (observed `input: 28502 / cache_read: 57416`), so hit rate is `cached/(input+cached)` without a 100% cap; `thinking` counts toward totals and soft limits. Resumed `result.usage` is conversation-cumulative, so `stream-parser.netUsage()` subtracts a persisted per-conversation high-water mark and records only the increment.

### Model IDs with Built-In Effort

`agy` model IDs may end in an effort (`gemini-4-hydrogen-high`); passing `--effort` then conflicts. Suffixed IDs win and the effort argument is dropped; unsuffixed IDs (family names, orchestration models) receive `--effort`. To switch effort for a tier, use an unsuffixed ID.

## Requirements & Limits

- Local `agy` must be installed and authenticated; the plugin translates stderr login errors into login guidance. Account restrictions / ToS warnings and Google Workspace / Gemini Enterprise AI Credits, spending limits, or admin-disabled models are fast failures (zero retries, conversation preserved): the former points to official Antigravity appeal documentation; the latter directs users to `gemini.admin.google.com` with no consumer `/credits` purchase links.
- `agy` always runs `--mode plan`; even with permission flags it cannot modify the repo (verified).
- `agy` cannot see chat history; prompts must be self-contained.
- When the CLI accepts it, prompts go through stdin (`--input-format text`) to avoid argv limits; older CLIs fall back once to `--print` and stay there.
- Non-Git workspaces use bounded file snapshots (200 files, depth 6), filtering editor/build output like Git paths.
- Persistent budgets are defaults; per-task routes, budgets, activation overrides, and gates are persisted and restored across Host restarts.
- Every consult costs time and quota; large changes are best reviewed once.
- Task state lives in `$DSH_HOME/agy-mode-state.json`: conversations, baselines, spend, routes/budgets, and durable gate state survive restart; in-flight calls and non-Git snapshots do not.
- `.dsh-agy.json` review-fairness fields (preflight, ignore, downweight) apply only when the file is untouched by the task; `allowedRoots` is never read from it.
- Adaptive review is off by default and only affects first-round, no-explicit-model, attachment-free, unclipped docs/tiny changes.
- Cost limits are soft warnings, never blockers; cumulative stats live in local state and clear with the file.
- The orchestration panel is a view and does not decide gates; abort, reset conversation, bypass, and reset rounds are user-click-only and have no tool entry. Its live record clears on Host restart; reconstructed parts are labeled.
- Panel (v1.2.3): `.agy-orch-top` sticks summary and Summary / Process / Config tabs together (`role=tablist/tab/tabpanel`, roving tabIndex, arrow/Home/End keys, `hidden` panels, polling preserves tabs, per-tab `scrollTop`, `aria-live=polite`); top padding/margin zero avoids sticky gaps; ≤560px hides usage summary, ≥720px uses two columns for Summary/Config. Unresolved items link to Review; Plan + todos merge into one `progressbar` section with a folded full plan; empty state has an Open Quick Config CTA. See [verification-history.md](./archive/verification-history.md) for UI-16–20.
- Panel (v1.2.2): `.agy-orch` uses `container-type:inline-size` with 480/360/280px container rules and flex-wrap fallback; long model IDs/paths use `middleEllipsis` with full `title`. Panel (v1.2.1): sticky header; eight collapsible sections (`localStorage['dsh-agy-mode:orch-panel-fold:v1']`) with counts; calls show latest 8 and steps latest 12 by default (running/failed always visible); gate card shows next step, `gate.dirs` per directory (additive snapshot field, max 32 rows, fail → stale → dirty → clean), with directory/file switcher grouping `gate.unresolved` by `finding.file`, `middleEllipsis`, and clickable paths when the host opener exists; older snapshots fall back to file view; dangerous bypass requires reason + second confirmation; findings group by severity, filter new/persisted, show a verdict-colored round timeline, two-line expandable text, clickable `file:line` when available; tool card headers show verdict + severity counts + duration/tokens, errors show classified hints plus folded raw stderr; `MarkdownDocument` offers Preview / Markdown switch (safe React nodes, filters `javascript:` links, supports `file://` via host opener), structured raw review output keeps the switch inside folded details; loading/empty/disabled/unavailable/poll-failure states use `StatusView` (`data-state`), failures show countdown and Retry (one full request, clears error), hub adds `error` / `retryAt`.
- The orchestration page follows session activation, not presets: off with no history shows disabled and closes; history remains readable; preset switches do not falsely invalidate.
- Inactive sessions have zero intrusion: no prompts, git/fs sampling, baselines, closure/subagent interception, or forced interruption, and `agy_*` tools are hidden (or rejected by guards on old hosts). Subagents never see `agy_*` tools, receive no collaboration guidance, yet their file/command changes still dirty the root task's gate and nested delegation remains budget-checked.

## Release History

Release notes for v1.4.0 through v1.8.0 are archived in [archive/release-history.en.md](./archive/release-history.en.md). Current behavior is defined by this document and the README.

## Verification

See [VERIFICATION.md](VERIFICATION.md).

## Default Routes

Each tier has its own model and effort on `agy-planner-config`, hot-updated from settings:

| Tier | Used by | Default |
|---|---|---|
| `plan` | `agy_consult` (default) | `gemini-4-hydrogen` / `high` |
| `consult` | `agy_consult` with `mode: quick` | `gemini-3.8-flash` / `low` |
| `review` | `agy_review` | `gemini-4-hydrogen` / `high` |

`agy_consult` with `mode: "review"` uses the `review` tier (early versions fell into `plan`, ignoring the separate review route) while still recording under tool name `agy_consult`.

Fields are volatile, so changes apply to the next call without a new session. Precedence: per-call `model`/`effort` > per-task `agy_routes` > plugin page > built-in defaults. Startup policy and quick-config capsule read the same resolution and stay consistent.

## Entry Points & Quick Configuration (v1.2.2)

- **Capsule** (`QuickConfigPill`, shared by home hero and session header): active state overlays up to three indicator dots (session override / running / gate attention); `title` / `aria-label` summarize all three tiers (with effort and disabled states), activation source, gate summary, and status; both places use `shortModel` and shared `[data-placement]` truncation CSS. State comes from `useOrchestrationSnapshot(sessionId, false)` reading the shared snapshot channel passively; the capsule does not poll. Running/gate state comes from the channel cache already maintained by the panel or a running tool card. `◈ Orchestration` (`OrchestrationEntryButton`) reads the same cache and shows an unresolved-count badge when > 0.
- **Quick configuration dialog** (`QuickConfigDialogHost`): 680px wide, sections separated by rules rather than nested cards; explicit save scope segmented control (this session / global default; blank session → global only). This-session payload stays `scope:'session', alsoSaveDefault:false`; global is `scope:'global', alsoSaveDefault:true` with `activation`; `sessionActive` is sent only when toggled. Scene cards show only name, positioning, and selected state; applying writes `model` / `effort` into the draft without re-enabling disabled tiers; full route preview stays in the DOM (`aria-describedby`) but appears only on selected/focused cards; the bottom **pending changes** preview diffs draft vs effective values. Default activation policy, subagents, and behavior live in native `<details class="agy-quick-fold">` folds (fields remain in DOM; `details.open` is user-controlled). When dirty, the sticky footer shows unsaved changes; close/overlay/Esc show a Continue editing / Discard confirmation (`role="alert"`); `aria-labelledby="agy-quick-title"` hooks were prepared for UX-05.
- **`/agy` menu**: toggle (`__toggle_active__` first, plus Reset conversation / Open orchestration panel) → scenes → three tier models (section titles show once `model · effort · source`; rows detail is only Using / Switch to this model) → subagents → diagnostics/config. When inactive, scene/tier group titles show the reason and rows remain selectable no-ops.

## Editable Settings on the Plugin Page

`agy-planner-config` is the Host config row (root export `dsh-agy-mode`, `config.js`): `Config` declares only volatile fields and registers no tools/hooks; it publishes the reader (`agyModeDefaults`) and shared runtime state (`agyRuntimeState`) on Host context. `agy-planner` (`dsh-agy-mode/planner`) is the second Host row and reads the latest config via `ctx.get('agyModeDefaults')` and shared overrides/gates/sessions/activation via `ctx.get('agyRuntimeState')`.

Volatile fields are stable references updated by Loader, and readers unwrap at call time; capturing values in `apply` would freeze the very values the settings page wants to change.

The plugin page (`client.js` `SettingsCard`) only presents controls: brand header with inline SVG, five collapsible groups (status overview / models & scenes / collaboration behavior / review & security / diagnostics; last two collapsed by default, persisted in `localStorage['dsh-agy-mode:settings-fold:v1']`). Status tiles show activation source, doctor summary, today's usage. The three-tier matrix is one `.agy-matrix` card; each row has enable + tier / searchable model combobox / effort, and wraps to two rows at container ≤560px; model/effort help renders once under the matrix. Model combobox accepts manual IDs; save feedback is per-field (saving → saved → fade, failures error in place and roll back to the effective snapshot); number/text inputs commit after 450ms debounce or blur/Enter, out-of-range values get local validation hints. Usage is a two-column five-metric grid; doctor is a grouped checklist. No new routes, background requests, config names, or gate semantics.

The reader also exposes `.delegation()`, `.behavior()`, `.preflight()`, `.reviewPolicy()`, `.guardrails()`, `.cli()`, `.repo()`, `.activation()`, and `.all()`, so budget, preflight, adaptive policy, soft limits, CLI integration, repo policy, and activation defaults reach callers through one object while legacy `agyModeDefaults(tier)` stays compatible.

The config row listens for `settings/document-updated`: after the settings form writes `enabledByDefault` / `defaultPresets`, the Host runtime notifies the planner to resync online Agent tool visibility and the next turn's prompts.

### Why the Root Entry Is the Config Row

The browser half is discovered through Loader rows: `client-modules` tightens `exactPackageSpecifier` on the row `name`, returning empty for anything containing `/` (subpath, path, scheme). Only a row named exactly `dsh-agy-mode` carries this package's `./client` bundle. The root export (`dsh-agy-mode`, `config.js`) is the config row; the planner is mounted on the same package's `dsh-agy-mode/planner` subpath. Both live at Host level; there is no preset row.

## Patch Structure & Export Consistency Guards (ARCH-02)

`npm run check:patch` (`scripts/check-patch.mjs`) replaces the old Standard preset drift check: it parses `cordis.patch.yml`, requires exactly two Host rows `agy-planner-config` and `agy-planner`, forbids `preset-agy` / `@deepseek-ai/dsh-agent-preset` mirroring, verifies both plugin names resolve through `package.json#exports` to existing modules exporting `name`/`apply`, verifies config keys in the patch are read by the corresponding row, and checks all export targets are covered by `package.json#files`. `test/patch-structure.test.js` covers success and failure paths (reintroduced mirror, missing/incorrect rows, unknown keys, missing targets). A real `dsh --profile web --dump-config` also confirmed both rows in the composed Host profile.
