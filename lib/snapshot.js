/**
 * Wire-friendly snapshots for the Web panel, the SSE stream, and the
 * read-only progress tool. Snapshots never include credentials, raw LLM
 * requests, or complete worker transcripts; task details are fetched on demand.
 */

import {
  FINISHED_STATUSES,
  SWARM_MARKER,
  TIERS,
  TIER_ORDER,
  TOKEN_CATEGORIES,
} from './constants.js'
import { clip } from './util.js'

function copyUsage(usage) {
  return {
    input: usage?.input ?? 0,
    output: usage?.output ?? 0,
    cacheRead: usage?.cacheRead ?? 0,
    cacheWrite: usage?.cacheWrite ?? 0,
    total: usage?.total ?? 0,
  }
}

function copyTokens(tokens) {
  const result = {}
  for (const category of [...TOKEN_CATEGORIES, 'total']) result[category] = copyUsage(tokens?.[category])
  return result
}

export function taskSummary(task) {
  return {
    id: task.id,
    title: task.title,
    estimatedTokens: task.estimatedTokens,
    dependsOn: [...(task.dependsOn || [])],
    status: task.status,
    phase: task.phase || task.status,
    attempts: task.attempts || 0,
    canceled: Boolean(task.canceled),
    cancelRequested: Boolean(task.cancelRequested),
    error: task.error || null,
    errorKind: task.errorKind || null,
    sleep: task.status === 'sleeping' ? {
      reason: task.sleepingReason || '',
      kind: task.sleepingKind || null,
      retryAt: task.retryAt || null,
      paused: Boolean(task.retryPaused),
    } : null,
    retryCounts: { ...(task.retryCounts || {}) },
    attemptsExhausted: Boolean(task.attemptsExhausted),
    validation: task.validation || null,
    hasResult: typeof task.result === 'string' && task.result.length > 0,
    brief: task.result ? clip(task.result.replace(/\s+/g, ' ').trim(), 260) : '',
    resultChars: task.result ? task.result.length : 0,
    streamTruncated: Boolean(task.streamTruncated),
    tokens: copyUsage(task.tokens),
    startedAt: task.startedAt || null,
    finishedAt: task.finishedAt || null,
    isProbe: Boolean(task.isProbe),
  }
}

/** Full detail for the drawer's result viewer and the task_result tool action. */
export function taskDetail(task) {
  return {
    ...taskSummary(task),
    description: task.description,
    result: task.result || '',
    resultTruncated: Boolean(task.resultTruncated),
    error: task.error || null,
    validation: task.validation || null,
  }
}

export function candidateSummary(candidate) {
  return {
    id: candidate.id,
    kind: candidate.kind,
    title: candidate.title,
    summary: candidate.summary,
    estimatedTotalTokens: candidate.estimatedTotalTokens,
    effectiveCostTokens: candidate.effectiveCostTokens,
    planCostTokens: candidate.planCostTokens,
    dependencyNotes: candidate.dependencyNotes,
    recommendedConcurrency: candidate.recommendedConcurrency,
    quality: candidate.quality,
    scores: candidate.scores,
    selected: Boolean(candidate.selected),
    degraded: Boolean(candidate.degraded),
    edited: Boolean(candidate.edited),
    subtasks: candidate.subtasks.map((subtask) => ({
      id: subtask.id,
      title: subtask.title,
      description: subtask.description,
      estimatedTokens: subtask.estimatedTokens,
      dependsOn: [...(subtask.dependsOn || [])],
    })),
  }
}

export function runSnapshot(run, manager) {
  const state = run.state
  const counts = {
    queued: 0,
    running: 0,
    validating: 0,
    sleeping: 0,
    completed: 0,
    failed: 0,
    total: state.tasks.length,
    active: state.activeWorkers,
  }
  for (const task of state.tasks) {
    if (task.status === 'queued') counts.queued += 1
    else if (task.status === 'running') counts.running += 1
    else if (task.status === 'validating') counts.validating += 1
    else if (task.status === 'sleeping') counts.sleeping += 1
    else if (task.status === 'completed') counts.completed += 1
    else if (task.status === 'failed') counts.failed += 1
  }
  counts.settled = counts.completed + counts.failed
  counts.canceled = state.tasks.filter((task) => task.status === 'failed' && task.canceled).length

  const alerts = state.alerts.map((alert) => ({ ...alert }))
  return {
    id: run.id,
    status: state.status,
    mode: state.mode,
    cap: state.cap,
    nativeLimit: state.nativeLimit,
    effectiveCap: state.effectiveCap,
    targetConcurrency: state.targetConcurrency,
    activeWorkers: state.activeWorkers,
    peakActive: state.peakActive,
    validatorAllowed: Boolean(TIERS[state.mode]?.validatorAllowed),
    validatorDesired: Boolean(state.validatorDesired),
    validatorEnabled: Boolean(run.validatorActive()),
    validatorBroken: Boolean(state.validatorBroken),
    validatorUsed: Boolean(state.validatorUsed),
    summaryMode: state.summaryMode,
    taskPreview: clip(state.taskText.replace(/\s+/g, ' ').trim(), 600),
    taskChars: state.taskText.length,
    createdAt: state.createdAt,
    startedAt: state.startedAt,
    evalFinishedAt: state.evalFinishedAt || null,
    finishedAt: state.finishedAt,
    evaluating: state.status === 'evaluating',
    degradedEvaluation: Boolean(state.degradedEvaluation),
    stressTest: Boolean(state.stressTest),
    evalError: state.evalError || null,
    planEstimate: state.planEstimate || 0,
    recommendedConcurrency: state.recommendedConcurrency || 0,
    initialConcurrency: state.initialConcurrency || 0,
    planEdited: Boolean(state.planEdited),
    budgetLimit: state.budgetLimit,
    budgetHalted: Boolean(state.budgetHalted),
    budgetHaltAt: state.budgetHaltAt || null,
    counts,
    tokens: copyTokens(state.tokens),
    metrics: {
      sampledAt: state.metrics.sampledAt || null,
      heapUsed: state.metrics.heapUsed || 0,
      heapLimit: state.metrics.heapLimit || 0,
      heapRatio: state.metrics.heapRatio || 0,
      eventLoopP99Ms: state.metrics.eventLoopP99Ms || 0,
      memoryLevel: state.metrics.memoryLevel || 'healthy',
      eventLoopLevel: state.metrics.eventLoopLevel || 'healthy',
      errorLevel: state.metrics.errorLevel || 'healthy',
      level: state.metrics.level || 'healthy',
      errorStats: state.metrics.errorStats || null,
    },
    streamingPaused: Boolean(run.streamingPaused()),
    circuitBreaker: { ...state.circuitBreaker },
    alerts,
    candidates: state.candidates.map(candidateSummary),
    selectedCandidateId: state.selectedCandidateId,
    selectedReason: state.selectedReason,
    selectedPlan: state.selectedPlanId,
    tasks: state.tasks.map(taskSummary),
    summary: state.summary || null,
    summaryAt: state.summaryAt || null,
    summaryError: state.summaryError || null,
    summaryFallback: Boolean(state.summaryFallback),
    debugLogs: manager.debug ? state.debugLogs.map((entry) => ({ ...entry })) : [],
    validatorLimiter: state.validatorLimiter ? { ...state.validatorLimiter } : null,
    staticFallback: Boolean(state.degradedStatic),
    terminated: Boolean(run.terminated),
  }
}

export function historyRecord(run) {
  const state = run.state
  const failedTasks = state.tasks
    .filter((task) => task.status === 'failed' && !task.canceled)
    .map((task) => ({ title: task.title, error: clip(task.error || '未知错误', 300) }))
  return {
    id: run.id,
    mode: state.mode,
    status: state.status,
    peakActive: state.peakActive,
    totalTokens: state.tokens.total.total,
    failedTasks,
    validatorEnabled: Boolean(state.validatorUsed || run.validatorActive()),
    validatorUsed: Boolean(state.validatorUsed),
    validatorBroken: Boolean(state.validatorBroken),
    taskCount: state.tasks.length,
    completedCount: state.tasks.filter((task) => task.status === 'completed').length,
    budgetHalted: Boolean(state.budgetHalted),
    degradedEvaluation: Boolean(state.degradedEvaluation),
    stressTest: Boolean(state.stressTest),
    startedAt: state.startedAt,
    finishedAt: state.finishedAt,
    summaryPreview: clip((state.summary || '').replace(/\s+/g, ' ').trim(), 240),
  }
}

function defaultStateView(sessionId, manager, record) {
  return {
    version: 1,
    sessionId,
    serverTime: Date.now(),
    autoSuggest: manager.autoSuggest,
    debug: manager.debug,
    defaultTier: manager.config.defaultTier,
    defaultSummaryMode: manager.config.defaultSummaryMode,
    nativeSubagentLimit: record.nativeLimit ?? manager.nativeLimitFor(sessionId) ?? null,
    limits: {
      maxTaskChars: manager.config.maxTaskChars,
      maxSubtasks: manager.config.maxSubtasks,
      historyLimit: manager.config.historyLimit,
      defaultXqcValidator: manager.config.defaultXqcValidator,
    },
    tiers: TIER_ORDER.map((id) => ({
      id,
      cap: TIERS[id].cap,
      streamEnabled: TIERS[id].streamEnabled,
      validatorAllowed: TIERS[id].validatorAllowed,
      initialTarget: TIERS[id].initialTarget,
      initialCeiling: TIERS[id].initialCeiling,
      planTarget: TIERS[id].planTarget,
      metricsIntervalMs: TIERS[id].metricsIntervalMs,
    })),
  }
}

/** Public, bounded view of a pending confirmation (never the full task text). */
export function pendingView(pending) {
  if (!pending) return null
  return {
    id: pending.id,
    createdAt: pending.createdAt,
    taskPreview: clip(pending.taskText.replace(/\s+/g, ' ').trim(), 600),
    taskChars: pending.taskText.length,
    marker: SWARM_MARKER,
    estimates: pending.estimates,
    ...(pending.source ? { source: pending.source } : {}),
  }
}

/** Session-level state frame used by SSE and action responses. */
export function sessionSnapshot(manager, sessionId) {
  const record = manager.sessions.get(sessionId)
  const base = defaultStateView(sessionId, manager, record || {})
  const pending = pendingView(record?.pending)
  return {
    ...base,
    pending,
    active: Boolean(record?.swarm && !FINISHED_STATUSES.has(record.swarm.state.status)),
    hasState: Boolean(record?.swarm),
    state: record?.swarm ? runSnapshot(record.swarm, manager) : null,
    history: record?.history ? record.history.slice() : [],
  }
}
