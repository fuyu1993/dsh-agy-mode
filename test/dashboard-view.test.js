import test from 'node:test'
import assert from 'node:assert/strict'

import {
  scale,
  duration,
  cachePercent,
  historyChoices,
  DASHBOARD_STYLE,
} from '../dashboard-view.js'

// The view module is loaded by the browser bundle, not by Node, but its pure
// helpers decide every number and label the panel shows, so they are worth
// pinning here: a bad formatter is a wrong dashboard with no error anywhere.

test('token counts scale the way the tiles expect', () => {
  assert.equal(scale(117300), '117.3k')
  assert.equal(scale(400), '400')
  // Zero and garbage both read as 0 rather than NaN on screen.
  assert.equal(scale(0), '0')
  assert.equal(scale(undefined), '0')
  assert.equal(scale(Number.NaN), '0')
})

test('durations read as a person would say them', () => {
  assert.equal(duration(72000), '1m 12s')
  assert.equal(duration(41000), '41s')
  assert.equal(duration(900), '900ms')
  assert.equal(duration(120000), '2m')
  assert.equal(duration(0), '—')
  assert.equal(duration(undefined), '—')
})

test('the cache-hit percentage is a ratio of measured input, not a guess', () => {
  assert.equal(cachePercent({ input: 117300, cached: 116900 }), 99.7)
  assert.equal(cachePercent({ input: 100, cached: 100 }), 100)
  // Nothing divided: the bar must be omitted, not drawn at 0%.
  assert.equal(cachePercent({ input: 0, cached: 0 }), undefined)
  assert.equal(cachePercent({}), undefined)
  // A cached count larger than input is a data error, not a 120% bar.
  assert.equal(cachePercent({ input: 100, cached: 150 }), 100)
})

test('history choices keep the order the host decided and flag the live task', () => {
  const choices = historyChoices({
    tasks: [
      { rootId: 'running', calls: 2 },
      { rootId: 'idle', calls: 5, cwd: '/Users/fuyu/CodeProjects/dsh-agy-mode' },
    ],
    activeCalls: [{ rootId: 'running' }],
  })
  assert.equal(choices.length, 2)
  assert.equal(choices[0].rootId, 'running')
  assert.equal(choices[0].live, true)
  assert.equal(choices[1].live, false)
  // The label is the repository name, which is what a person recognises.
  assert.equal(choices[1].label, 'dsh-agy-mode')
})

test('history choices survive a task with no cwd and a snapshot with no calls', () => {
  assert.deepEqual(historyChoices({}), [])
  const [only] = historyChoices({ tasks: [{ rootId: 'root-x' }] })
  assert.equal(only.label, 'root-x')
  assert.equal(only.calls, 0)
})

test('every dashboard colour is a token with a light-dark fallback', () => {
  // The card must follow the system scheme; a hardcoded colour would not.
  assert.match(DASHBOARD_STYLE, /light-dark\(/)
  const declarations = DASHBOARD_STYLE.match(/background:[^;}]+/g) ?? []
  for (const declaration of declarations) {
    assert.ok(
      // `currentColor` and `transparent` are deliberate: the live dot takes the
      // pill's own colour, which is itself a token.
      declaration.includes('var(--dsw-alias')
        || declaration.includes('transparent')
        || declaration.includes('currentColor'),
      `a background without a token would not follow the theme: ${declaration}`,
    )
  }
})

test('the stylesheet stays scoped to this plugin', () => {
  const classes = [...DASHBOARD_STYLE.matchAll(/\.([a-zA-Z][a-zA-Z0-9-]*)/g)].map(match => match[1])
  assert.ok(classes.length > 20)
  // A generic class name here would restyle the host's own chrome.
  for (const name of classes) assert.ok(name.startsWith('agy-'), `unscoped class: ${name}`)
})
