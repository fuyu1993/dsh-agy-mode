/*
 * Antigravity planner — the five Host-level tool declarations and registration.
 */
import { AGY_EFFORTS } from '../config-model.js'

/** The five tools this plugin contributes at the Host layer (ARCH-01/05). */
export const AGY_TOOLS = ['agy_consult', 'agy_review', 'agy_models', 'agy_routes', 'agy_delegation_budget']
export const AGY_TOOL_NAMES = new Set(AGY_TOOLS)
/** Tool names that start delegated work, and so consume the budget. */
export const DELEGATION_TOOLS = new Set(['subagent', 'subagent_fork', 'workflow'])

/** One text content block for a tool render. */
const text = (value) => [{ type: 'text', text: value }]

/** A JSON-Schema object node with the given properties (all optional unless listed). */
const objectSchema = (properties, required = []) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  ...required.length === 0 ? {} : { required },
})

/** Build the five tool definitions around injected handler functions. */
export function createToolDefinitions(handlers) {
  return [
    {
    name: 'agy_consult',
    description: 'Ask the local Antigravity CLI (agy) to plan work or to critique it in prose. agy explores the repository read-only; DSH carries out every change itself. Follow-ups in the same task resume the earlier agy conversation, so a short question stays short. agy does not see this conversation, so the prompt must be self-contained. For the quality gate on finished work, use agy_review instead.',
    parameters: objectSchema({
      prompt: {
        type: 'string',
        description: 'Self-contained request: the goal, relevant paths, constraints, and the decision needed.',
      },
      mode: {
        type: 'string',
        enum: ['plan', 'review', 'quick'],
        description: 'plan (default) asks for an implementation plan at the planning tier; review asks for a prose critique; quick is a cheap, low-effort answer for a lookup or a small decision.',
      },
      model: {
        type: 'string',
        description: 'agy model id from agy_models. Omit for the tier default.',
      },
      effort: {
        type: 'string',
        enum: AGY_EFFORTS,
        description: 'Reasoning effort for this consultation. Omit for the tier default.',
      },
      cwd: {
        type: 'string',
        description: 'Directory agy explores. Defaults to the session working directory.',
      },
    }, ['prompt']),
    output: {
      schema: objectSchema({
        text: { type: 'string' },
        model: { type: 'string' },
        effort: { type: 'string' },
        usage: { type: 'string' },
        cost: { type: 'string' },
      }, ['text']),
      render: (_args, value) => text(value.cost === undefined ? value.text : `${value.text}\n\n${value.cost}`),
    },
    timeoutMs: 60 * 60 * 1000,
      async execute(args, exec) { return handlers.consult(args, exec) },
    },
    {
    name: 'agy_review',
    description: 'Quality gate on finished work: agy returns a structured verdict (pass/fail) with concrete findings, ranked by severity. Call it after implementing and verifying, before reporting completion. By default the working-tree diff (plus new untracked files and any commits made during this task) is collected and sent, so agy judges the real change rather than a description; use scope "repo" only when it must follow callers across files. A failure keeps the gate shut until a later review passes. If the plugin has a preflight command configured it runs first, and a failure refuses the review without spending an agy call. Read-only: agy never changes files.',
    parameters: objectSchema({
      work: {
        type: 'string',
        description: 'What was changed and why. Optional under scope "diff": the diff is collected for you.',
      },
      requirements: {
        type: 'string',
        description: 'What the work must satisfy: the user request, acceptance criteria, or the plan agy produced earlier.',
      },
      evidence: {
        type: 'string',
        description: 'How it was verified: the exact test or check commands and their outcome. Reviews without evidence are weak; paste the real output, not a claim.',
      },
      scope: {
        type: 'string',
        enum: ['diff', 'repo'],
        description: 'diff (default) sends the collected working-tree diff; repo makes agy explore the checkout itself and costs a full cold start.',
      },
      focus: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional aspects to weigh hardest, such as "correctness", "error handling", "tests", "performance", "security", "API compatibility", "visual layout".',
      },
      screenshots: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional paths (workspace-relative, inside allowed roots, or under the system temp directory) to rendered screenshots/images that agy should open and inspect for visual quality.',
      },
      artifacts: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional paths (workspace-relative, inside allowed roots, or under the system temp directory) to generated deliverables (HTML, SVG, PDF, logs, reports) for agy to inspect alongside the diff.',
      },
      model: {
        type: 'string',
        description: 'agy model id from agy_models. Omit for the review tier default.',
      },
      effort: {
        type: 'string',
        enum: AGY_EFFORTS,
        description: 'Reasoning effort for this review. Omit for the review tier default.',
      },
      cwd: {
        type: 'string',
        description: 'Directory agy works from. Defaults to the session working directory.',
      },
    }),
    output: {
      schema: objectSchema({
        // `stale` (V1.1.1-FIX-06) is a pass that no longer covers the disk: the
        // settlement replaces the raw verdict with it. `partial`/`omittedFiles`
        // (FIX-05) say the diff was clipped and the gate stayed shut.
        verdict: { type: 'string', enum: ['pass', 'fail', 'stale'] },
        summary: { type: 'string' },
        findings: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              severity: { type: 'string', enum: ['blocker', 'major', 'minor', 'nit'] },
              file: { type: 'string' },
              line: { type: 'integer' },
              problem: { type: 'string' },
              fix: { type: 'string' },
            },
            required: ['severity', 'problem'],
          },
        },
        scope: { type: 'string' },
        round: { type: 'number' },
        review: { type: 'string' },
        preflight: { type: 'string' },
        adaptive: { type: 'string' },
        cost: { type: 'string' },
        stale: { type: 'boolean' },
        partial: { type: 'boolean' },
        omittedFiles: { type: 'array', items: { type: 'string' } },
        redactedCount: { type: 'number' },
        omittedSecretFiles: { type: 'array', items: { type: 'string' } },
        chunks: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              label: { type: 'string' },
              files: { type: 'array', items: { type: 'string' } },
              verdict: { type: 'string', enum: ['pass', 'fail'] },
              ms: { type: 'number' },
              findingsCount: { type: 'number' },
              error: { type: 'string' },
              invalid: { type: 'boolean' },
            },
          },
        },
        costEstimate: {
          type: 'object',
          additionalProperties: false,
          properties: {
            chunkCount: { type: 'number' },
            estimatedCalls: { type: 'number' },
            estimatedInputTokens: { type: 'number' },
            wouldExceedSoftLimit: { type: 'boolean' },
            warning: { type: 'string' },
          },
        },
      }, ['verdict', 'summary', 'findings', 'scope', 'round', 'review']),
      render: (_args, value) => text(value.preflight === undefined ? value.review : `${value.preflight}\n\n${value.review}`),
    },
    timeoutMs: 60 * 60 * 1000,
      async execute(args, exec) { return handlers.review(args, exec) },
    },
    {
    name: 'agy_models',
    description: 'List the models the local Antigravity CLI accepts together with the active default routes, so the user can choose one and its reasoning effort.',
    parameters: objectSchema({}),
    output: {
      schema: objectSchema({
        models: { type: 'array', items: { type: 'string' } },
        efforts: { type: 'array', items: { type: 'string' } },
        defaults: {
          type: 'object',
          additionalProperties: false,
          properties: {
            plan: { type: 'string' },
            consult: { type: 'string' },
            review: { type: 'string' },
          },
          required: ['plan', 'consult', 'review'],
        },
      }, ['models', 'efforts', 'defaults']),
      render: (_args, value) => text(
        `Models:\n${value.models.join('\n')}\n\nReasoning efforts: ${value.efforts.join(', ')}\n\nConfigured defaults:\n  plan: ${value.defaults.plan}\n  consult: ${value.defaults.consult}\n  review: ${value.defaults.review}`,
      ),
    },
      async execute(args, exec) { return handlers.models(args, exec) },
    },
    {
    name: 'agy_routes',
    description: 'Record the user\'s chosen agy model and reasoning effort for this task (planning, quick consult, and review) for every later root-agent call instead of relying on memory. Only the root agent may call agy_* tools; subagents execute assigned work and remain governed by the delegation budget.',
    parameters: objectSchema({
      planModel: { type: 'string', description: 'Model id for planning (and review fallback if reviewModel is omitted).' },
      planEffort: { type: 'string', enum: AGY_EFFORTS, description: 'Reasoning effort for planning (and review fallback).' },
      consultModel: { type: 'string', description: 'Model id for quick lookups (`mode: quick`). Omit to keep the cheap consult default.' },
      consultEffort: { type: 'string', enum: AGY_EFFORTS, description: 'Reasoning effort for quick lookups.' },
      reviewModel: { type: 'string', description: 'Model id for `agy_review`. Omit to inherit planModel.' },
      reviewEffort: { type: 'string', enum: AGY_EFFORTS, description: 'Reasoning effort for `agy_review`. Omit to inherit planEffort.' },
      planEnabled: { type: 'boolean', description: 'Whether the planning tier may run for this task. False blocks agy_consult (plan mode) before any subprocess starts.' },
      consultEnabled: { type: 'boolean', description: 'Whether the quick tier may run for this task. False blocks agy_consult with mode "quick".' },
      reviewEnabled: { type: 'boolean', description: 'Whether the review tier may run for this task. False blocks agy_review and the closing gate.' },
    }),
    output: {
      schema: objectSchema({
        plan: { type: 'string' },
        consult: { type: 'string' },
        review: { type: 'string' },
      }, ['plan', 'consult', 'review']),
      render: (_args, value) => text(`Active agy routes for this task:\n  plan: ${value.plan}\n  consult: ${value.consult}\n  review: ${value.review}`),
    },
      async execute(args, exec) { return handlers.routes(args, exec) },
    },
    {
    name: 'agy_delegation_budget',
    description: 'Record the user\'s answer about delegated work for this task: whether subagents may run at all, how many may run at once, and how many delegation levels deep they may go. Enforcement is immediate for every later subagent, subagent_fork and workflow call.',
    parameters: objectSchema({
      allow: {
        type: 'boolean',
        description: 'Whether the user allows this task to delegate work to subagents at all.',
      },
      maxChildren: {
        type: 'number',
        description: 'How many subagents may run at the same time. May be 0.',
      },
      maxDepth: {
        type: 'number',
        description: 'How many delegation levels are allowed below you (1 = your direct children only, 0 = you cannot delegate).',
      },
    }, ['allow', 'maxChildren', 'maxDepth']),
    output: {
      schema: objectSchema({
        allow: { type: 'boolean' },
        maxChildren: { type: 'number' },
        maxDepth: { type: 'number' },
      }, ['allow', 'maxChildren', 'maxDepth']),
      render: (_args, value) => text(value.allow
        ? `Delegation allowed: up to ${value.maxChildren} running subagent(s), ${value.maxDepth} level(s) deep.`
        : 'Delegation disabled for this task; all work is carried out directly.'),
    },
      async execute(args, exec) { return handlers.delegationBudget(args, exec) },
    },
  ]
}

/** Register the five definitions on the Host tool registry. */
export function registerTools(ctx, handlers) {
  for (const definition of createToolDefinitions(handlers)) {
    ctx.tools.register(definition)
  }
}