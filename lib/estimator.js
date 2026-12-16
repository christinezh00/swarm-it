/**
 * Local, deliberately rough token estimates.
 *
 * Popup numbers are guidance only: the final estimator is the provider's
 * reported usage. Plan scoring uses the same estimator so a fragment-heavy
 * plan pays for the duplicated worker prompt/context it creates.
 */

import {
  EVALUATION_OVERHEAD_TOKENS,
  PLAN_KINDS,
  SUMMARY_OVERHEAD_TOKENS,
  TIER_ORDER,
  TIERS,
  WORKER_PROMPT_OVERHEAD_TOKENS,
} from './constants.js'

/** Rough token count for mixed Chinese/ASCII prose. */
export function estimateTextTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return 0
  let cjk = 0
  let other = 0
  for (const char of text) {
    if (/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(char)) cjk += 1
    else other += 1
  }
  return Math.max(1, Math.round(cjk * 0.8 + other / 4))
}

/** Cost model for one worker prompt + expected answer. */
export function estimateOneWorker(taskTokens, workerTokens) {
  const input = WORKER_PROMPT_OVERHEAD_TOKENS + taskTokens + workerTokens
  const output = Math.max(350, Math.min(5000, Math.round(workerTokens * 1.2 + 300)))
  return { input, output, total: input + output }
}

/** Cost model for one candidate plan, including fixed per-worker overhead. */
export function computePlanCost(subtasks) {
  let workerTotal = 0
  for (const subtask of subtasks) {
    const input = WORKER_PROMPT_OVERHEAD_TOKENS + Math.max(50, subtask.estimatedTokens)
    const output = Math.max(150, Math.round(subtask.estimatedTokens * 0.45))
    workerTotal += input + output
  }
  return {
    workerTotal,
    effectiveCostTokens: workerTotal + EVALUATION_OVERHEAD_TOKENS + SUMMARY_OVERHEAD_TOKENS,
  }
}

/**
 * Estimate the four tier popups. XQC returns both validator-off and
 * validator-on values because the user's stored preference decides which one
 * the chooser shows.
 */
export function estimateTierCosts(taskText, config) {
  const taskTokens = estimateTextTokens(taskText)
  // Reference split counts: a rough, not selected, decomposition. The popup
  // explicitly calls these estimates "参考".
  const baseCount = Math.max(2, Math.ceil(taskTokens / 1200))
  const perWorkerDigest = Math.max(120, Math.round(taskTokens * 0.08))
  const result = {}
  for (const tierId of TIER_ORDER) {
    const tier = TIERS[tierId]
    const multiplier = tierId === 'xqc' ? 1.35 : tierId === 'turbo' ? 1.1 : 1
    const count = Math.max(1, Math.min(tier.cap, Math.ceil(baseCount * multiplier)))
    const one = estimateOneWorker(Math.round(taskTokens / count) + perWorkerDigest, perWorkerDigest)
    const workers = one.total * count
    const summary = SUMMARY_OVERHEAD_TOKENS + Math.round(workers * 0.08)
    const total = EVALUATION_OVERHEAD_TOKENS + workers + summary
    if (tierId === 'xqc') {
      const validatorPerTask = 600 + perWorkerDigest
      const validator = count * validatorPerTask
      result[tierId] = {
        off: Math.round((total + 100) / 100) * 100,
        on: Math.round((total + validator + 100) / 100) * 100,
        count,
      }
    } else {
      result[tierId] = Math.round((total + 100) / 100) * 100
    }
  }
  return { taskTokens, tiers: result }
}

/** Approximate initial worker count used only before evaluation finishes. */
export function fallbackConcurrency(tierId, count) {
  return Math.max(1, Math.min(TIERS[tierId]?.initialTarget ?? 1, count ?? 1))
}

export function defaultPlanTitle(kind) {
  if (kind === 'conservative') return '保守粗拆分'
  if (kind === 'balanced') return '均衡拆分'
  if (kind === 'fine') return '偏细拆分'
  return String(kind)
}

export { PLAN_KINDS }
