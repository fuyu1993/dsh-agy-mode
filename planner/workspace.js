/*
 * Antigravity planner — workspace paths, git baselines, fingerprints and command runner.
 *
 * Path validation and baseline bookkeeping are dependency-injected through ctx.get()
 * and a supplied runCommand, so the factory is testable without Cordis.
 */
import { createHash } from 'node:crypto'
import { lstat, realpath, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { boundedSet, findRepoRootSync } from '../shared.js'
import { isUntrackedNoise, parsePorcelainStatus, workspaceSnapshot } from '../agy-git.js'

const GIT_QUOTEPATH = ['-c', 'core.quotepath=false']

/** One collected subprocess stream as text, tolerating a truncated tail. */
const textOf = reader => reader?.readFrom(0).text ?? ''

/** Run one short-lived command in `cwd` and collect its text. */
export function createCommandRunner(ctx) {
  async function runCommand(argv, cwd, signal, maxBytes = 1024 * 1024) {
    const executable = await ctx.subprocess.resolveExecutable(argv[0], undefined, signal)
    const handle = ctx.subprocess.spawn({
      argv: [executable, ...argv.slice(1)],
      cwd,
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes },
        stderr: { maxBytes: 64 * 1024 },
      },
      graceMs: 3000,
      signal,
    })
    const { exitCode } = await handle.done
    return { exitCode, stdout: textOf(handle.collected.stdout), stderr: textOf(handle.collected.stderr) }
  }
  return { runCommand }
}


/**
 * Extract the file paths a patch touches.
 *
 * Used only to attribute a `write`/`edit`/`apply_patch` call to the directory
 * it actually targets (V1.1.1-FIX-04). Both patch dialects are understood:
 * `*** Update File:` / `*** Add File:` / `*** Delete File:` / `*** Move to:`
 * and unified `diff --git a/… b/…` / `+++ b/…` headers. Anything else yields no
 * paths, and the caller falls back to the workspace directory.
 */
export function patchFilePaths(text) {
  const out = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    let match = /^\*\*\* (?:Update|Add|Delete) File:\s*(.+?)\s*$/.exec(line)
    if (match !== null) { out.push(match[1]); continue }
    match = /^\*\*\* Move to:\s*(.+?)\s*$/.exec(line)
    if (match !== null) { out.push(match[1]); continue }
    match = /^diff --git a\/.+? b\/(.+)$/.exec(line)
    if (match !== null) { out.push(match[1]); continue }
    match = /^\+\+\+ b\/(.+?)\s*$/.exec(line)
    if (match !== null) out.push(match[1])
  }
  return out
}

  /**
   * The directories a file-mutating tool call can write into (V1.1.1-FIX-04).
   *
   * A file tool is not run in the session workspace: `write` / `edit` may name
   * any path, including one in another checkout. Attributing that call to the
   * workspace directory hides the edit from the gate until someone reviews the
   * wrong tree. So the target paths are resolved and each one contributes its
   * `dirname`. When no path can be extracted (an unrecognized argument shape)
   * the call is attributed to the workspace conservatively rather than lost.
   *
   * @param args - tool arguments (object, or a raw patch string for `apply_patch`).
   * @param fallbackDir - the directory to attribute when no path is resolvable.
   * @param workspace - the session workspace relative paths resolve against.
   * @returns absolute directories, possibly several for a multi-file patch.
   */
export function resolveFileTargetCwds(args, fallbackDir, workspace) {
    const raws = []
    const push = (value) => {
      if (typeof value !== 'string') return
      const text = value.trim()
      if (text.length > 0) raws.push(text)
    }
    if (typeof args === 'string') {
      for (const p of patchFilePaths(args)) push(p)
    } else if (args !== null && typeof args === 'object') {
      for (const key of ['path', 'file_path', 'filePath', 'filename', 'file', 'target_file', 'targetFile']) push(args[key])
      for (const key of ['patch', 'input', 'diff', 'patchText']) {
        if (typeof args[key] === 'string') {
          for (const p of patchFilePaths(args[key])) push(p)
        }
      }
    }
    const dirs = []
    for (const raw of raws.slice(0, 64)) {
      dirs.push(dirname(isAbsolute(raw) ? raw : resolve(workspace, raw)))
    }
    return dirs.length === 0 ? [fallbackDir] : dirs
  }

export function createWorkspaceRuntime({ ctx, config, settings, sharedRuntimeState, persistedState, runCommand }) {
  const { configuredAllowedRoots } = settings
  const allowExternalCwd = config.allowExternalCwd ?? false

  /** Base commit SHA captured before first mutation for `(rootId, cwd)`. */
  const baseHeads = new Map()
  /** Baseline file snapshot captured before first mutation for non-Git `(rootId, cwd)` directories. */
  const baseSnapshots = new Map()
  /** Canonical directory -> Git work-tree root, or null for a non-Git directory. */
  const repoRoots = new Map()

  for (const [key, value] of Array.isArray(persistedState?.baseHeads) ? persistedState.baseHeads : []) {
    boundedSet(baseHeads, key, value)
  }

  /** Remember the pre-task HEAD for one checkout, locally and on disk. */
  function rememberBaseHead(key, sha) {
    boundedSet(baseHeads, key, sha)
    sharedRuntimeState?.setBaseHead?.(key, sha)
  }

  /**
   * The directory a task's review baseline is keyed by.
   *
   * A Git checkout normalizes to its work-tree root so a task that mutates at
   * `/repo` and reviews from `/repo/packages/a` shares one baseline
   * (V1-FIX-01). A non-Git workspace keeps its own directory, because there the
   * snapshot *is* per directory. The answer is cached per canonical directory,
   * so the extra `git` call happens once per checkout, not once per tool call.
   *
   * The root is found by walking up for a `.git` marker rather than by spawning
   * `git rev-parse --show-toplevel`: this runs on every mutating call and before
   * the review's preflight, where a subprocess that only answers a layout
   * question is pure overhead (and the same walk `loadReviewRepoPolicy` does).
   * @param cwd - canonical directory of the call.
   */
  async function baselineDir(cwd) {
    if (cwd === undefined) return undefined
    if (repoRoots.has(cwd)) return repoRoots.get(cwd) ?? cwd
    const root = findRepoRootSync(cwd)
    const canonicalRoot = root === undefined ? undefined : await canonicalCwd(root)
    boundedSet(repoRoots, cwd, canonicalRoot ?? null)
    return canonicalRoot ?? cwd
  }

  /** The map key one task's baseline is stored under. */
  function baselineKey(rootId, dir) {
    return `${rootId}\0${dir}`
  }

  /**
   * The key a directory's dirtiness and baseline are recorded under.
   *
   * `baseHeads` has always been keyed by the repository root (`baselineDir`)
   * while `dirtyCwds` used the directory the tool call ran in. Inside a Git
   * repository those differed for every subdirectory edit: a review at the root
   * could not find — let alone clear — the dirty entry a shell `workdir` or a
   * file target had written. Both sides now go through this one function
   * (V1.1.1-FIX-04): repository root inside Git, canonical directory otherwise.
   */
  async function dirtyKeyFor(dir, workspace) {
    if (dir === undefined) return undefined
    const root = (await baselineDir(dir)) ?? dir
    // A nested repository is its own checkout: `baselineDir` returns the
    // directory itself when that directory *is* the Git root, so compare with
    // the marker rather than only with `root !== dir`.
    if (root !== dir || findRepoRootSync(dir) !== undefined) return root
    // Not a Git checkout: a target inside the session workspace is attributed
    // to the canonical workspace root, so a review of the workspace clears an
    // edit made in a subdirectory instead of stranding a dirty key that no
    // review at the root would ever delete (V1.1.1-FIX-04 / FIX-06).
    if (workspace !== undefined && workspace !== null) {
      const canonicalWorkspace = await canonicalCwd(workspace)
      const rel = relative(canonicalWorkspace, dir)
      if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) return canonicalWorkspace
    }
    return dir
  }

  /**
   * Read a task's baseline for one directory.
   *
   * The raw-directory key is still consulted as a fallback so a state file
   * written before this key was normalized keeps working instead of forcing one
   * spurious full review.
   * @param rootId - the task root.
   * @param dir - canonical directory, already normalized when it is a checkout.
   * @param rawCwd - the directory the caller used, for the legacy fallback.
   */
  function readBaseHead(rootId, dir, rawCwd) {
    if (rootId === undefined || dir === undefined) return undefined
    const normal = baseHeads.get(baselineKey(rootId, dir))
    if (normal !== undefined) return normal
    return rawCwd === undefined || rawCwd === dir ? undefined : baseHeads.get(baselineKey(rootId, rawCwd))
  }

  /** Capture the initial HEAD commit (or non-Git file snapshot) before first mutation. */
  async function ensureBaseHead(rootId, cwd, signal) {
    if (rootId === undefined || cwd === undefined) return undefined
    const dir = (await baselineDir(cwd)) ?? cwd
    const key = baselineKey(rootId, dir)
    if (baseHeads.has(key)) return baseHeads.get(key)
    // A baseline recorded under the pre-normalization key still counts, and is
    // migrated so the durable state converges on the normalized key.
    if (dir !== cwd && baseHeads.has(baselineKey(rootId, cwd))) {
      const legacy = baseHeads.get(baselineKey(rootId, cwd))
      rememberBaseHead(key, legacy)
      return legacy
    }
    try {
      const head = await runCommand(['git', 'rev-parse', '--verify', 'HEAD'], dir, signal, 4096)
      if (head.exitCode === 0) {
        const sha = head.stdout.trim()
        if (sha.length > 0) {
          rememberBaseHead(key, sha)
          return sha
        }
      }
      const inGit = await runCommand(['git', 'rev-parse', '--is-inside-work-tree'], dir, signal, 1024)
      if (inGit.exitCode === 0) return undefined
    } catch {
      // Not a git repo or git unavailable; fall through to non-Git snapshot.
    }
    if (!baseSnapshots.has(key)) {
      const snap = await workspaceSnapshot(cwd)
      const map = new Map(snap.entries.map(item => [item.relPath, { size: item.size, mtimeMs: item.mtimeMs }]))
      boundedSet(baseSnapshots, key, map)
    }
    return undefined
  }

  /**
   * Move the task's review baseline forward to the state agy just accepted.
   *
   * The baseline means "what was already reviewed". Without this, a long task
   * that commits each stage keeps sending every earlier stage's diff to agy:
   * later reviews pay for it twice and can re-raise findings that were fixed
   * before the previous pass.
   */
  async function advanceBase(rootId, cwd, signal) {
    if (rootId === undefined || cwd === undefined) return
    // Same normalization as `ensureBaseHead`: the baseline belongs to the
    // checkout, not to the directory this review was pointed at.
    const dir = (await baselineDir(cwd)) ?? cwd
    const key = baselineKey(rootId, dir)
    try {
      const head = await runCommand(['git', 'rev-parse', '--verify', 'HEAD'], dir, signal, 4096)
      if (head.exitCode === 0 && head.stdout.trim().length > 0) {
        rememberBaseHead(key, head.stdout.trim())
        baseSnapshots.delete(key)
        return
      }
      const inGit = await runCommand(['git', 'rev-parse', '--is-inside-work-tree'], dir, signal, 1024)
      if (inGit.exitCode === 0) return
    } catch {
      // Not a git checkout (or git is missing); fall through to the snapshot.
    }
    try {
      const snap = await workspaceSnapshot(cwd)
      const map = new Map(snap.entries.map(item => [item.relPath, { size: item.size, mtimeMs: item.mtimeMs }]))
      boundedSet(baseSnapshots, key, map)
    } catch {
      // An unreadable workspace keeps whatever baseline it had.
    }
  }

  /** Compute a lightweight working-tree + HEAD fingerprint (with non-Git snapshot fallback). */
  async function repoFingerprint(cwd, signal) {
    try {
      const status = await runCommand(['git', ...GIT_QUOTEPATH, 'status', '--porcelain', '-uall'], cwd, signal, 512 * 1024)
      if (status.exitCode !== 0) {
        const snap = await workspaceSnapshot(cwd)
        const hash = createHash('sha256')
        hash.update('NON_GIT')
        for (const item of snap.entries) {
          hash.update(`\0${item.relPath}:${item.size}:${item.mtimeMs}`)
        }
        return hash.digest('hex')
      }
      const head = await runCommand(['git', 'rev-parse', '--verify', 'HEAD'], cwd, signal, 4096)

      const hash = createHash('sha256')
      hash.update(head.exitCode === 0 ? head.stdout.trim() : 'UNBORN')
      hash.update('\0')
      hash.update(status.stdout)

      // A clean tree has no tracked change, and `git diff` on it is the most
      // expensive part of the sample. `git status --porcelain` already reported
      // every modified, staged and untracked path, so an empty answer means
      // there is nothing left to hash.
      if (status.stdout.trim().length > 0) {
        const diff = head.exitCode === 0
          ? await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', 'HEAD'], cwd, signal, 4 * 1024 * 1024)
          : await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff'], cwd, signal, 4 * 1024 * 1024)
        if (diff.exitCode !== 0) return undefined
        hash.update('\0')
        hash.update(diff.stdout)

        // Without a HEAD commit `git diff` reports unstaged changes only, so a
        // file staged in a fresh repository hashes identically before and after
        // another edit-plus-stage. Fold the index in for that case.
        if (head.exitCode !== 0) {
          const staged = await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', '--cached'], cwd, signal, 4 * 1024 * 1024)
          if (staged.exitCode === 0) {
            hash.update('\0')
            hash.update(staged.stdout)
          }
        }
      }

      const { untracked } = parsePorcelainStatus(status.stdout)
      const root = resolve(cwd)
      for (const relPath of untracked.slice(0, 200)) {
        // Editor state is excluded from the review diff, so it must not make
        // the repository look changed either.
        if (isUntrackedNoise(relPath)) continue
        const absPath = resolve(root, relPath)
        if (absPath !== root && !absPath.startsWith(`${root}${sep}`)) continue
        try {
          // `lstat`, not `stat`: a symlink's own metadata is what belongs in the
          // fingerprint, and following it would hash a file outside the tree.
          const info = await lstat(absPath)
          hash.update(`\0${relPath}:${info.size}:${info.mtimeMs}`)
        } catch {
          hash.update(`\0${relPath}:missing`)
        }
      }
      return hash.digest('hex')
    } catch {
      try {
        const snap = await workspaceSnapshot(cwd)
        const hash = createHash('sha256')
        hash.update('NON_GIT')
        for (const item of snap.entries) {
          hash.update(`\0${item.relPath}:${item.size}:${item.mtimeMs}`)
        }
        return hash.digest('hex')
      } catch {
        return undefined
      }
    }
  }

  /** The session workspace used to resolve relative tool directories. */
  function workspaceFor(exec) {
    const session = exec?.agent?.session
    const workingDirectory = ctx.get('workingDirectory')
    if (workingDirectory !== undefined && session !== undefined) {
      try {
        const current = workingDirectory.get(session)
        if (typeof current === 'string' && current.length > 0) return current
      } catch {
        // Fall through to the session header.
      }
    }
    return session?.header?.cwd ?? process.cwd()
  }

  /**
   * The directory a tool call actually runs in: explicit `cwd`, else a shell
   * tool's `workdir`, else the session's directory. Both relative forms resolve
   * against the session workspace.
   */
  function resolveCwd(args, exec) {
    const workspace = workspaceFor(exec)
    const explicitCwd = typeof args?.cwd === 'string' ? args.cwd.trim() : ''
    if (explicitCwd.length > 0) {
      return isAbsolute(explicitCwd) ? explicitCwd : resolve(workspace, explicitCwd)
    }
    const workdir = typeof args?.workdir === 'string' ? args.workdir.trim() : ''
    if (workdir.length > 0) {
      return isAbsolute(workdir) ? workdir : resolve(workspace, workdir)
    }
    return workspace
  }

  /**
   * Reject a `cwd` agy was pointed at that the session does not own.
   *
   * The comparison uses `realpath` on both sides and `path.relative` for
   * containment: `realpath` collapses `/tmp` → `/private/tmp` on macOS (and
   * any workspace symlink), while `relative` refuses `/repo-2` for `/repo`
   * and catches a Windows drive change, which a `startsWith` test does not.
   *
   * @param requested - the directory agy was asked to explore.
   * @param exec - the tool run context, for the caller's own workspace.
   * @returns the canonical directory to pass to `agy`.
   */
  async function assertAllowedCwd(requested, exec) {
    let target
    try {
      target = await realpath(requested)
    } catch {
      throw new Error(`cwd ${requested} does not exist or is not readable.`)
    }
    if (allowExternalCwd) return target

    const session = exec?.agent?.session
    const workingDirectory = ctx.get('workingDirectory')
    let workspace
    if (workingDirectory !== undefined && session !== undefined) {
      try {
        workspace = workingDirectory.get(session)
      } catch {
        // Fall through to the session header.
      }
    }
    workspace ??= session?.header.cwd
    if (workspace === undefined) return target

    const roots = []
    try {
      roots.push(await realpath(workspace))
    } catch {
      roots.push(resolve(workspace))
    }
    for (const root of configuredAllowedRoots(workspace)) {
      try {
        roots.push(await realpath(root))
      } catch {
        // A configured root that does not exist must not disable the rest.
      }
    }

    const inside = roots.some((root) => {
      const rel = relative(root, target)
      return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
    })
    if (!inside) {
      throw new Error(
        `cwd ${requested} is outside the session workspace ${workspace}. `
        + 'Pass a directory inside it, or set `allowExternalCwd: true` / add it to `allowedRoots` on the agy-planner row.',
      )
    }
    return target
  }

  /**
   * The canonical form of a directory, for use as a map key.
   *
   * `dirtyCwds` and `baseHeads` are keyed by directory, and the same repository
   * reaches them from two sides: a shell tool's cwd and an agy tool's `cwd`.
   * Those strings differ for a symlinked checkout (`/tmp/x` versus
   * `/private/tmp/x` on macOS), which would leave one side's entry invisible to
   * the other. Resolving both collapses them into one entry.
   * @param dir - the directory to canonicalize.
   * @returns the resolved path, or the input when it cannot be resolved.
   */
  async function canonicalCwd(dir) {
    if (dir === undefined) return dir
    // A target directory may not exist yet (a write into a new subdirectory).
    // `realpath` fails there, so resolve the nearest existing ancestor and
    // re-append the rest: `/tmp/x/new` must still land under `/private/tmp/x`
    // (V1.1.1-FIX-04), or the edit would be recorded under a different key
    // than the review that clears it.
    let current = resolve(dir)
    const rest = []
    for (;;) {
      try {
        const real = await realpath(current)
        return rest.length === 0 ? real : join(real, ...rest.reverse())
      } catch {
        const parent = dirname(current)
        if (parent === current) return resolve(dir)
        rest.push(basename(current))
        current = parent
      }
    }
  }

  /**
   * Extra read-only roots accepted for `agy_review` screenshots and artifacts.
   *
   * Preview pages and screenshots are commonly written to the system temp
   * directory. On macOS `/tmp` (`/private/tmp`) is separate from
   * `os.tmpdir()`'s per-user `/var/folders/...` directory, so both are
   * included. Only `assertAllowedFile` consults these; `cwd` validation and
   * `--add-dir` keep the stricter workspace boundary.
   */
  function reviewTempRoots() {
    const roots = [tmpdir()]
    if (process.platform !== 'win32') roots.push('/tmp')
    return roots
  }

  /**
   * Resolve and validate a file path (screenshot or deliverable artifact) for
   * `agy_review` so callers cannot point agy outside allowed workspace roots.
   */
  async function assertAllowedFile(rawPath, cwd, exec) {
    const resolved = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath)
    let target
    try {
      target = await realpath(resolved)
    } catch {
      return { requested: rawPath, missing: true }
    }
    try {
      const info = await stat(target)
      if (!info.isFile()) return { requested: rawPath, missing: true }
    } catch {
      return { requested: rawPath, missing: true }
    }
    if (!allowExternalCwd) {
      const session = exec?.agent?.session
      const workingDirectory = ctx.get('workingDirectory')
      let workspace
      if (workingDirectory !== undefined && session !== undefined) {
        try { workspace = workingDirectory.get(session) } catch {}
      }
      workspace ??= session?.header.cwd ?? cwd
      const roots = []
      const seen = new Set()
      const extraRoots = configuredAllowedRoots(workspace ?? cwd ?? process.cwd())
      for (const candidate of [workspace, cwd, ...extraRoots, ...reviewTempRoots()]) {
        if (candidate === undefined) continue
        try {
          const root = await realpath(candidate)
          if (!seen.has(root)) {
            seen.add(root)
            roots.push(root)
          }
        } catch {}
      }
      const inside = roots.some((root) => {
        const rel = relative(root, target)
        return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
      })
      if (!inside) {
        throw new Error(`review file ${rawPath} is outside the allowed workspace roots.`)
      }
    }
    return { requested: rawPath, path: target, missing: false }
  }

  function getBaseSnapshot(rootId, baseline, cwd) {
    if (rootId === undefined) return undefined
    return baseSnapshots.get(`${rootId}\0${baseline ?? cwd}`) ?? baseSnapshots.get(`${rootId}\0${cwd}`)
  }

  return {
    runCommand,
    baseHeads,
    baseSnapshots,
    repoRoots,
    rememberBaseHead,
    baselineDir,
    baselineKey,
    dirtyKeyFor,
    readBaseHead,
    ensureBaseHead,
    advanceBase,
    repoFingerprint,
    workspaceFor,
    resolveCwd,
    resolveFileTargetCwds,
    assertAllowedCwd,
    canonicalCwd,
    assertAllowedFile,
    getBaseSnapshot,
    allowExternalCwd,
  }
}