# Antigravity planner mode

An agent mode for DeepSeek Harness that inherits Standard mode and splits the
work: the local Antigravity CLI (`agy`) owns judgement, DSH owns execution.
Quality sign-off is agy's, enforced by the mode rather than left to DSH's own
opinion of its work.

## What is different from Standard

| | Standard | This mode |
|---|---|---|
| Technical judgement | DSH | `agy` |
| Edits, commands, tests, commits | DSH | DSH |
| Quality sign-off | DSH | `agy_review` structured verdict |
| Closing a turn without review | allowed | steered back to review |
| Model and effort | no | three agy tiers, persisted, editable any time |
| Delegation budget | Host settings | persisted default plus per-task override, enforced |
| Live agy progress | n/a | inline tool card with elapsed time, then the verdict |

The bundle inserts two rows. `preset-agy` declares the same 23 plugin rows as
Standard and adds `agy-planner`, which registers all five tools inside the
preset, so no other mode gains them.

Pure plumbing lives apart: `agy-git.js` holds prompt budgeting, `git status`/
diff parsing, untracked-file filtering and the non-git snapshot, and `index.js`
imports and re-exports it. The split is test-driven, not cosmetic — those
helpers are exactly the ones that can be exercised without a DSH installation. The second row, `agy-planner-config`, sits
at Host level and holds only the choices, which is what lets the plugin page
edit them: the settings service projects profile patch entries, and a preset's
`plugins` list is not one.

## Mode name and language

The preset's `name` and `description` are literal strings, fixed to English:

```yaml
name: Antigravity planner
description: Antigravity CLI plans, reviews and signs off on quality; ...
```

They cannot be `!!js`. `@deepseek-ai/dsh-agent-preset` sets
`static [EntryGroup.key] = true` so child expressions are preserved for their
own plugins, and the loader therefore skips `interpolate` over this row's whole
config (`loader/lib/index.js`, the `internal/config` hook). The plugin's own
Config still requires `name: z.string()`, so an expression reaches schemastery
as `{ __jsExpr }` and activation fails with `$.name expected string but got
[object Object]`. An earlier revision read the interface language this way and
broke on 0.2.2-rc.5.

`locale/zh.json` and `locale/en.json` still carry the plugin-page title and
description, which follow
DSH's own locale mechanism.

## Start of a task: defaults first, questions only when needed

The three agy tiers and the delegation budget are persisted on the
`agy-planner-config` row, so a new task starts from them instead of from a
questionnaire. The mode publishes that state as a system-prompt variable
(`agy_startup_policy`) which tells DSH to begin work directly and reserve
`ask_user_question` for genuine ambiguity.

Turning **Use defaults (skip startup confirmation)** off restores the older
flow: pull `agy_models`, ask once with `ask_user_question` about the agy route,
the delegation budget and anything the plan cannot discover, then record the
answers through `agy_routes` / `agy_delegation_budget`.

The delegation guard always runs: a per-task answer wins, otherwise it uses the
persisted default, and it still checks live descendant count and caller depth.

## Configuring without opening the plugin page

Three surfaces write through the same Host route (`GET/POST
/api/agy-mode/config`), so they cannot disagree:

- a compact `agy` pill beside the mode selector on the home screen
  (`conversation.hero.options`);
- the same pill in the session header (`conversation.session.header.actions`);
- the `/agy` slash command, which searches models and toggles the budget.

Before a conversation has started the write lands in the global defaults; during
a conversation it becomes a per-session override, with an option to also store it
as the default. A session override is shown with a dot on the pill and can be
cleared back to the defaults.

## Live progress and interruption

`agy_consult` and `agy_review` register a `tool.call.toolview`, so the chat row
itself shows the tier badge, model and elapsed time while a call runs, then the
verdict (`PASS`, `PASS with notes`, `FAIL`) and a collapsible findings list.
There is no separate runtime dashboard: token totals ride along with every
answer as the `agy so far: …` cost line.

When a real user message arrives while a call is in flight, `agent/inbox/inserted`
aborts that agy subprocess and returns an interruption notice, so DSH answers the
new message instead of finishing a stale one. Folding notices
(`source.kind === 'plugin:agy-mode'`) never trigger it, and the behaviour has a
switch on the plugin page.

## Workflow

1. DSH inspects the repository to build a self-contained brief.
2. `agy_consult` in plan mode returns the implementation plan. agy sees the
   repository, never this conversation.
3. DSH implements with its own tools and verifies the way the project expects.
4. `agy_review` returns a structured verdict on the changes.
5. Blockers and majors are fixed and re-reviewed; minors are reported.

The mode enforces step 4: a turn that mutated the workspace cannot close until
`agy_review` has run on those changes. The enforcement is a steering
instruction, not a hard stop, so a user who declines the review can end the
task by saying so.

## The review contract

`agy_review` sends a JSON Schema to agy's `--json-schema` flag and reads
`structured_output` back:

```json
{
  "verdict": "pass" | "fail",
  "summary": "...",
  "findings": [{ "severity": "blocker|major|minor|nit", "file": "...", "line": 1, "problem": "...", "fix": "..." }]
}
```

The plugin, not the model, decides the gate: any blocker or major forces
`fail`. A verdict of `pass` with only minor findings renders as
`PASS with notes`. If agy returns no structured output, the tool throws rather
than inventing a verdict.

The prompt scopes agy to the requirement as stated, so a limitation the
requirement never covered is a minor note rather than a blocker. Measured
effect: the same piece of deliberately loose code went from `fail` (major) to
`pass` (minor) after this constraint was added.

### The gate stays shut on a failure

A review that fails is unfinished work, not a cleared gate. The gate opens only
on a `pass`; until then a closing turn is steered back with the outstanding
findings named. A `fail` with no findings locks it too, treated as one major.

After `maxReviewRounds` consecutive failures the mode stops steering and asks
for the disagreement to be reported to the user, so a stuck loop costs three
calls rather than unbounded ones.

### Diff first

By default the plugin collects the change itself — `git diff HEAD` plus the
porcelain file list — and puts it in the prompt. The author's description is
included when given, but it is not the subject of review: the diff is.

The measurement behind this: the same change reviewed with the diff in the
prompt cost 10913 tokens; letting agy rediscover it cost 10807 tokens and
finished in one turn without reading a file. Equal cost, unverifiable answer.
`scope: "repo"` opts back into exploration for changes that need cross-file
tracking.

## Cost

Three tiers, because one effort for every call is either wasteful or shallow:

| Tier | Used by | Default |
|---|---|---|
| `plan` | `agy_consult` (default mode) | `gemini-4-hydrogen` / `high` |
| `consult` | `agy_consult` with `mode: quick` | `gemini-3.8-flash` / `low` |
| `review` | `agy_review` | `gemini-4-hydrogen` / `high` |

Two facts drive the design. An `agy` call has a fixed cost of about 10.8k input
tokens whatever it is asked, so the lever is *how many calls* and *what tier*,
not prompt wording. And `agy` can resume a conversation (`--conversation`), so
a follow-up need not re-explore the repository.

Conversations are keyed by the task root and shared across tiers: a plan, a
lookup and a review all concern the same checkout, and splitting them would
make agy re-read what it already read. A conversation is dropped when the
directory changes, when it exceeds `maxConversationTurns`, or when the CLI
cannot resume it (in which case the call is retried cold rather than failing).

Spend is accumulated per task and reported as
`agy so far: N call(s), X in (Y% cached), Z out`. `cache_read_tokens` is a
subset of `input_tokens` in agy's accounting (`total = input + output`), so the
two are never added.

### Model ids carry their own effort

`agy` model ids end in their effort (`gemini-4-hydrogen-high`), and passing
`--effort` alongside one is rejected as a conflict. So a suffixed id wins and
the effort argument is dropped; an unsuffixed id (a family name, an
orchestrator) takes the effort. A tier that must vary its effort therefore has
to use an unsuffixed id.

## Requirements and limits

- `agy` must be installed and signed in; a signed-out CLI reports only on
  stderr and is translated into a sign-in hint.
- `agy` always runs with `--mode plan`, so it cannot modify the repository even
  with `--dangerously-skip-permissions` (verified empirically).
- agy does not share the conversation; prompts must be self-contained.
- Prompts travel over stdin (`--input-format text`) when the CLI accepts it,
  which lifts the argv ceiling; a build that rejects it falls back to `--print`
  once and stays there.
- Non-git workspaces are reviewed from a bounded file snapshot (200 files, depth
  6), with the same editor/build noise filter the git path uses.
- The persisted budget is the default; a per-task answer lives in memory, so a
  restarted Host falls back to the default rather than a stale number.
- Each consultation costs time and quota; review large changes in batches.

## Verification

See [VERIFICATION.md](VERIFICATION.md).

## Default route

Three tiers, each with its own model and effort on the `agy-planner-config`
row, so the plugin page can change them without a restart:

| Tier | Used by | Default |
|---|---|---|
| `plan` | `agy_consult` (default mode) | `gemini-4-hydrogen` / `high` |
| `consult` | `agy_consult` with `mode: quick` | `gemini-3.8-flash` / `low` |
| `review` | `agy_review` | `gemini-4-hydrogen` / `high` |

`agy_consult` with `mode: "review"` runs on the `review` tier (it used to fall
through to `plan`, which ignored a separate review route), while still being
recorded under the `agy_consult` tool name.

The fields are `volatile`, so a saved edit reaches the next call rather than the
next session. Precedence, highest first: the call's own `model`/`effort`
argument, the task's `agy_routes` choice, the plugin page, then built-in
defaults. The startup policy text and the quick-config pill read the same
resolved values, so all three agree.

## Page-editable configuration

`agy-planner-config` is a second mount of this package (its root entry, `dsh-agy-mode`)
whose `Config` is all hull and no machinery: it registers no tools and no hooks,
only publishes a reader on the Host context that the preset-child row resolves
with `ctx.get('agyModeDefaults')` on every call. The same package is mounted
twice on purpose — one mount cannot both avoid leaking tools into other modes
and be addressable by settings.

Because a volatile field is a stable reference the Loader updates in place, the
reader unwraps it at call time. Capturing the values in `apply` would freeze
whatever was there at activation, which is exactly the value the page is meant
to change.

The reader also carries `.delegation()`, `.behavior()` and `.all()` accessors, so
the budget switches and the persisted catalog arrive through the same object
without changing the `agyModeDefaults(tier)` call shape older callers use.

## Preset inventory drift

`cordis.patch.yml` mirrors the Standard preset's plugin list, so a DSH release
that adds or renames a built-in plugin would otherwise leave this bundle quietly
behind. `npm run check:drift` (and a test) parses both files, groups nested
`cordis:group` children under their parent id, and fails on a missing entry, an
unexpected extra, or a changed package name. Only `agy-planner` is allowed on
top. The check locates `@deepseek-ai/dsh-web-app/presets/standard.patch.yml` by
module resolution, by `DSH_STANDARD_PRESET_PATH`, or from the packaged desktop
app.

### Why the root entry is the configuration row

The browser half is discovered per Loader row: `client-modules` narrows a row's
`name` with `exactPackageSpecifier` and returns nothing for anything containing
`/` — a subpath, a path or a scheme — so only a row named exactly `dsh-agy-mode`
contributes this package's `./client` bundle. 0.4.2 had neither such row (its
rows were `dsh-agy-mode/config` and the preset), which is why the plugin page
showed the bundle but no configuration card.

So the root export (`dsh-agy-mode`, `config.js`) is the configuration row, and
the five tools moved to the `dsh-agy-mode/planner` subpath that the preset child
row mounts. The client bundle is served exactly once, by the Host row, which is
where the card belongs.
