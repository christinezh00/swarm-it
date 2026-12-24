/**
 * Multi-candidate split scoring and selection.
 *
 * The three candidates are evaluated locally with weighted, transparent
 * sub-scores. No model-side self-ranking can override this selection.
 *
 * Parallelism is normalized against the largest plan in the candidate set
 * (capped by the effective tier ceiling), not against the raw tier cap. Using
 * the raw cap made every plan look equally non-parallel whenever the task had
 * fewer natural work units than a large XQC ceiling, so cost dominated and the
 * evaluator's conservative plan almost always won.
 */

import {
  PLAN_KINDS,
  TIERS,
  WORKER_PROMPT_OVERHEAD_TOKENS,
  EVALUATION_OVERHEAD_TOKENS,
  SUMMARY_OVERHEAD_TOKENS,
} from './constants.js'
import { clamp, roundTo } from './util.js'

const KIND_PRIORITY = { balanced: 0, conservative: 1, fine: 2 }

/** Weight set for one tier. XQC lowers cost pressure and raises parallel/risk. */
export function weightsFor(mode) {
  return TIERS[mode]?.weights ?? TIERS.balance.weights
}

/**
 * Validate a task graph and derive structural measures used by scoring.
 * Dependencies must name existing task ids, cannot name self, and must be acyclic.
 *
 * @param {Array<{id:string,title:string,dependsOn:string[]}>} subtasks
 */
export function analyzeTaskGraph(subtasks) {
  const n = subtasks.length
  const byId = new Map()
  for (const task of subtasks) {
    if (!task || typeof task.id !== 'string' || !task.id) throw new Error('子任务缺少有效 ID')
    if (byId.has(task.id)) throw new Error(`子任务 ID 重复：${task.id}`)
    byId.set(task.id, task)
  }
  if (n === 0) throw new Error('拆分方案至少需要一个子任务')

  const indegree = new Map()
  const dependents = new Map()
  const level = new Map()
  let edges = 0
  let dependentCount = 0
  for (const task of subtasks) {
    const deps = Array.isArray(task.dependsOn) ? [...new Set(task.dependsOn)] : []
    task.dependsOn = deps
    indegree.set(task.id, 0)
    dependents.set(task.id, [])
    level.set(task.id, 0)
  }
  for (const task of subtasks) {
    for (const dep of task.dependsOn) {
      if (dep === task.id) throw new Error(`子任务 ${task.id} 不能依赖自身`)
      if (!byId.has(dep)) throw new Error(`子任务 ${task.id} 依赖不存在的任务 ${dep}`)
      indegree.set(task.id, indegree.get(task.id) + 1)
      dependents.get(dep).push(task.id)
      edges += 1
    }
    if (task.dependsOn.length > 0) dependentCount += 1
  }

  // Kahn topological order, longest-path levels, and wave widths.
  let ready = []
  for (const task of subtasks) if (indegree.get(task.id) === 0) ready.push(task.id)
  let processed = 0
  let maxWidth = 0
  let levels = 0
  while (ready.length > 0) {
    maxWidth = Math.max(maxWidth, ready.length)
    levels += 1
    const next = []
    for (const id of ready) {
      processed += 1
      level.set(id, level.get(id) || 1)
      for (const child of dependents.get(id)) {
        level.set(child, Math.max(level.get(child) || 0, level.get(id) + 1))
        const remaining = indegree.get(child) - 1
        indegree.set(child, remaining)
        if (remaining === 0) next.push(child)
      }
    }
    ready = next
  }
  if (processed !== n) throw new Error('子任务依赖关系存在循环')

  for (const task of subtasks) {
    if ((level.get(task.id) || 0) === 0) level.set(task.id, 1)
  }
  const deepest = Math.max(1, ...[...level.values()])
  return {
    n,
    edges,
    dependencyRatio: n > 0 ? edges / n : 0,
    independentRatio: n > 0 ? (n - dependentCount) / n : 0,
    width: maxWidth || 1,
    levels: deepest,
  }
}

/** Recompute the effective token cost of a candidate after edits. */
export function recomputeCandidateCost(candidate) {
  const workerTotal = candidate.subtasks.reduce((sum, task) => {
    const estimate = Math.max(100, Number(task.estimatedTokens) || 100)
    return sum + WORKER_PROMPT_OVERHEAD_TOKENS + estimate + Math.max(150, Math.round(estimate * 0.45))
  }, 0)
  candidate.effectiveCostTokens = workerTotal + EVALUATION_OVERHEAD_TOKENS + SUMMARY_OVERHEAD_TOKENS
  candidate.estimatedTotalTokens = candidate.effectiveCostTokens
  candidate.planCostTokens = workerTotal
  return candidate
}

/** Add locally computed sub-scores to already validated candidates. */
export function scoreCandidates(candidates, mode, cap, options = {}) {
  const weights = weightsFor(mode)
  const { keepSelectedId, edited = false } = options
  const usable = candidates.filter((candidate) => !candidate.degraded)
  if (usable.length === 0) {
    const degraded = candidates[0]
    if (degraded) {
      degraded.scores = { cost: null, parallel: null, risk: null, total: null, degraded: true }
    }
    return {
      candidates,
      selectedCandidateId: degraded?.id ?? PLAN_KINDS[1],
      selectedReason: '评估降级：沿用原始任务直接执行（受实际任务数约束）。',
      weights,
    }
  }

  let cheapest = Infinity
  let parallelBudget = 1
  for (const candidate of usable) {
    recomputeCandidateCost(candidate)
    cheapest = Math.min(cheapest, candidate.effectiveCostTokens)
    parallelBudget = Math.max(parallelBudget, candidate.subtasks.length)
  }
  if (!Number.isFinite(cheapest) || cheapest <= 0) cheapest = 1
  parallelBudget = Math.max(1, Math.min(Math.max(1, cap), parallelBudget))

  for (const candidate of usable) {
    const structure = analyzeTaskGraph(candidate.subtasks)
    const widthRatio = clamp(structure.width / parallelBudget, 0, 1)
    const parallel = roundTo(100 * (0.8 * widthRatio + 0.2 * structure.independentRatio), 2)
    const cost = roundTo(100 * clamp(cheapest / Math.max(1, candidate.effectiveCostTokens), 0, 1), 2)
    const clarity = clamp(Number(candidate.quality?.boundaryClarity ?? 65), 0, 100)
    const mergeRisk = clamp(Number(candidate.quality?.mergeRisk ?? 35), 0, 100)
    const risk = roundTo(clamp(
      0.6 * clarity + 0.4 * (100 - mergeRisk) - Math.min(25, 8 * structure.dependencyRatio),
      0,
      100,
    ), 2)
    const total = roundTo(cost * weights.cost + parallel * weights.parallel + risk * weights.risk, 2)
    candidate.scores = { cost, parallel, risk, total, degraded: false }
    candidate.structure = structure
  }

  let selected = usable[0]
  for (let index = 1; index < usable.length; index += 1) {
    const candidate = usable[index]
    const bestTotal = selected.scores.total
    const candidateTotal = candidate.scores.total
    if (candidateTotal > bestTotal + 0.0001) selected = candidate
    else if (Math.abs(candidateTotal - bestTotal) <= 0.0001
      && (KIND_PRIORITY[candidate.kind] ?? 9) < (KIND_PRIORITY[selected.kind] ?? 9)) {
      selected = candidate
    }
  }

  const effectiveSelectedId = keepSelectedId
    && usable.some((candidate) => candidate.id === keepSelectedId)
    ? keepSelectedId
    : selected.id
  const effectiveSelected = usable.find((candidate) => candidate.id === effectiveSelectedId) ?? selected
  for (const candidate of candidates) candidate.selected = candidate.id === effectiveSelectedId

  let selectedReason
  if (keepSelectedId) {
    selectedReason = edited
      ? '保留手动选择的方案；成本、并行收益与风险分已按当前子任务结构重新计算。'
      : '保留用户手动选择的方案。'
  } else {
    const weightText = mode === 'xqc'
      ? `XQC 权重：成本 ${weights.cost} / 并行 ${weights.parallel} / 风险 ${weights.risk}（弱化成本约束）`
      : `权重：成本 ${weights.cost} / 并行 ${weights.parallel} / 风险 ${weights.risk}`
    selectedReason = `加权总分最高（${effectiveSelected.scores.total.toFixed(1)} 分；成本 ${effectiveSelected.scores.cost.toFixed(1)} / 并行 ${effectiveSelected.scores.parallel.toFixed(1)} / 风险 ${effectiveSelected.scores.risk.toFixed(1)}；${weightText}）。`
  }
  return {
    candidates,
    selectedCandidateId: effectiveSelectedId,
    selectedReason,
    weights,
  }
}

/**
 * Convert one candidate into runnable task records.
 * Candidate subtasks keep their own stable ids, so manual edits and switching
 * back to a candidate both preserve dependency references.
 */
export function candidateToTasks(candidate) {
  return candidate.subtasks.map((subtask) => ({
    id: subtask.id,
    title: subtask.title,
    description: subtask.description,
    estimatedTokens: subtask.estimatedTokens,
    dependsOn: [...(subtask.dependsOn || [])],
  }))
}
