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

The registration model below was verified against installed DSH 0.3.0-rc.4 sources and a real `dsh --profile web` process. `0.4.0-alpha.1` was audited against its upgrade guide; the plugin's actual surface is unaffected (see the v1.1.0 archive in `development.md`):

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
- **DSH 0.4 audit (v1.1.0)**: Both `0.4.0-alpha.1` and `0.3.0-rc.4` upgrade guides were checked; the plugin used no removed interface. `engines.dsh` was widened and route authentication tightened. DSH's Web Server authenticates routes by `auth` (default `required`) through `dsh-client-connection` `webserver/authorize`; neither route declares `auth` (doing so would expose config/orchestration endpoints anonymously). Both handlers receive the third `peer` parameter: when `peer !== undefined`, only `peer?.principal?.kind === 'owner'` is allowed (non-owner → 403; loopback does not matter because reverse proxies can make remote calls look local); with `peer === undefined` (pre-0.2.2-rc.2 hosts or two-argument calls), the legacy `requestRejection` / loopback fallback applies. Host authentication already ran, so handlers do not call `connection.admit(request)`. FIX-10: owner Peers (including remote paired owners) are no longer blocked by loopback checks; non-owner remote policies and real remote pairing remain covered by unit tests, not real-device verification. See `development.md` for line-by-line evidence.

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
- Panel (v1.2.3): `.agy-orch-top` sticks summary and Summary / Process / Config tabs together (`role=tablist/tab/tabpanel`, roving tabIndex, arrow/Home/End keys, `hidden` panels, polling preserves tabs, per-tab `scrollTop`, `aria-live=polite`); top padding/margin zero avoids sticky gaps; ≤560px hides usage summary, ≥720px uses two columns for Summary/Config. Unresolved items link to Review; Plan + todos merge into one `progressbar` section with a folded full plan; empty state has an Open Quick Config CTA. See VERIFICATION for UI-16–20.
- Panel (v1.2.2): `.agy-orch` uses `container-type:inline-size` with 480/360/280px container rules and flex-wrap fallback; long model IDs/paths use `middleEllipsis` with full `title`. Panel (v1.2.1): sticky header; eight collapsible sections (`localStorage['dsh-agy-mode:orch-panel-fold:v1']`) with counts; calls show latest 8 and steps latest 12 by default (running/failed always visible); gate card shows next step, `gate.dirs` per directory (additive snapshot field, max 32 rows, fail → stale → dirty → clean), with directory/file switcher grouping `gate.unresolved` by `finding.file`, `middleEllipsis`, and clickable paths when the host opener exists; older snapshots fall back to file view; dangerous bypass requires reason + second confirmation; findings group by severity, filter new/persisted, show a verdict-colored round timeline, two-line expandable text, clickable `file:line` when available; tool card headers show verdict + severity counts + duration/tokens, errors show classified hints plus folded raw stderr; `MarkdownDocument` offers Preview / Markdown switch (safe React nodes, filters `javascript:` links, supports `file://` via host opener), structured raw review output keeps the switch inside folded details; loading/empty/disabled/unavailable/poll-failure states use `StatusView` (`data-state`), failures show countdown and Retry (one full request, clears error), hub adds `error` / `retryAt`.
- The orchestration page follows session activation, not presets: off with no history shows disabled and closes; history remains readable; preset switches do not falsely invalidate.
- Inactive sessions have zero intrusion: no prompts, git/fs sampling, baselines, closure/subagent interception, or forced interruption, and `agy_*` tools are hidden (or rejected by guards on old hosts). Subagents never see `agy_*` tools, receive no collaboration guidance, yet their file/command changes still dirty the root task's gate and nested delegation remains budget-checked.

## v1.4.0 Review Security, Permission Depth, Repo Fallback & Cross-Process Sync

- **SEC-01 Pre-review redaction**: leaf module `planner/redaction.js` detects private-key blocks (including unclosed PEM), AWS/GCP/GitHub/OpenAI tokens, JWTs, and high-entropy assignments; replaces them with `[REDACTED:<TYPE>]` idempotently. `.env*` (except example/sample/template), `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*` omit content and report only paths. `collectDiff`, `collectNonGitDiff`, untracked content, `work/requirements/evidence`, preflight output, and `artifacts` all share these rules; `.dsh-agy.json` `redactionPatterns` can only append (≤16 patterns, ≤160 chars, unsafe/nested quantifiers rejected); `redactSecrets` in repo config is warned and ignored. Redaction summaries flow to tool results (`redactedCount`, `omittedSecretFiles`), orchestration records, snapshots, and panel.
- **SEC-02 Preflight hardening**: `planner/preflight-security.js` provides a minimal environment allowlist (case-insensitive plus credential-name deny), command hash `sha256(resolve(repoRoot) + NUL + command)`, and head/tail truncation (default 800 + 1600 chars). Repo-sourced preflight (`source: 'repo'`) requires `confirm-preflight` in the panel for each hash; unconfirmed runs publish `pendingPreflight` and throw without spawning. Approved subprocesses use the filtered environment.
- **SEC-03 Official permission engine**: `planner/cli-policy.js` builds three read-only layers (`--mode plan`, optional `--sandbox` + one-shot `--settings '{"enableTerminalSandbox":true}'`, optional session `permissions.deny` denying writes, URL open/download, and `rm`/`mv`/`chmod`/`chown`/`sudo`/`git commit|push|reset|clean|checkout`). `cliTurbo` controls `--dangerously-skip-permissions`; managed-policy rejection gives a diagnostic hint to disable Turbo. Older CLIs rejecting `--sandbox` or `--settings` fall back once per capability and remember. Before spawn, `runAgy` validates `extraArgs`, rejecting writable `--mode auto/accept-edits`, undocumented internal flags, and safety conflicts. Doctor `safety` reflects live config.
- **REV-01 Auto repo review**: default `largeDiffMode: 'repo'`; under `diffMaxBytes` (default 160000) diff is direct; over budget switches to one `scope: "repo"` review with manifest, stat, commits, redaction warnings, and context. Same structured verdict/gate; records trace `autoSwitch` (`from`/`to`/`reason`/`diffBytes`/`diffBudget`). `'strict'` preserves clipping and `PARTIAL REVIEW` locks; the legacy `chunked` compatibility read was removed in v1.8.0; chunk review and cost estimates were removed.
- **REV-02 Structured preflight evidence**: `planner/evidence-parser.js` parses `node --test` TAP, Jest / Vitest, pytest, and `go test` pass/fail/skip/coverage/duration summaries (e.g. `✓ pnpm test · 349 passed · 0 failed · 3.2s`), parsed before truncation and surfaced in structured preflight evidence, prompts, tool results, orchestration records, and panel; fallback is the exit-code summary.
- **REV-07 Prompt tail budget, incremental comparison, Git paths**: `planner/prompt-budget.js` gives work/requirements/evidence/previousFindings/preflight/rubric/visual/repoNotices/incremental independent limits and priority, protects rubric rules from clipping, and marks omitted units. `agy-git.js` `compareDiffSince` suppresses incremental comparison when `clipped === true` or `complete === false` (uses full `allChunks` for reverted, separates shown vs full sets), avoiding false reverted/unchanged. `diffChunkPath` / `unquoteGitPath` support Git C quoting, mixed quoting, spaces, literal ` b/`, rename/`+++`/`---` fallbacks; unparsable chunks are retained with unknown path; glob matching decodes paths first.
- **REL-01 Cross-process lock and window sync**: `state-store.js` wraps read-merge-write with `stateFile.lock` (`wx`, `{ pid, createdAt, writerId }`), verifies revision after writes, uses bounded hot-path backoff then async retry, allows longer wait on `dispose()`, and reclaims dead/timed-out/corrupt locks; Windows supports read/replace retries and partial-file protection. Field-level merges for routes/budgets/baselines plus additive spend/daily stats. `config-runtime.js` lazy-refreshes getters/snapshots/info by stat signature, keeps `routes`/`budgets` views in sync, prefers shared runtime getters, and adds durable `getPreflightApproval` / `setPreflightApproval`.
- **OBS-01 Report export**: zero-dependency client module `src/client/report-export.js` (one of 15 modules; rebuild `client.js`) exposes `buildReviewReport` (normalizes verdict/findings/`file:line`/preflight/round/model/cost/redaction, `schemaVersion: 1`), `formatReviewReportMarkdown`, `formatReviewReportJson`, and `triggerJsonDownload` with filename sanitization and safe no-DOM fallback. Panel and `agy_review` card offer Copy as Markdown / Export JSON; panel also shows preflight summary, redaction count, and pending repo preflight confirmation; old `chunks` / `secondOpinion` fields are tolerated and omitted.
- **Config and UI**: new volatile fields `redactSecrets`, `cliSandbox`, `cliPermissionDeny`, `cliTurbo`, `largeDiffMode` synced through config model/schema/settings Security card; zh/en i18n and panel CSS; state version remains `1` with additive fields such as `approvedPreflights`.

## v1.5.0 Review Loop, Plans & Interaction

- **REV-03 Disputes & false positives**: `agy_review` accepts `disputes: [{ findingId, reason }]`; finding IDs are content-derived `f_<10 hex>`; each finding may be disputed once (memory + review `disputedFindingIds`). Prompts carry disputes/reasons and structured output returns `disputes: [{ findingId, ruling: 'withdraw' | 'uphold', reason }]`; `withdraw` moves findings to `withdrawnFindings` and unblocks, `uphold` marks `disputeStatus: 'upheld'`, missing rulings default to uphold (fail-closed). False-positive stats persist in `state-store.json` `falsePositives` per root (field-merged across windows/restarts; `falsePositiveKey` = sha256 prefix 16 of normalized problem+file); `falsePositiveRubric` builds a ≤240-char rule. Panel actions `mark-false-positive` / `adopt-rubric` / `sync-plan-todos`; `adoptRubric` requires `confirm: true`, validates `.dsh-agy.json` as a regular file ≤32KB (no symlinks/directories), preserves fields, and appends/dedupes rubric (max 10).
- **REV-04 Structured plan & acceptance**: `planner/consult.js` exports `PLAN_SCHEMA`, `validateStructuredPlan`, `renderStructuredPlan`; `agy_consult` `structured: true` applies only to plan tier, passes `--json-schema`, validates and records `{ structured, steps, acceptance, risks }` through `recordPlan`. `planner/review.js` injects the latest plan's acceptance into the prompt; `REVIEW_SCHEMA` adds `acceptance`; missing entries become `uncovered`; `unmet` forces fail and synthesizes a major finding `Acceptance criterion not met [id]: criterion`. `controls.syncPlanTodos` appends steps as `todo/write` events to the root session without involving the model; the panel shows structured steps/acceptance/risks, progress, and Sync to todos.
- **REV-06 Review profiles**: root `review-profiles.js` (5 exports, 4 profiles: security/performance/accessibility/api-compatibility); `.dsh-agy.json` adds `profile` and regenerates schema; invalid explicit `agy_review` profile errors, otherwise trusted repo default applies; prompts include `Review rubric (profile: <id>)` plus profile/repo focus/rubric; results/snapshots carry `profile`; panel shows localized badge. Templates in `docs/rubrics/{node,python,go,frontend}.json`, not published in npm package.
- **REV-08 Text roundtrip**: `renderReview` folds newlines to spaces and emits `Finding id` / `Review profile` / `Acceptance criteria` / `Withdrawn findings` sections; `review-parser.js` supports spaced paths, right-side `:line`, legacy indented multi-line problem/fix continuations (ends at blank/footer/section), and skips new metadata sections; `sync-client-shared.mjs` copies the same parser into client `formatters.js`.
- **UX-02 Draft insertion**: `entry.js` passes host slot `inputActions` into panel and `agy_review` card; button appears only when `insertText` or `setDraft` exists; prefers captured-position `insertText` when both `insertText`/`captureInsertion` exist, otherwise `setDraft`, never `submit()`; failures render `role="alert"`; draft includes `file:line`, problem, fix.
- **UX-05 Accessibility**: quick dialog adds `aria-describedby` pointing at real description, labels/ids for preset textarea and subagent number input, accessible names; refresh failure `role="alert"`, success clears errors and shows `role="status"`. Settings generates `${id}-hint` / `${id}-error` for `NumberInputField`/`TextInputField`, sets `aria-invalid="true"` on out-of-range values and `aria-describedby` including error id (`role="alert"`); policy cards show only active fields.
- **UX-06 Config API and precedence**: `probeModels()` returns `{ refreshed: true, count }` / `{ refreshed: false, reason }` (7 stable reasons), timeout races both `resolveExecutable` and `handle.done`, failures do not touch catalog/timestamp, uses configured `command`; `POST /config { refreshModels: true }` includes the result; `POST /config` returns 404 `session-not-found` for unknown `sessionId` when the host exposes `sessions.get` (GET and hosts without `sessions` remain compatible). `planner/settings.js` `hostedMethod` reads Host values verbatim per method and falls back per missing method; preflight prioritizes Host command+timeout (default 180), trusted repo preflight only when Host has no command, legacy config only when Host has no method; `allowedRoots` remains a union.
- **Verification/release**: see VERIFICATION.md. v1.5.0 released 2026-12-30; `npm test` 683 passing, coverage 96.56% lines / 83.02% branches / 93.73% functions.

## v1.5.1 Slimming: Remove Chunked Review and Second Opinion

- Config/UI: `largeDiffMode` only offers `repo` (default) and `strict`; `secondOpinion` / `secondOpinionModel` removed from schema, reader, settings, and dictionaries; old keys ignored.
- Client: panel no longer renders `review.chunks`, review/finding `secondOpinion`, or special `second-opinion` rows; historical data with these fields is ignored without error.
- Report export: JSON/Markdown omit `chunks` and old `secondOpinion`, tolerate old records.
- Store: `recordReview` stops writing finding/review `secondOpinion`, `review.chunks`, and `costEstimate`; old records remain readable. Optional `autoSwitch` normalization keeps valid `from`/`to`/`reason`/`diffBytes`/`diffBudget`.

## v1.6.0 Shared Server, Read-Only Agents, Account Quota & Observability (released 2026-12-30)

- **PERF-01 Shared local server (stage 1)**: volatile `serverMode: standalone | attach | no-server` (default `standalone`), parsed via `config-model.readServerMode` / `createReader().serverMode()` / `planner/settings.resolveServerMode()`. `attach` passes `--server`, `no-server` passes `--no-server`, `standalone` adds nothing. If the shared server is unavailable/crashes or an older CLI rejects the flag, `runAgy` retries once without it and remembers; config changes reset that memory; no duplicate billing/accounting or lost results. Stage 2 persistent `--input-format stream-json` NDJSON session is deferred because its input protocol is not yet defined by fixtures.
- **PERF-02 Read-only Custom Agent**: volatile `planAgent` / `reviewAgent` (safe name, ≤80 chars, no leading `-`) parsed by `readAgents` / `resolveAgents`, passed as `--agent <name>` by purpose. Missing/unavailable agents or old CLIs fall back once and remember per name; other names still attempted. `extraArgs` rejects managed flags `--agent` / `--server` / `--no-server`. Ships `.agents/agents/dsh-readonly-planner` and `dsh-diff-reviewer` with read-only tool allowlists (no write/exec/browser); settings can probe `agy agents` and explicitly export to repo `.agents/agents/`, never writing home.
- **PERF-03 `agy usage --json` account quota**: `planner/account.js` pure parsing (`parseUsageReport`, `sanitizeAccountText`). `POST /api/agy-mode/usage` runs on click only: personal accounts parse weekly and 5-hour remaining percentages/reset times; Workspace/Team/PAYG normalize to informational Team Quota / Workspace AI Credits summaries, filter consumer 5-hour windows, remove `one.google.com/ai/credits` and `/credits` purchase links, and keep `gemini.admin.google.com` guidance. Low quota only suggests the Frugal scene, never switches automatically; unsupported CLI hides the button and marks the capability matrix.
- **PERF-04 Conversation hygiene**: `POST /api/agy-mode/conversations` runs `agy conversations list --limit 0 --sort size` on demand, returns totals/disk usage/plugin conversations; clean/compact only passes IDs recorded in state file `conversations` (unrecorded request IDs filtered out), then forgets them so later calls cold-start; user conversations are untouched.
- **PERF-05 Orchestration snapshot poll cache**: `orchestration-http.js` caches projected snapshot and serialized bytes by an input signature covering record revision/updatedAt, event sequence/length+last event, activation/preset, routes/budget/defaults, liveChildren, durable gate, false positives, history versions, etc. Unchanged polls skip projection/serialization/SHA-256 and short-circuit to 304; 200 reuses bytes; POST actions always reproject. `cacheStats()` exposes projections/serializations/digests/cacheHits/cacheMisses/notModified; 1200-event × 40 benchmark ~17–24ms first and ~2.3–2.5ms cached, with one projection/serialization/digest.
- **OBS-02 30-day quality trend**: `state-store.js` adds daily `qualityStats` plus `recordReviewMetric` / `recordGateMetric`; `getStats()` keeps today/week and adds `quality` and fixed 30-entry ascending `trend` (first-round pass rate, average rounds, stalls/manual accepts, severity mix, average cost; stale tracked separately and excluded from pass/fail/rounds/first-round/tasks/findings; average cost = input+output+thinking / non-stale first-round tasks). Counters merge additively across instances/restarts; settings renders pure-CSS bar charts.
- **OBS-03 Restart-faithful history**: new `orchestration-history.js` persists compact call/review metadata under `${stateFile}.history/<sha256(rootId)>.json` (≤40 calls, ≤24 reviews, ≤200 roots, 30-day retention), asynchronously coalesced and atomically replaced without blocking state writes; `createOrchestrationStore({ history })` writes on endCall/recordReview and merges on getRecord (live wins, deduped by id/review identity); HTTP/snapshot prefer history and use event logs only for missing categories, preserving exact model/effort/ms/tokens/adaptive/preflight/scope after restart.
- **Verification**: 717 tests passing; `check:client` (15 modules), `check:patch`, `check:schema` pass; see VERIFICATION.md.

## v1.7.0 Team Workflows & Compliant CI Gate (released 2026-12-30)

- **ECO-01 Headless CLI**: adds executable `bin/dsh-agy` (npm `bin` name `dsh-agy`), `headless-review.js`, and shared `review-core.js`; `package.json#files` ships `bin`, `headless-review.js`, `review-core.js`, and `README.en.md`, while `exports` adds `./headless-review` / `./review-core`. `planner/review.js` delegates to `review-core.js` (`loadReviewRepoPolicyCore` / `collectDiffCore` / `collectNonGitDiffCore` / `fetchDiffStatCore`) and exports `REVIEW_SCHEMA` / `gradingRulesFor` so the CLI shares one schema, grading contract, and verdict implementation. The CLI imports no DSH/Cordis module; arguments are `review [--base <ref>] [--format text|json|sarif|github] [--auth-mode local|api] [--cwd <dir>] [--agy <path>] [--no-preflight] [--large-diff-mode repo|strict]`, with `DSH_AGY_COMMAND` and `DSH_AGY_LARGE_DIFF_MODE` environment support.
  - **Dual auth track**: `local` is the default on a personal machine; `CI=1|true|yes` or `--auth-mode api` defaults to `api`. API mode passes `--settings '{"modelProvider":"gemini"}'` on every call and checks only whether official environment variables exist (`GEMINI_API_KEY` / `GOOGLE_API_KEY` / `VERTEX_API_KEY`, `GOOGLE_CLOUD_PROJECT` / `GCLOUD_PROJECT` / `CLOUDSDK_CORE_PROJECT`, `GOOGLE_APPLICATION_CREDENTIALS`); values are never read/logged and OAuth files are never read. CI without compliant credentials, or explicit local under CI, warns and exits 3; a CLI that rejects `--settings` is a hard failure with no local fallback. Personal OAuth is never a fallback.
  - **Review flow**: static read-only flags (`--mode plan --dangerously-skip-permissions`); default `largeDiffMode=repo` collects up to 8 MB and switches to one `scope="repo"` prompt (manifest, stat, commits, context; not partial; can pass/exit 0) when diff units exceed 160000, collection clipped, or untracked files were omitted; `strict` keeps clipping and `PARTIAL REVIEW` locking. By default the trusted merged repository `preflightCommand` runs with a minimal environment and bounded head/tail output, failing before agy starts; `--no-preflight` disables it. SEC-01 redaction and sensitive-file omission are always active.
  - **Outputs and exit codes**: `text`; `json` (`schemaVersion: 1` stable fields); `sarif` (2.1.0 with driver/rules/results/level/locations/partialFingerprints); `github` (separately escaped data/property). stdout contains only the selected format and warnings go to stderr. Exit codes: 0 pass/no changes, 1 review or execution/parse failure, 2 usage error, 3 auth/compliance refusal. Results reuse `validateStructuredReview` / `resolveVerdict` / `renderReview` / finding IDs with `agy_review`.
- **ECO-02 Monorepo layered policy**: `repo-config.js` adds `MAX_REPO_CONFIG_LAYERS=32`, `validateScopedRepoGlob`, `scopeRepoGlob`, and `mergeRepoConfigLayers`. `review-core.js` `policyDirectories` discovers `.dsh-agy.json` from the Git root down the path. Each layer is independently verified by comparing `git ls-tree <baseHead> -- :(literal).dsh-agy.json` with the git blob hash (sha1/sha256) of the working bytes; modified/new/gitignored/invalid/oversized/symlinked layers degrade only themselves with warnings, without discarding trusted ancestors or siblings. Merge semantics: `rubric` / `focus` / `redactionPatterns` append root→leaf, deduplicate, and obey schema caps; nested `ignoreGlobs` / `downweightGlobs` are validated and prefixed with the package directory (idempotent when already prefixed), rejecting absolute paths, `..`, `!` negation, control characters, and Windows drive/UNC/backslash escapes; `profile` / `preflightCommand` take the deepest trusted explicit value or inherit upward. DSH runtime and the headless CLI share this implementation.
- **ECO-03 `--project` / `--remote-agent`**: `config-model.js` adds `readProject` (trim, ≤64, `^(?!-)[A-Za-z0-9][A-Za-z0-9._-]*$`, invalid/overlong silently empty), `readRemoteAgent` (only boolean `true` opts in), and `readNotificationSettings` (default on/30 seconds, clamped 1–3600); `config.js` `Config` adds volatile `project` / `remoteAgent` / `desktopNotifications` / `notificationThresholdSeconds`, and the reader adds `.project()` / `.remoteAgent()` / `.notifications()`. `planner/settings.js` prefers Host methods and does not fall back to legacy for invalid Host values. `planner/cli-policy.js` adds `buildContextArgv` (stable `--project <name>`, `--remote-agent` order) and marks both as managed flags in `extraArgs`. `planner/consult.js` forwards them, falls back once per capability on old CLIs and remembers it without duplicate accounting, and returns `projectFallback` / `remoteAgentFallback` / `notice`; `hostedRemoteAgentsHint` runs before the Workspace hint and gives static administrator guidance to enable Hosted Remote Agents at `gemini.admin.google.com`. The settings page adds `project` / `remoteAgent` in the advanced section, with zh/en dictionary entries and a `remote-agents` tool-error category.
- **ECO-04 English docs**: adds standalone [README.en.md](../README.en.md) and [DETAIL.en.md](DETAIL.en.md); Chinese remains the primary `README.md` / `DETAIL.md`. `README.md` now links the standalone English README through a clickable absolute GitHub URL for npm, the English README links back to Chinese, and `docs/DETAIL.md` / `DETAIL.en.md` link both ways; `package.json#files` ships `README.en.md`. New `test/eco04-english-docs.test.js` (2 checks) guards links, mutual language entry points, `engines.dsh`, and package contents.
- **UX-03 SSE push**: `orchestration-http.js` extracts a shared `computeSnapshot` (GET/POST/SSE reuse the PERF-05 signature, LRU cache, serialized bytes, revision, and 304 path). `GET /api/agy-mode/orchestration` supports `stream=1` / `sse=1` / `Accept: text/event-stream`: it emits `ready`, then `snapshot` only when revision changes (`sinceRev` match suppresses a resend), heartbeat comments every 15s, and checks changes every 1s. Slow consumers (`write=false`) are tracked with a backpressure deadline and disconnected after 15s; while blocked no new events are buffered, and drain recomputes the latest revision. A `streams` set tracks connections; `req`/`res` close/error/aborted and `ctx.effect` clean up; `closeStreams()` and SSE fields in `cacheStats()` are exposed. Client `snapshot-hub.js` prefers `EventSource`, stops polling and aborts in-flight requests after opening, and falls back if no ready/snapshot within 8s; on error/404/405/403/503/unsupported it closes the stream, cleans listeners and handshake timer, and resumes the existing 2s/6s/15s polling with `sinceRev` 304. `refresh` / `refreshAll` / `rebalance` are SSE-aware.
- **UX-04 Desktop notifications**: config adds `desktopNotifications` (default true) and `notificationThresholdSeconds` (default 30, 1–3600). The settings page behavior group adds the switch, threshold, and an **Allow desktop notifications** button shown only when enabled with browser permission `default` and no Host notification capability; permission is requested only from that click or an explicit switch-on gesture, while page load/snapshot updates never call `requestPermission`; denial/unsupported is silent. `snapshot-hub.js` adds pure `createDesktopNotifier` and `requestDesktopNotificationPermission`: sends only when `document.visibilityState==='hidden' || document.hidden`; prefers Host `notifications` (`notify/show/send`), otherwise browser `Notification`. A call notifies once only after being first observed running and finishing as done/error/failed strictly longer than the threshold; canceled calls never notify, historical already-completed calls never backfill, calls completed while visible never fire later, and call IDs are deduped (up to 512). Gate entry into `stalled` / `stopped` is deduped by epoch/rounds/cycle/count, repeated polls do not spam, and leaving re-arms it. Notifications contain only generic title/body text, never prompts, models, files or credentials. `entry.js` discovers a Host notification capability, subscribes to config, calls `snapshotHub.configureNotifications`, and passes `hasHostNotify` to the settings page; `snapshotHub.configureNotifications` keeps SSE/polling alive for a visible subscriber while hidden and notifications are enabled, restoring the hidden-pause behavior when disabled. **Boundary**: notifications require at least one mounted visible snapshot subscriber (orchestration panel or running tool card); an idle session with no subscriber does not start a dedicated watcher.
- **Verification**: `npm test` 771 passing / 0 failing; coverage 95.97% lines / 83.20% branches / 92.86% functions; `check:client` (15 modules), `check:patch`, `check:schema` pass; see [VERIFICATION.md](VERIFICATION.md).

## v1.8.0 Plan-Driven DAG Orchestration & Compatibility Cleanup (released 2026-12-30)

- **ORC-01 structured plan DAG**: `planner/consult.js` `PLAN_SCHEMA` adds optional `dependsOn` (omitted = depend on the previous step; `[]` = parallel root) and `files` (segmented-review scope) to plan steps; `normalizePlanStep` / `renderStructuredPlan` and `orchestration-store.normalizePlanSteps` preserve/normalize them. New `planner/dag.js`: `buildPlanDag` rejects empty plans, duplicate ids, unknown/self dependencies and cycles (Kahn), caps at 40 steps, and returns `nodes/edges/layers/parallel/maxParallel/status`; `normalizeDagRecord` bounds snapshot data; `dagCostSummary` computes the ratio against the node + integration serial baseline (limit 1.2).
- **ORC-01 runtime**: new `planner/dag-runtime.js`. `startDag(rootId)` builds a DAG from the structured plan, checks session activation, the review tier and the delegation budget (`allow/maxChildren/maxDepth`), resolves the DSH `subagents` `spawn` (falling back to `fork`) provider and the live root agent, and dispatches up to `maxChildren` parallel `subagents.startActivation({provider, name, prompt, parent, signal, delivery:'caller'})` calls. After each child completes it runs a non-settling segmented review via `review.executeReview(..., {segment:true, skipPreflight:true, skipPlanAcceptance:true, files})`, filtering diff chunks to the declared scope without touching the gate/baseline. When all steps pass, one integration review captures the directory epoch with `gate.reviewContext` and settles the normal quality gate through `gate.settleReview`; a failed step blocks downstream nodes and skips integration. State is stored with `sharedRuntimeState.recordDag`; `GET /api/agy-mode/orchestration` returns `dag` (or a `derived:true` ready DAG from the plan when no record exists); new `POST ... action:'start-dag'` is in `ORCHESTRATION_ACTIONS`, gate controls expose `startDag`/`cancelDag`, and `interrupt` aborts a running DAG. The root agent is notified on completion. DAG state lives in the in-memory record; after a restart only a ready view can be re-derived from the plan.
- **ORC-01 panel**: `src/client/orchestration-panel.js` adds `DagView`/`DagViewBody` under Plan & Progress (the wrapper has no hooks when no DAG exists, preserving existing hook order): layers of step cards (id/title/status/dependencies/files/subagent/segmented-review summary/error), integration review, cost ratio (`≤1.2x` or over-limit warning) and Start/Rerun buttons; zh/en dictionary entries and CSS were added, and `client.js` rebuilt.
- **ENG-04 compatibility cleanup**: `index.js` exports only `name` / `inject` / `apply` (historical forwarding exports and the legacy bridge call removed); `orchestration-http.js` drops the `liveDescendants` re-export; `planner/settings.js` reads only `diffMaxBytes` / `maxPromptBytes`; `Config` accepts only `largeDiffMode: repo|strict` and rejects `chunked`; `config-model.resolveSessionActivation` drops `legacy-preset`, `planner/activation.js` removes the bridge and `agy` special case, and `config-runtime` / `orchestration-snapshot` / client labels follow. `scripts/smoke-dsh04` C8/F1 reflect the new contract. Migration: `config-model.js` exports `detectLegacyConfig` / `detectLegacyPreset` / `migrationSummary` / `formatLegacyMigrationNotice`; `mountConfig` announces once on first mount via `onMigration` or logging, `GET /api/agy-mode/config` returns a `migration` summary, and the doctor report carries `migration`; historical `agy` preset sessions no longer auto-activate.
- **Verification**: `npm test` 788 passing / 0 failing; `check:client` (15 modules), `check:patch`, `check:schema` pass; coverage and package checks are recorded in [VERIFICATION.md](VERIFICATION.md).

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
