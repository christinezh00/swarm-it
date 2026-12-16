/**
 * Optional XQC middle pre-review Agent.
 *
 * It is a pre-review layer only: it receives one completed worker result plus a
 * digest of other results and returns bounded annotations. The worker's own
 * text is never rewritten, shortened, or replaced. A validation call failure
 * is handled by the run controller by turning the layer off, not by failing
 * the worker.
 */

import { callModelText, resolveModelRoute } from './llm.js'
import {
  VALIDATOR_SYSTEM_PROMPT,
  buildValidationUserPrompt,
} from './prompts.js'
import {
  clamp,
  clip,
  isRecord,
  parseModelJson,
  safeArray,
  safeStringArray,
} from './util.js'

const RISKS = new Set(['low', 'medium', 'high'])

/** Validate and bound the pre-review annotation JSON. Throws on malformed output. */
export function normalizeAnnotations(raw) {
  if (!isRecord(raw)) throw new Error('校验结果不是 JSON 对象')
  if (typeof raw.offTopic !== 'boolean') throw new Error('校验结果缺少布尔字段 offTopic')
  if (!RISKS.has(raw.hallucinationRisk)) throw new Error('校验结果缺少合法 hallucinationRisk')
  if (typeof raw.formatOk !== 'boolean') throw new Error('校验结果缺少布尔字段 formatOk')
  const confidence = Number(raw.confidence)
  return {
    offTopic: raw.offTopic,
    offTopicNote: clip(typeof raw.offTopicNote === 'string' ? raw.offTopicNote.trim() : '', 800),
    hallucinationRisk: raw.hallucinationRisk,
    hallucinationNotes: safeStringArray(raw.hallucinationNotes, 8, 500),
    formatOk: raw.formatOk,
    formatNotes: safeStringArray(raw.formatNotes, 8, 500),
    conflictHints: safeStringArray(raw.conflictHints, 8, 600),
    overall: clip(typeof raw.overall === 'string' ? raw.overall.trim() : '', 1000),
    confidence: Number.isFinite(confidence) ? clamp(confidence, 0, 1) : 0,
    reviewedAt: Date.now(),
  }
}

/**
 * Run one bounded pre-review call. The caller holds the validation limit slot
 * while this function executes and owns aborts/cleanup on the run side.
 */
export async function validateWorkerResult({
  ctx,
  run,
  task,
  config,
  signal,
  limiter,
  otherBriefs,
}) {
  if (!limiter) throw new Error('校验并发限制器不可用')
  const release = await limiter.acquire(signal)
  try {
    if (signal?.aborted) throw signal.reason ?? new Error('aborted')
    const route = resolveModelRoute(run.rootAgent)
    if (!route) throw new Error('当前对话没有可用的模型路由')
    const rawText = await callModelText({
      ctx,
      run,
      route,
      system: VALIDATOR_SYSTEM_PROMPT,
      prompt: buildValidationUserPrompt({
        task: run.state.taskText,
        subtask: task,
        result: task.result || '',
        otherBriefs,
        maxResultChars: config.maxValidationResultChars,
      }),
      maxTokens: config.validatorMaxTokens,
      timeoutMs: config.validatorTimeoutMs,
      signal,
      category: 'validator',
      purpose: 'swarm-it:validate',
    })
    const parsed = parseModelJson(rawText)
    if (parsed === undefined) throw new Error('校验返回不是有效 JSON')
    return { annotations: normalizeAnnotations(parsed), rawText }
  } finally {
    release()
  }
}
