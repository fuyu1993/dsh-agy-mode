import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  MAX_REPO_CONFIG_BYTES,
  compileGlob,
  compileGlobs,
  matchesAny,
  normalizeRepoConfig,
  parseRepoConfig,
  readRepoConfig,
} from '../repo-config.js'

test('normalizeRepoConfig bounds every list and drops agent-controlled allowedRoots', () => {
  const { config, warnings } = normalizeRepoConfig({
    rubric: ['one rule', 42, '', 'x'.repeat(500)],
    focus: ['security', 'tests'],
    ignoreGlobs: ['dist/**', '', '*.log'],
    downweightGlobs: ['**/*.lock'],
    preflightCommand: '  pnpm test  ',
    allowedRoots: ['/etc'],
    unknownField: 'ignored',
  })
  assert.deepEqual(config.rubric, ['one rule', 'x'.repeat(240)])
  assert.deepEqual(config.focus, ['security', 'tests'])
  assert.deepEqual(config.ignoreGlobs, ['dist/**', '*.log'])
  assert.deepEqual(config.downweightGlobs, ['**/*.lock'])
  assert.equal(config.preflightCommand, 'pnpm test')
  assert.equal(config.allowedRoots, undefined)
  assert.match(warnings.join(' '), /allowedRoots/)
})

test('parseRepoConfig tolerates empty, invalid and non-object documents', () => {
  assert.match(parseRepoConfig('').warnings.join(' '), /empty/)
  assert.match(parseRepoConfig('{ nope').warnings.join(' '), /not valid JSON/)
  assert.match(parseRepoConfig('[1,2]').warnings.join(' '), /not a JSON object/)
  assert.deepEqual(parseRepoConfig('{}'), { warnings: [] })
})

test('glob matcher handles *, **, ? and stays anchored', () => {
  const dist = compileGlob('dist/**')
  assert.ok(dist.test('dist/a/b.js'))
  assert.ok(!dist.test('src/dist/a.js'))
  const md = compileGlobs(['*.md'])
  assert.ok(matchesAny(md, 'README.md'))
  assert.ok(!matchesAny(md, 'docs/README.md'))
  const anyDeep = compileGlob('**/*.log')
  assert.ok(anyDeep.test('a/b/c.log'))
  assert.ok(compileGlob('src/?.js').test('src/a.js'))
  assert.ok(!compileGlob('src/?.js').test('src/ab.js'))
  assert.ok(!matchesAny(compileGlobs(['**/*.snap']), 'src/app.js'))
})

test('readRepoConfig reads a regular in-root file and refuses oversize files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-repo-'))
  try {
    assert.equal((await readRepoConfig(dir)).config, undefined)

    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({ focus: ['security'] }))
    const loaded = await readRepoConfig(dir)
    assert.deepEqual(loaded.config.focus, ['security'])

    rmSync(join(dir, '.dsh-agy.json'), { force: true })
    writeFileSync(join(dir, '.dsh-agy.json'), 'x'.repeat(MAX_REPO_CONFIG_BYTES + 1))
    const huge = await readRepoConfig(dir)
    assert.equal(huge.config, undefined)
    assert.match(huge.warnings.join(' '), /larger than/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readRepoConfig refuses a symlinked config file', { skip: process.platform === 'win32' ? 'file symlinks require Developer Mode or SeCreateSymbolicLinkPrivilege on Windows' : false }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-repo-'))
  const linkDir = mkdtempSync(join(tmpdir(), 'dsh-agy-repo-link-'))
  try {
    writeFileSync(join(linkDir, 'real.json'), JSON.stringify({ focus: ['x'] }))
    symlinkSync(join(linkDir, 'real.json'), join(dir, '.dsh-agy.json'))
    const linked = await readRepoConfig(dir)
    assert.equal(linked.config, undefined)
    assert.match(linked.warnings.join(' '), /not a regular file/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(linkDir, { recursive: true, force: true })
  }
})
