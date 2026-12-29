/*
 * Antigravity planner — prompt tail budgets (REV-07).
 *
 * Pure prompt-shaping helpers: no services, no DSH imports. The review prompt
 * ends with the contract agy is graded against (requirement, evidence, rubric,
 * grading rules). Unbounded work/evidence/findings text used to grow until the
 * transport clipped the tail from its end, dropping exactly those grading
 * rules. `budgetReviewTail` caps every section on its own and then fits the
 * whole tail into a total budget, always keeping the grading-rules footer.
 *
 * @module dsh-agy-mode/planner/prompt-budget
 */
import { clipToUnits, promptUnits } from '../agy-git.js'

/** Default per-section ceilings in `promptUnits` (bytes POSIX, UTF-16 units win32). */
export const SECTION_BUDGETS = Object.freeze({
  work: 4_000,
  requirements: 8_000,
  evidence: 10_000,
  previousFindings: 6_000,
  preflight: 4_000,
  rubric: 4_000,
  repoNotices: 2_000,
  visual: 4_000,
  incremental: 2_000,
  gradingRules: Infinity,
})

/**
 * Default importance per section id. Lower numbers are kept longer; sections
 * are clipped in descending priority, so evidence and previous findings go
 * first, then rubric/visual, and the grading-rules footer is never clipped.
 * A section may override this with its own numeric `priority` (0 = protected).
 */
export const SECTION_PRIORITIES = Object.freeze({
  gradingRules: 0,
  verdict: 0,
  footer: 0,
  requirements: 2,
  preflight: 2,
  work: 3,
  rubric: 4,
  visual: 4,
  repoNotices: 4,
  incremental: 4,
  previousFindings: 5,
  evidence: 5,
})

/** Section ids that are never clipped, regardless of the total tail budget. */
export const PROTECTED_SECTION_IDS = new Set([
  'gradingRules',
  'grading',
  'grading-rules',
  'verdict',
  'verdictContract',
  'footer',
])

/** Importance used for an id not listed in SECTION_PRIORITIES. */
export const DEFAULT_SECTION_PRIORITY = 3

/**
 * Clip text to a budget measured by `measure` without splitting code points.
 *
 * Delegates to `clipToUnits` (which understands UTF-16 surrogate pairs on
 * win32 and UTF-8 multi-byte characters on POSIX) for the default `promptUnits`
 * measure. A custom measure gets the same code-point-safe clipping via binary
 * search, so tests and callers can budget in characters or words.
 *
 * @param text - text to clip.
 * @param limit - maximum units to keep.
 * @param note - suffix appended when clipping happened; `{n}` receives the
 * dropped unit count. Replaced by `…` (or nothing) when it cannot fit `limit`.
 * @param measure - unit counter; defaults to `promptUnits`.
 */
export function clipToMeasure(text, limit, note = '…[truncated {n}]', measure = promptUnits) {
  const value = String(text ?? '')
  if (!(typeof limit === 'number') || limit <= 0) return ''
  if (measure(value) <= limit) return value
  const clipped = measure === promptUnits
    ? clipToUnits(value, limit, note)
    : clipToCustomMeasure(value, limit, note, measure)
  if (measure(clipped) <= limit) return clipped
  // A tiny budget may not fit the note; never exceed `limit` with it.
  return measure('…') <= limit ? '…' : ''
}

/** Code-point-safe clipping for a non-default measure (assumed monotonic). */
function clipToCustomMeasure(text, limit, note, measure) {
  const suffix = note.replace('{n}', String(Math.max(0, measure(text) - limit)))
  if (measure(suffix) > limit) return suffix
  const chars = Array.from(text)
  let low = 0
  let high = chars.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    const candidate = chars.slice(0, mid).join('') + suffix
    if (measure(candidate) <= limit) low = mid
    else high = mid - 1
  }
  return chars.slice(0, low).join('') + suffix
}

/**
 * Bound a review prompt tail section by section, then against a total budget.
 *
 * Sections are rendered in input order joined with `\n` (an empty-text section
 * therefore produces a blank line, preserving the existing tail layout). Each
 * non-protected section is first capped at `SECTION_BUDGETS[id]` (or the
 * section's own finite `budget`); then, when `maxTailUnits` is finite, the
 * lowest-importance sections are clipped further until the joined tail fits.
 * Protected sections (`protected: true`, a protected id, or priority 0) are
 * NEVER clipped — if they alone exceed `maxTailUnits`, the returned tail still
 * contains them in full and `units` exceeds the requested budget. That is the
 * intentional floor: grading rules and the verdict contract outrank the cap.
 *
 * Clipping adds an explicit `…[<id> truncated: N units omitted]` note inside
 * the clipped section's budget and never splits a surrogate pair or multi-byte
 * character (via `clipToUnits` / `clipToMeasure`).
 *
 * @param sections - `Array<{ id, priority?, text, protected?, budget? }>`.
 *   Priority defaults to `SECTION_PRIORITIES[id]`, else
 *   `DEFAULT_SECTION_PRIORITY`. `{n}` in the truncation note is the omitted
 *   unit count.
 * @param maxTailUnits - total tail budget in `measure` units, or
 *   undefined/Infinity for per-section caps only.
 * @param measure - unit counter; defaults to `promptUnits`.
 * @returns `{ tail, clippedSections, units }` where `clippedSections` lists the
 *   ids whose text changed (in input order) and `units === measure(tail)`.
 */
export function budgetReviewTail(sections, maxTailUnits, measure = promptUnits) {
  const list = Array.isArray(sections) ? sections : []
  const entries = []
  for (let index = 0; index < list.length; index += 1) {
    const section = list[index]
    if (section === null || section === undefined) continue
    const id = typeof section.id === 'string' && section.id.length > 0 ? section.id : `section-${index + 1}`
    const text = typeof section.text === 'string' ? section.text : String(section.text ?? '')
    const priority = Number.isFinite(section.priority)
      ? section.priority
      : (SECTION_PRIORITIES[id] ?? DEFAULT_SECTION_PRIORITY)
    const protectedSection = section.protected === true || PROTECTED_SECTION_IDS.has(id) || priority === 0
    const configured = Number.isFinite(section.budget) && section.budget >= 0
      ? section.budget
      : (SECTION_BUDGETS[id] ?? Infinity)
    entries.push({
      id,
      text,
      priority: protectedSection ? 0 : priority,
      protected: protectedSection,
      cap: protectedSection ? Infinity : configured,
    })
  }

  const clipSection = (entry, limit) => {
    if (entry.protected) return entry.text
    if (measure(entry.text) <= limit) return entry.text
    return clipToMeasure(entry.text, limit, `\n…[${entry.id} truncated: {n} units omitted]`, measure)
  }

  const render = (texts) => texts.join('\n')
  const allowed = entries.map(entry => (entry.protected ? Infinity : entry.cap))
  let texts = entries.map((entry, index) => clipSection(entry, allowed[index]))
  let tail = render(texts)
  let units = measure(tail)

  const budget = typeof maxTailUnits === 'number' && Number.isFinite(maxTailUnits)
    ? Math.max(0, maxTailUnits)
    : Infinity
  if (units > budget) {
    // Lowest importance first; among equals, later sections yield first.
    const clipOrder = entries
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => !entry.protected)
      .sort((a, b) => (b.entry.priority - a.entry.priority) || (b.index - a.index))
      .map(({ index }) => index)

    while (units > budget) {
      let reduced = false
      for (const index of clipOrder) {
        if (units <= budget) break
        const before = measure(texts[index])
        if (before === 0) continue
        const overflow = units - budget
        const base = Math.min(Number.isFinite(allowed[index]) ? allowed[index] : before, before)
        const nextLimit = Math.max(0, base - overflow)
        allowed[index] = nextLimit
        texts[index] = clipSection(entries[index], nextLimit)
        tail = render(texts)
        units = measure(tail)
        reduced = true
      }
      // Only the protected footer remains and it alone exceeds the budget:
      // keep it verbatim and stop instead of looping forever.
      if (!reduced) break
    }
  }

  const clippedSections = []
  for (let index = 0; index < entries.length; index += 1) {
    if (texts[index] !== entries[index].text) clippedSections.push(entries[index].id)
  }
  return { tail, clippedSections, units: measure(tail) }
}
