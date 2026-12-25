import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'

import {
  FILE_MUTATING_TOOLS,
  MAX_TRACKED_ROOTS,
  MUTATING_TOOLS,
  SHELL_TOOLS,
  boundedSet,
  findRepoRootSync,
  liveDescendants,
} from '../shared.js'
import { boundedSet as boundedSetFromIndex } from '../index.js'
import { liveDescendants as liveDescendantsFromHttp } from '../orchestration-http.js'

test('shared: boundedSet refreshes LRU order and evicts the oldest entry (CHORE-02)', () => {
  const map = new Map()
  boundedSet(map, 'a', 1, 2)
  boundedSet(map, 'b', 2, 2)
  // Rewriting `a` moves it to the back, so `b` becomes the eviction candidate.
  boundedSet(map, 'a', 3, 2)
  boundedSet(map, 'c', 4, 2)
  assert.deepEqual([...map.keys()], ['a', 'c'])
  assert.equal(map.get('a'), 3)

  // The default cap is the tracked-root cap every module used to hard-code.
  const big = new Map()
  for (let index = 0; index <= MAX_TRACKED_ROOTS; index += 1) boundedSet(big, `k${index}`, index)
  assert.equal(big.size, MAX_TRACKED_ROOTS)
  assert.equal(big.has('k0'), false)
})

test('shared: MUTATING_TOOLS is exactly the union of the file and shell sets (CHORE-02)', () => {
  assert.deepEqual(
    [...MUTATING_TOOLS].sort(),
    [...FILE_MUTATING_TOOLS, ...SHELL_TOOLS].sort(),
  )
  // The two halves must stay disjoint, or a shell call would be reported as an edit.
  for (const tool of FILE_MUTATING_TOOLS) assert.equal(SHELL_TOOLS.has(tool), false)
})

test('shared: liveDescendants counts transitive children and reports unknown as undefined (CHORE-02)', () => {
  const agents = {
    list: () => [
      { session: { header: { id: 'root', parentSession: undefined } } },
      { session: { header: { id: 'child', parentSession: 'root' } } },
      { session: { header: { id: 'grandchild', parentSession: 'child' } } },
      { session: { header: { id: 'other', parentSession: 'elsewhere' } } },
      { session: { header: { id: 'orphan' } } },
    ],
  }
  assert.equal(liveDescendants({ get: () => agents }, 'root'), 2)
  // No root id, no service, or a throwing service is "unknown", not zero: the
  // panel renders the difference and the guard's `?? 0` decides for itself.
  assert.equal(liveDescendants({ get: () => agents }, ''), undefined)
  assert.equal(liveDescendants({ get: () => undefined }, 'root'), undefined)
  assert.equal(liveDescendants({ get: () => ({ list() { throw new Error('gone') } }) }, 'root'), undefined)
  assert.equal(liveDescendants({ get() { throw new Error('no registry') } }, 'root'), undefined)
})

test('shared: findRepoRootSync walks up to the nearest .git marker (CHORE-02)', () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-shared-'))
  try {
    mkdirSync(join(base, '.git'))
    const nested = join(base, 'packages', 'a', 'src')
    mkdirSync(nested, { recursive: true })
    assert.equal(findRepoRootSync(nested), base)
    assert.equal(findRepoRootSync(base), base)

    const outside = mkdtempSync(join(tmpdir(), 'agy-no-git-'))
    try {
      // `/tmp` itself is not a checkout on this machine, so a fresh temp dir has
      // no marker above it — unless the temp root happens to sit in one.
      const answer = findRepoRootSync(outside)
      assert.ok(answer === undefined || isAbsolute(answer), 'a root is a directory or undefined')
      if (answer !== undefined) assert.ok(outside.startsWith(answer))
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('shared: the historical import paths still resolve after the extraction (CHORE-02)', () => {
  assert.equal(boundedSetFromIndex, boundedSet)
  assert.equal(liveDescendantsFromHttp, liveDescendants)
})
