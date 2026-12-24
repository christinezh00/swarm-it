/**
 * Split evaluation: one plugin-owned model call proposes exactly three
 * candidates, local validation bounds every field, and local weighted scoring
 * selects the plan. Any failure degrades safely to a single original-task plan
 * using the tier's cap as its initial concurrency.
 */

import {
  PLAN_KINDS,
  STRESS_TEST_CONCURRENCY,
  STRESS_TEST_TASK_COUNT,
  TIERS,
} from './constants.js'
import { initialTargetFor } from './allocation.js'
import { estimateTextTokens } from './estimator.js'
import { callModelText, resolveModelRoute } from './llm.js'
import {
  EVALUATION_SYSTEM_PROMPT,
  buildEvaluationUserPrompt,
} from './prompts.js'
import { analyzeTaskGraph, recomputeCandidateCost, scoreCandidates } from './scoring.js'
import {
  clamp,
  clip,
  errorMessage,
  isRecord,
  parseModelJson,
} from './util.js'

function numberOr(value, fallback) {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number : fallback
}

function qualityValue(value, fallback) {
  return clamp(numberOr(value, fallback), 0, 100)
}

/** Normalize one candidate's raw JSON into the bounded runtime plan shape. */
function normalizePlan(raw, kind, options) {
  if (!isRecord(raw)) throw new Error(`候选方案 ${kind} 不是对象`)
  const rawSubtasks = raw.subtasks
  if (!Array.isArray(rawSubtasks) || rawSubtasks.length === 0) throw new Error(`候选方案 ${kind} 缺少子任务`)
  if (rawSubtasks.length > options.maxSubtasks) {
    throw new Error(`候选方案 ${kind} 超过最大子任务数 ${options.maxSubtasks}`)
  }

  const normalized = rawSubtasks.map((entry, index) => {
    if (!isRecord(entry)) throw new Error(`候选方案 ${kind} 的第 ${index + 1} 个子任务不是对象`)
    const title = clip(typeof entry.title === 'string' ? entry.title.trim() : '', 200)
    const description = clip(typeof entry.description === 'string' ? entry.description.trim() : '', options.maxSubtaskChars)
    if (!title) throw new Error(`候选方案 ${kind} 的第 ${index + 1} 个子任务缺少标题`)
    if (!description) throw new Error(`候选方案 ${kind} 的第 ${index + 1} 个子任务缺少说明`)
    const rawEstimate = numberOr(entry.estimatedTokens, 0)
    const estimatedTokens = Math.round(clamp(
      rawEstimate > 0 ? rawEstimate : estimateTextTokens(description) + 500,
      100,
      200000,
    ))
    const deps = []
    if (Array.isArray(entry.dependsOn)) {
      for (const rawDep of entry.dependsOn) {
        const dep = Number(rawDep)
        if (!Number.isInteger(dep) || dep < 0 || dep >= rawSubtasks.length || dep === index) {
          throw new Error(`候选方案 ${kind} 的第 ${index + 1} 个子任务包含无效依赖下标：${String(rawDep)}`)
        }
        if (!deps.includes(dep)) deps.push(dep)
      }
    }
    return { title, description, estimatedTokens, depIndexes: deps }
  })

  const subtasks = normalized.map((entry, index) => ({
    id: `${kind}-${index + 1}`,
    title: entry.title,
    description: entry.description,
    estimatedTokens: entry.estimatedTokens,
    dependsOn: entry.depIndexes.map((dep) => `${kind}-${dep + 1}`),
  }))
  // Detect cycles and unknown references before this plan can enter scheduling.
  const structure = analyzeTaskGraph(subtasks)
  const rawRecommended = Math.round(numberOr(
    raw.recommendedConcurrency,
    Math.max(1, Math.min(options.cap, structure.width || 1)),
  ))
  const recommended = initialTargetFor({
    tierId: options.tierId || 'balance',
    cap: options.cap,
    width: structure.width,
    taskCount: subtasks.length,
    recommended: rawRecommended,
  })

  const plan = {
    id: kind,
    kind,
    title: clip(typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : kind, 160),
    summary: clip(typeof raw.summary === 'string' ? raw.summary.trim() : '', 1200),
    estimatedTotalTokens: 0,
    effectiveCostTokens: 0,
    planCostTokens: 0,
    dependencyNotes: clip(typeof raw.dependencyNotes === 'string' ? raw.dependencyNotes.trim() : '', 2500),
    recommendedConcurrency: clamp(recommended, 1, options.cap),
    quality: {
      boundaryClarity: qualityValue(raw.boundaryClarity, 65),
      mergeRisk: qualityValue(raw.mergeRisk, 35),
    },
    subtasks,
    scores: null,
    selected: false,
    degraded: false,
    edited: false,
  }
  recomputeCandidateCost(plan)
  return plan
}

/**
 * Validate the evaluator's JSON. Returns exactly three normalized candidates.
 * Throws on any deviation; the caller turns that into a degraded fallback.
 */
export function validateEvaluationResponse(parsed, { cap, maxSubtasks, maxSubtaskChars, tierId = 'balance' }) {
  const plansRaw = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.plans)
      ? parsed.plans
      : null
  if (!plansRaw || plansRaw.length !== 3) throw new Error('评估结果必须恰好包含 3 套候选方案')
  const byKind = new Map()
  for (const raw of plansRaw) {
    if (!isRecord(raw)) throw new Error('候选方案不是对象')
    const kind = raw.kind
    if (!PLAN_KINDS.includes(kind)) throw new Error(`未知的方案类型：${String(kind)}`)
    if (byKind.has(kind)) throw new Error(`方案类型重复：${kind}`)
    byKind.set(kind, raw)
  }
  return PLAN_KINDS.map((kind) => normalizePlan(byKind.get(kind), kind, {
    cap,
    maxSubtasks,
    maxSubtaskChars,
    tierId,
  }))
}

/** A single-plan fallback that requires no further model calls. */
export function buildFallbackPlan({ task, cap, maxSubtaskChars }) {
  const description = clip(task, maxSubtaskChars)
  const candidate = {
    id: 'fallback',
    kind: 'balanced',
    title: '原始任务直接执行（评估降级）',
    summary: '拆分评估不可用，按原始任务直接执行（单个任务，受实际任务数约束）。',
    estimatedTotalTokens: 0,
    effectiveCostTokens: 0,
    planCostTokens: 0,
    dependencyNotes: '无子任务依赖；单个子任务直接处理整个原始任务。',
    recommendedConcurrency: 1,
    quality: { boundaryClarity: 60, mergeRisk: 40 },
    subtasks: [{
      id: 'fallback-1',
      title: clip(task.replace(/\s+/g, ' ').trim(), 90) || '原始任务',
      description,
      estimatedTokens: Math.round(Math.max(200, estimateTextTokens(task))),
      dependsOn: [],
    }],
    scores: { cost: null, parallel: null, risk: null, total: null, degraded: true },
    selected: true,
    degraded: true,
    edited: false,
  }
  recomputeCandidateCost(candidate)
  return {
    candidates: [candidate],
    selectedCandidateId: 'fallback',
    selectedReason: '评估降级：沿用原始任务直接执行（受实际任务数约束）。',
    weights: TIERS.balance.weights,
    degraded: true,
    selected: candidate,
  }
}

/**
 * Build the deterministic plan used by the live 64-concurrency stress test.
 * It deliberately skips the evaluation model call: the test is about native
 * worker scheduling, not planner quality. Three synthetic candidates are
 * retained so the plan UI keeps its normal shape; the balanced one is fixed as
 * selected. Every subtask is independent and asks for a one-line result.
 */
export function buildStressTestEvaluation({ mode, cap, maxSubtasks, maxSubtaskChars }) {
  const plans = PLAN_KINDS.map((kind) => ({
    kind,
    title: kind === 'balanced'
      ? '真实 64 并发压力测试'
      : `真实 64 并发压力测试（${kind}）`,
    summary: `跳过拆分评估，直接载入 ${STRESS_TEST_TASK_COUNT} 个独立微任务；初始并发 ${STRESS_TEST_CONCURRENCY}。`,
    estimatedTotalTokens: 0,
    dependencyNotes: '全部子任务彼此独立；仅用于验证原生子代理并发与调度上限。',
    recommendedConcurrency: Math.min(STRESS_TEST_CONCURRENCY, cap),
    boundaryClarity: 80,
    mergeRisk: 20,
    subtasks: Array.from({ length: STRESS_TEST_TASK_COUNT }, (_, index) => {
      const id = String(index + 1).padStart(2, '0')
      return {
        title: `STRESS-${id}`,
        description: `只回复一行：STRESS-${id} OK。不要调用工具，不要解释，不要依赖其他任务。`,
        estimatedTokens: 300,
        dependsOn: [],
      }
    }),
  }))
  const candidates = validateEvaluationResponse(
    { plans },
    { cap, maxSubtasks, maxSubtaskChars, tierId: mode },
  )
  // The stress test deliberately starts all the way at 64 (bypassing the
  // normal XQC first-tick ceiling) so it can verify the native scheduler cap.
  for (const candidate of candidates) {
    candidate.recommendedConcurrency = Math.min(STRESS_TEST_CONCURRENCY, cap)
  }
  const scored = scoreCandidates(candidates, mode, cap, { keepSelectedId: 'balanced' })
  const selected = scored.candidates.find((candidate) => candidate.id === scored.selectedCandidateId)
    || scored.candidates[0]
  return {
    candidates: scored.candidates,
    selectedCandidateId: scored.selectedCandidateId,
    selectedReason: `真实 ${STRESS_TEST_CONCURRENCY} 并发压力测试：跳过拆分评估，直接载入 ${STRESS_TEST_TASK_COUNT} 个独立微任务，初始并发 ${STRESS_TEST_CONCURRENCY}。`,
    weights: scored.weights,
    degraded: false,
    selected,
    rawText: '',
  }
}

/**
 * Run evaluation and weighted selection. On timeout, provider error, invalid
 * JSON, or invalid plans, returns the safe fallback instead of throwing.
 */
export async function evaluateTask({ ctx, run, config, signal }) {
  const state = run.state
  const mode = state.mode
  const cap = state.effectiveCap
  const taskTokens = estimateTextTokens(state.taskText)
  let rawText = ''
  try {
    const route = resolveModelRoute(run.rootAgent)
    if (!route) throw new Error('当前对话没有可用的模型路由')
    rawText = await callModelText({
      ctx,
      run,
      route,
      system: EVALUATION_SYSTEM_PROMPT,
      prompt: buildEvaluationUserPrompt({
        mode,
        cap,
        maxSubtasks: config.maxSubtasks,
        xqc: mode === 'xqc',
        task: state.taskText,
        taskTokens,
        maxTaskChars: config.maxTaskChars,
      }),
      maxTokens: config.evalMaxTokens,
      timeoutMs: config.evalTimeoutMs,
      signal,
      category: 'eval',
      purpose: 'swarm-it:evaluate',
    })
    const parsed = parseModelJson(rawText)
    if (parsed === undefined) throw new Error('评估返回不是有效 JSON')
    const candidates = validateEvaluationResponse(parsed, {
      cap,
      maxSubtasks: config.maxSubtasks,
      maxSubtaskChars: config.maxSubtaskChars,
      tierId: mode,
    })
    const scored = scoreCandidates(candidates, mode, cap)
    const selected = scored.candidates.find((candidate) => candidate.id === scored.selectedCandidateId)
    if (!selected) throw new Error('加权评分没有选出方案')
    return {
      ...scored,
      candidates: scored.candidates,
      degraded: false,
      selected,
      rawText,
    }
  } catch (error) {
    // A stop/switch abort is not an evaluation failure to degrade from.
    if (signal?.aborted) throw error
    const fallback = buildFallbackPlan({
      task: state.taskText,
      cap,
      maxSubtaskChars: config.maxSubtaskChars,
    })
    return {
      ...fallback,
      degraded: true,
      error: errorMessage(error),
      rawText,
    }
  }
}
