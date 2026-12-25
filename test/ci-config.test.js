import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')
const publish = readFileSync(new URL('../.github/workflows/publish.yml', import.meta.url), 'utf8')
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'))
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

test('QA-04: CI runs on push and pull_request across three operating systems and Node 22/24 with npm ci', () => {
  assert.match(ci, /on:\s*\n\s+push:/)
  assert.match(ci, /pull_request:/)
  for (const os of ['ubuntu-latest', 'macos-latest', 'windows-latest']) assert.ok(ci.includes(os), `${os} must be in the matrix`)
  assert.match(ci, /node:\s*\[\s*['"]22['"]\s*,\s*['"]24['"]\s*\]/)
  for (const command of ['run: npm ci', 'run: npm test', 'run: npm run check:client', 'run: npm run check:patch', 'run: npm run test:coverage']) {
    assert.ok(ci.includes(command), `ci.yml must run ${command}`)
  }
  // The coverage floors live in the script so the local and CI gates agree.
  const coverage = pkg.scripts['test:coverage']
  assert.ok(coverage.includes('--experimental-test-coverage'))
  assert.ok(coverage.includes('--test-coverage-branches=80'))
  assert.ok(coverage.includes('--test-coverage-lines=90'))
  assert.ok(coverage.includes('--test-coverage-functions=85'))
  assert.ok(coverage.includes('--test-coverage-include=config-model.js'))
  assert.ok(coverage.includes('--test-coverage-include=state-store.js'))
})

test('QA-04: publish installs from the committed lockfile and runs the static guards before publishing', () => {
  assert.ok(publish.includes('run: npm ci'), 'publish.yml must install from the lockfile')
  assert.ok(publish.includes('run: npm run check:client'))
  assert.ok(publish.includes('run: npm run check:patch'))
  const publishAt = publish.indexOf('run: npm publish')
  assert.ok(publishAt > 0)
  for (const command of ['run: npm ci', 'run: npm test', 'run: npm run check:client', 'run: npm run check:patch']) {
    assert.ok(publish.indexOf(command) >= 0 && publish.indexOf(command) < publishAt, `${command} must run before npm publish`)
  }
})

test('QA-04: the committed lockfile pins every package to the public npm registry', () => {
  assert.equal(lock.lockfileVersion, 3)
  assert.equal(lock.name, pkg.name)
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies)
  const schemastery = lock.packages['node_modules/@deepseek-ai/schemastery']
  assert.ok(schemastery, 'the config schema dependency must be locked')
  assert.match(schemastery.version, /^\d+\.\d+\.\d+$/)
  assert.match(schemastery.resolved, /^https:\/\/registry\.npmjs\.org\//)
  assert.ok(schemastery.integrity.startsWith('sha512-'))
  for (const [key, value] of Object.entries(lock.packages)) {
    if (key === '' || value.link === true) continue
    assert.match(value.resolved, /^https:\/\/registry\.npmjs\.org\//, `${key} must resolve from the public npm registry`)
  }
})
