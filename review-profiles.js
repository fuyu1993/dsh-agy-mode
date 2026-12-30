/*
 * Antigravity planner mode — built-in specialised review profiles (REV-06).
 *
 * A profile is a small, curated set of focus areas and review rubric rules for
 * one review concern. Repository focus/rubric entries are merged after the
 * profile's own items, so a project can add rules without replacing the
 * built-in checklist.
 *
 * @module dsh-agy-mode/review-profiles
 */

/** Built-in profiles, in the order the configuration UI lists them. */
export const REVIEW_PROFILES = {
  security: {
    id: 'security',
    label: 'Security',
    focus: [
      'authentication and authorization boundaries',
      'injection, XSS and unsafe input handling',
      'secret handling and credential exposure',
      'path traversal and unsafe file access',
    ],
    rubric: [
      'Verify every trust boundary checks authentication and authorization on the server side.',
      'Reject untrusted input before it reaches SQL, shell, HTML or filesystem APIs; use parameterized queries and allow-lists.',
      'Never log, commit or send credentials, tokens or private keys; flag any hard-coded secret.',
      'Reject path traversal and validate any user-controlled path stays inside its intended directory.',
      'Treat dependency, lockfile and auth/security configuration changes as high risk and inspect them closely.',
    ],
  },
  performance: {
    id: 'performance',
    label: 'Performance',
    focus: [
      'algorithmic complexity and hot-path allocations',
      'I/O, network and database query efficiency',
      'render and payload sizes',
      'caching and repeated work',
    ],
    rubric: [
      'Look for avoidable quadratic loops, repeated scans and work performed inside hot render or request paths.',
      'Flag N+1 queries, unnecessary round trips and unbounded memory growth.',
      'Require large inputs and outputs to be streamed, paginated or bounded rather than materialized all at once.',
      'Check that caching has a clear invalidation rule and cannot serve stale or cross-user data.',
    ],
  },
  accessibility: {
    id: 'accessibility',
    label: 'Accessibility',
    focus: [
      'keyboard navigation and focus management',
      'semantic roles, labels and ARIA contracts',
      'contrast, motion and readable text',
      'screen-reader announcements and live regions',
    ],
    rubric: [
      'Every interactive control must be reachable and operable by keyboard, with a visible focus indicator.',
      'Use native semantic elements before ARIA; every input needs an associated label and errors need an alert/live announcement.',
      'Dialogs must trap focus, label themselves, close on Escape and restore focus to the trigger.',
      'Respect reduced-motion preferences and keep text contrast and hit targets usable.',
    ],
  },
  'api-compatibility': {
    id: 'api-compatibility',
    label: 'API Compatibility',
    focus: [
      'public API shape and naming stability',
      'backward-compatible inputs and defaults',
      'serialization and protocol contracts',
      'versioning and migration behavior',
    ],
    rubric: [
      'Flag breaking changes to exported names, function signatures, response shapes or accepted option values.',
      'New behavior must be opt-in when the default would change existing callers.',
      'Keep wire/storage formats backward compatible or provide an explicit migration path.',
      'Check that tests and docs cover old clients as well as the new contract.',
    ],
  },
}

/** Stable list of built-in profile ids. */
export const REVIEW_PROFILE_IDS = ['security', 'performance', 'accessibility', 'api-compatibility']

/** Whether a value names a built-in review profile. */
export function isReviewProfileId(value) {
  return typeof value === 'string' && REVIEW_PROFILE_IDS.includes(value)
}

/** Return a fresh copy of one built-in profile, or undefined when unknown. */
export function getReviewProfile(profileId) {
  if (!isReviewProfileId(profileId)) return undefined
  const profile = REVIEW_PROFILES[profileId]
  return {
    id: profile.id,
    label: profile.label,
    focus: [...profile.focus],
    rubric: [...profile.rubric],
  }
}

/** Trim, drop empty/non-string items, preserve order and remove duplicates. */
function repoItems(values) {
  if (!Array.isArray(values)) return []
  const out = []
  const seen = new Set()
  for (const value of values) {
    if (typeof value !== 'string') continue
    const text = value.trim()
    if (text.length === 0 || seen.has(text)) continue
    seen.add(text)
    out.push(text)
  }
  return out
}

/**
 * Merge one built-in profile with repository focus/rubric entries.
 *
 * Profile items come first; repository items follow, trimmed and deduplicated
 * against everything already present. An unknown/missing profile id is omitted
 * from the result rather than carried as an unusable label.
 */
export function mergeReviewProfile({ profileId, repoFocus, repoRubric } = {}) {
  const profile = getReviewProfile(profileId)
  const focus = []
  const rubric = []
  const seenFocus = new Set()
  const seenRubric = new Set()
  const add = (list, seen, item) => {
    if (seen.has(item)) return
    seen.add(item)
    list.push(item)
  }
  if (profile !== undefined) {
    for (const item of profile.focus) add(focus, seenFocus, item)
    for (const item of profile.rubric) add(rubric, seenRubric, item)
  }
  for (const item of repoItems(repoFocus)) add(focus, seenFocus, item)
  for (const item of repoItems(repoRubric)) add(rubric, seenRubric, item)
  return {
    ...profile === undefined ? {} : { id: profile.id },
    focus,
    rubric,
  }
}
