import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/**
 * QA-04: pack the package exactly as npm would publish it, extract it, and load
 * it from the extracted directory. This catches a file that is imported at
 * runtime but missing from `package.json#files` — something every source-tree
 * test would otherwise miss.
 */
test('QA-04: the npm pack tarball contains every export and loads from the extracted package', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'dsh-agy-pack-'))
  try {
    // When the suite runs under `npm test`, npm_execpath is the npm CLI script:
    // running it through node avoids .cmd shell quoting on Windows.
    const npmCli = process.env.npm_execpath
    const viaNode = typeof npmCli === 'string' && npmCli.endsWith('.js') && existsSync(npmCli)
    const npm = viaNode ? process.execPath : (process.platform === 'win32' ? 'npm.cmd' : 'npm')
    const args = [...viaNode ? [npmCli] : [], 'pack', '--json', '--pack-destination', temp]
    const stdout = execFileSync(npm, args, {
      cwd: ROOT,
      encoding: 'utf8',
      shell: !viaNode && process.platform === 'win32',
      env: {
        ...process.env,
        npm_config_cache: join(temp, 'npm-cache'),
        npm_config_logs_dir: join(temp, 'npm-logs'),
      },
    })
    const parsed = JSON.parse(stdout.trim())
    // npm <= 11 prints an array; npm 12 prints an object keyed by package name.
    const packed = Array.isArray(parsed) ? parsed : Object.values(parsed)
    assert.equal(packed.length, 1)
    const info = packed[0]
    const tarball = join(temp, info.filename)
    assert.ok(existsSync(tarball), 'npm pack must write the tarball')
    const packedPaths = info.files.map(entry => entry.path)
    for (const required of ['package.json', 'config.js', 'index.js', 'client.js', 'cordis.patch.yml', 'docs/development.md', 'locale']) {
      assert.ok(packedPaths.some(path => path === required || path.startsWith(`${required}/`)), `${required} must be inside the tarball`)
    }
    assert.ok(!packedPaths.some(path => path.startsWith('test/')), 'tests must not be shipped')

    execFileSync('tar', ['-xzf', tarball, '-C', temp], { stdio: 'pipe' })
    const extracted = join(temp, 'package')
    assert.ok(existsSync(join(extracted, 'package.json')), 'the tarball must extract to package/')
    const rootPackage = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    const extractedPackage = JSON.parse(readFileSync(join(extracted, 'package.json'), 'utf8'))
    assert.equal(extractedPackage.version, rootPackage.version)
    for (const target of Object.values(extractedPackage.exports ?? {})) {
      if (target.includes('*')) continue
      assert.ok(existsSync(join(extracted, target)), `export ${target} must exist inside the tarball`)
    }
    assert.ok(existsSync(join(extracted, 'locale')), 'locale files must be packed')

    // Resolve the real schemastery from the workspace so config.js can be
    // imported from the extracted package without installing it again.
    symlinkSync(join(ROOT, 'node_modules'), join(extracted, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
    const configModule = await import(pathToFileURL(join(extracted, 'config.js')).href)
    const config = configModule.Config({})
    assert.equal(config.enabledByDefault.get(), false)
    assert.equal(config.planEffort.get(), 'high')
    assert.equal(config.reviewModel.get(), 'gemini-4-hydrogen')
    assert.ok(configModule.AGY_EFFORTS.includes('none'))
    const planner = await import(pathToFileURL(join(extracted, 'index.js')).href)
    assert.equal(planner.name, 'agy-planner')
    assert.equal(typeof planner.apply, 'function')
    assert.ok(Array.isArray(planner.AGY_TOOLS))
    assert.ok(planner.AGY_EFFORTS.includes('none'))
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
  }
})
