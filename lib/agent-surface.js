/**
 * Model-facing integration:
 *   - one scoped-to-root system-prompt section (auto-detection + read-only
 *     progress guidance);
 *   - the read-only `swarm_it_status` tool used for in-chat progress queries
 *     without touching worker slots or scheduling.
 */

import { buildSwarmSystemPrompt } from './prompts.js'
import { clip, errorMessage } from './util.js'

export const STATUS_TOOL_NAME = 'swarm_it_status'

const USAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    input: { type: 'number' },
    output: { type: 'number' },
    cacheRead: { type: 'number' },
    cacheWrite: { type: 'number' },
    total: { type: 'number' },
  },
}

function emptyUsageSchema() {
  return USAGE_SCHEMA
}

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'active', 'status', 'mode', 'swarmId', 'activeWorkers', 'peakActive', 'targetConcurrency', 'maxConcurrency',
    'validatorEnabled', 'validatorBroken', 'counts', 'tokens', 'budgetLimit', 'budgetHalted',
    'stressTest', 'alerts', 'completedTasks', 'summary', 'task', 'message', 'debounced',
  ],
  properties: {
    active: { type: 'boolean' },
    status: { type: 'string' },
    mode: { type: 'string' },
    swarmId: { type: 'string' },
    activeWorkers: { type: 'number' },
    peakActive: { type: 'number' },
    targetConcurrency: { type: 'number' },
    maxConcurrency: { type: 'number' },
    validatorEnabled: { type: 'boolean' },
    validatorBroken: { type: 'boolean' },
    stressTest: { type: 'boolean' },
    counts: {
      type: 'object',
      additionalProperties: false,
      required: ['queued', 'running', 'validating', 'sleeping', 'completed', 'failed', 'total', 'active'],
      properties: {
        queued: { type: 'number' },
        running: { type: 'number' },
        validating: { type: 'number' },
        sleeping: { type: 'number' },
        completed: { type: 'number' },
        failed: { type: 'number' },
        total: { type: 'number' },
        active: { type: 'number' },
      },
    },
    tokens: {
      type: 'object',
      additionalProperties: false,
      required: ['eval', 'worker', 'validator', 'summary', 'total'],
      properties: {
        eval: { type: 'number' },
        worker: { type: 'number' },
        validator: { type: 'number' },
        summary: { type: 'number' },
        total: { type: 'number' },
      },
    },
    budgetLimit: { type: 'number' },
    budgetHalted: { type: 'boolean' },
    alerts: { type: 'array', items: { type: 'string' } },
    completedTasks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'brief'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          brief: { type: 'string' },
        },
      },
    },
    summary: { type: 'string' },
    task: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'title', 'status', 'result', 'error', 'attempts', 'validationSummary'],
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        status: { type: 'string' },
        result: { type: 'string' },
        error: { type: 'string' },
        attempts: { type: 'number' },
        validationSummary: { type: 'string' },
      },
    },
    message: { type: 'string' },
    debounced: { type: 'boolean' },
  },
}

function renderStatus(args, value) {
  const taskAction = args && args.action === 'task_result'
  const lines = []
  if (taskAction) {
    const task = value.task
    if (task.id) {
      lines.push(`Swarm IT task ${task.id} — ${task.title}`)
      lines.push(`Status: ${task.status}; attempts: ${task.attempts}`)
      if (task.error) lines.push(`Error: ${task.error}`)
      lines.push(`Validation: ${task.validationSummary || 'none'}`)
      lines.push('')
      lines.push(task.result || '(no text result)')
    } else {
      lines.push(value.message || 'Task not found')
    }
    if (value.debounced) lines.push('', '(Debounced read: the same query was served from the short progress cache.)')
    return [{ type: 'text', text: clip(lines.join('\n'), 36000) }]
  }
  const c = value.counts
  lines.push(`Swarm IT ${value.active ? 'is active' : 'is not active'} (status: ${value.status}${value.mode ? `, mode: ${value.mode}` : ''}).`)
  lines.push(`Workers: active ${value.activeWorkers}, peak ${value.peakActive}, target ${value.targetConcurrency}, effective cap ${value.maxConcurrency}.`)
  if (value.stressTest) lines.push('Run type: live 64-worker stress test (split evaluation skipped).')
  lines.push(`Tasks: completed ${c.completed}, failed ${c.failed}, queued ${c.queued}, sleeping ${c.sleeping}, running ${c.running}, validating ${c.validating}, total ${c.total}.`)
  lines.push(`Tokens: total ${value.tokens.total} (eval ${value.tokens.eval}, worker ${value.tokens.worker}, validator ${value.tokens.validator}, summary ${value.tokens.summary}).`)
  if (value.budgetLimit > 0) lines.push(`Budget limit: ${value.budgetLimit}${value.budgetHalted ? ' (budget gate triggered)' : ''}.`)
  if (value.mode === 'xqc') lines.push(`Middle validation Agent: ${value.validatorEnabled ? 'on' : 'off'}${value.validatorBroken ? ' (auto-disabled after a failure)' : ''}.`)
  if (value.alerts.length > 0) lines.push(`Alerts: ${value.alerts.join(' | ')}`)
  if (value.completedTasks.length > 0) {
    lines.push('Completed sub-task briefs:')
    for (const task of value.completedTasks) lines.push(`- ${task.id} — ${task.title}: ${task.brief}`)
  }
  if (value.summary) {
    lines.push('', 'Final summary:', value.summary)
  }
  if (value.message) lines.push('', value.message)
  if (value.debounced) lines.push('(Debounced read: the same query was served from the short progress cache.)')
  return [{ type: 'text', text: clip(lines.join('\n'), 40000) }]
}

export function registerAgentSurface(ctx, manager) {
  // Section order 3200 sits after tool sections and before the SDK/tail
  // sections. Child Agents are excluded because their session origin is
  // "subagent".
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'swarm-it:root-guidance',
    order: 3200,
    text(context) {
      const session = context.session
      if (!session || session.header?.origin === 'subagent') return ''
      const record = manager.sessions.get(session.id)
      const run = record?.swarm || null
      const active = Boolean(run && !['completed', 'cancelled', 'failed'].includes(run.state.status))
      const hasRecord = Boolean(run || record?.history?.length)
      return buildSwarmSystemPrompt({
        autoSuggest: manager.autoSuggest,
        active,
        hasRecord,
        pending: Boolean(record?.pending),
      })
    },
  }), 'swarm-it: root agent guidance')

  const tool = {
    name: STATUS_TOOL_NAME,
    description: [
      'Read-only Swarm IT status for the current conversation.',
      'Use action "progress" when the user asks how Swarm IT is doing: completed, queued, sleeping, and failed counts, current and peak concurrency, token use, budget, alerts, and brief results of completed sub-tasks.',
      'Use action "task_result" with taskId when the user asks for one completed sub-task result.',
      'Progress queries never stop, interrupt, or reschedule Swarm IT and never consume worker slots. This tool cannot change plans, concurrency, budgets, retries, or the XQC validation switch; only the user-facing confirmation window or Swarm IT panel can change those.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['progress', 'task_result'],
          description: 'progress for the live overview; task_result for one sub-task result.',
        },
        taskId: {
          type: 'string',
          description: 'Sub-task id from a previous progress result. Required for task_result.',
        },
      },
    },
    host: 'independent',
    isConcurrencySafe() {
      return true
    },
    async execute(args, exec) {
      const sessionId = exec?.agent?.id
      if (!sessionId) throw new Error('Swarm IT 状态只能从对话中的主代理读取')
      return manager.progressForTool(sessionId, args || {})
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: renderStatus,
    },
  }
  ctx.effect(() => ctx.tools.register(tool), 'swarm-it: read-only status tool')
}

/** Used only to keep the JSON-schema declaration visibly paired with its value. */
export { emptyUsageSchema }
