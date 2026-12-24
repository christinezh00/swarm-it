/**
 * One Swarm IT run.
 *
 * Responsibilities:
 *   - evaluation → candidates → local weighted selection → runnable tasks;
 *   - the dynamic worker scheduler (hard tier ceiling, native capacity check);
 *   - retry/sleep timers, circuit breaker, budget gate, global timeout;
 *   - worker success/failure isolation and the optional XQC pre-review layer;
 *   - streaming dispatch, token accounting, history, debug records, summary.
 *
 * All scheduling decisions mutate state synchronously. Async completions only
 * touch state after identity checks (`task.runToken`, `workerEpoch`,
 * `task.validationId`, run status), so stale work can never double-release a
 * slot or resurrect a stopped run.
 */

import { randomUUID } from 'node:crypto'

import {
  ALERTS,
  FINISHED_STATUSES,
  STRESS_TEST_CONCURRENCY,
  STRESS_TEST_TASK_COUNT,
  TIERS,
  TOKEN_CATEGORIES,
} from './constants.js'
import { initialTargetFor, nextConcurrencyTarget } from './allocation.js'
import { buildFallbackPlan, buildStressTestEvaluation, evaluateTask } from './evaluate.js'
import { estimateTextTokens } from './estimator.js'
import { buildWorkerPrompt } from './prompts.js'
import {
  analyzeTaskGraph,
  candidateToTasks,
  recomputeCandidateCost,
  scoreCandidates,
} from './scoring.js'
import { summarizeRun, localSummary } from './summarizer.js'
import { ThrottledStreamSink } from './stream.js'
import { classifyFailure, planRetry } from './retry.js'
import {
  CircuitBreaker,
  ConcurrencyLimiter,
  StabilityGuard,
} from './stability.js'
import { validateWorkerResult } from './validator.js'
import {
  addUsage,
  clip,
  combineSignals,
  emptyTokenReport,
  emptyUsage,
  errorInfo,
  errorMessage,
  isAbortError,
  raceTimeout,
  textFromBlocks,
} from './util.js'

const TERMINAL_TASK = new Set(['completed', 'failed'])
const RUNNABLE_TASK = new Set(['queued', 'running', 'validating', 'sleeping'])

function initialMetrics() {
  return {
    sampledAt: 0,
    heapUsed: 0,
    heapLimit: 0,
    heapRatio: 0,
    eventLoopP99Ms: 0,
    memoryLevel: 'healthy',
    eventLoopLevel: 'healthy',
    errorLevel: 'healthy',
    level: 'healthy',
    streamingPaused: false,
    errorStats: null,
  }
}

function makeTaskRecord(subtask, index) {
  return {
    id: subtask.id,
    title: subtask.title,
    description: subtask.description,
    estimatedTokens: subtask.estimatedTokens ?? 500,
    dependsOn: [...(subtask.dependsOn || [])],
    order: index,
    status: 'queued',
    phase: 'queued',
    attempts: 0,
    retryCounts: { rate: 0, invalid: 0 },
    attemptsExhausted: false,
    result: '',
    resultTruncated: false,
    validation: null,
    error: null,
    errorKind: null,
    canceled: false,
    cancelRequested: false,
    startedAt: null,
    finishedAt: null,
    streamTruncated: false,
    tokens: emptyUsage(),
    // Preemption/cancellation identity.
    runToken: 0,
    slotHeld: false,
    isProbe: false,
    childId: null,
    dispatchOrder: 0,
    // Sleep / retry state.
    retryTimer: null,
    retryAt: null,
    sleepingReason: '',
    sleepingKind: null,
    retryPaused: false,
    // Live object references (never serialized; cleared on settle).
    workerController: null,
    activation: null,
    sink: null,
    validationController: null,
    validationId: 0,
  }
}

export class SwarmRun {
  constructor(manager, options) {
    this.manager = manager
    this.ctx = manager.ctx
    this.config = manager.config
    this.id = options.id
    this.sessionId = options.sessionId
    this.rootAgent = options.rootAgent
    this.maxDepth = options.maxDepth
    this.createdAt = Date.now()
    this.terminated = false
    this.runtimeStarted = false
    this.evalCompleted = false
    this.summaryInProgress = false
    this.tickScheduled = false
    this.tickTimer = null
    this.metricsTimer = null
    this.globalTimer = null
    this.breakerTimer = null
    this.followupTimer = null
    this.tokenSeq = 0
    this.dispatchSeq = 0
    this.manualTaskSeq = 0
    this.workerEpoch = 0
    this.registeredWorkers = new Set()
    this.stressTest = Boolean(options.stressTest)
    this.lastMetricsNotifyAt = 0
    this.guard = null
    this.breaker = new CircuitBreaker(this.config.circuitBreaker)
    this.validatorLimiter = new ConcurrencyLimiter(this.config.maxValidatorConcurrency)
    this.abort = new AbortController()

    const tier = TIERS[options.mode]
    const nativeLimit = Math.max(1, Math.min(options.nativeLimit || tier.cap, options.nativeLimit || tier.cap))
    const budget = Number.isFinite(options.budgetLimit) && options.budgetLimit > 0
      ? Math.round(options.budgetLimit)
      : null
    this.state = {
      id: this.id,
      sessionId: this.sessionId,
      taskText: options.taskText,
      mode: options.mode,
      cap: tier.cap,
      nativeLimit,
      effectiveCap: Math.min(tier.cap, nativeLimit),
      status: 'evaluating',
      summaryMode: options.summaryMode === 'compensating' ? 'compensating' : 'strict',
      validatorDesired: Boolean(options.validatorDesired),
      validatorBroken: false,
      validatorUsed: false,
      validatorAllowed: tier.validatorAllowed,
      budgetLimit: budget,
      budgetHalted: false,
      budgetHaltAt: null,
      createdAt: this.createdAt,
      startedAt: null,
      finishedAt: null,
      evalStartedAt: Date.now(),
      evalFinishedAt: null,
      degradedEvaluation: false,
      stressTest: this.stressTest,
      evalError: null,
      candidates: [],
      selectedCandidateId: null,
      selectedPlanId: null,
      selectedReason: '',
      planEstimate: 0,
      planCostTokens: 0,
      recommendedConcurrency: 0,
      initialConcurrency: 0,
      planEdited: false,
      targetConcurrency: 0,
      activeWorkers: 0,
      peakActive: 0,
      tasks: [],
      tokens: emptyTokenReport(),
      metrics: initialMetrics(),
      streamingPaused: false,
      circuitBreaker: this.breaker.snapshot(),
      alerts: [],
      debugLogs: [],
      summary: null,
      summaryAt: null,
      summaryError: null,
      summaryFallback: false,
      validatorLimiter: this.validatorLimiter.snapshot(),
      degradedStatic: false,
      freezeNew: false,
      freezeReason: '',
    }
  }

  // -------------------------------------------------------------------------
  // Basic identity, timers, debug, and alerts
  // -------------------------------------------------------------------------

  isCurrent() {
    return this.manager.sessions.get(this.sessionId)?.swarm === this
  }

  isTerminal() {
    return FINISHED_STATUSES.has(this.state.status)
  }

  isLive() {
    return !this.terminated && !this.isTerminal() && this.isCurrent()
  }

  validatorActive() {
    return this.state.mode === 'xqc' && this.state.validatorDesired && !this.state.validatorBroken
  }

  streamingPaused() {
    return Boolean(this.state.streamingPaused)
  }

  notify() {
    if (!this.isCurrent()) return
    this.manager.notify(this.sessionId)
  }

  debug(message, data) {
    this.manager.debugLog(this, 'debug', message, data)
  }

  warn(message, data) {
    this.manager.debugLog(this, 'warning', message, data)
  }

  addAlert(code, level, message, extra = {}) {
    const existing = this.state.alerts.find((alert) => alert.code === code)
    const next = { code, level, message, at: Date.now(), ...extra }
    if (existing) Object.assign(existing, next)
    else this.state.alerts.push(next)
    if (this.state.alerts.length > 24) this.state.alerts.splice(0, this.state.alerts.length - 24)
    this.notify()
  }

  clearAlert(code) {
    const index = this.state.alerts.findIndex((alert) => alert.code === code)
    if (index >= 0) {
      this.state.alerts.splice(index, 1)
      this.notify()
    }
  }

  startRuntime() {
    if (this.runtimeStarted) return
    this.runtimeStarted = true
    this.guard = new StabilityGuard(this.config, this.state.mode)
    this.state.metrics = { ...this.state.metrics, ...initialMetrics() }
    this.scheduleMetrics()
    this.startGlobalTimer()
  }

  stopRuntime() {
    this.runtimeStarted = false
    if (this.metricsTimer) clearTimeout(this.metricsTimer)
    this.metricsTimer = null
    if (this.globalTimer) clearTimeout(this.globalTimer)
    this.globalTimer = null
    if (this.breakerTimer) clearTimeout(this.breakerTimer)
    this.breakerTimer = null
    if (this.followupTimer) clearTimeout(this.followupTimer)
    this.followupTimer = null
    if (this.tickTimer) clearTimeout(this.tickTimer)
    this.tickTimer = null
    this.tickScheduled = false
    for (const task of this.state.tasks) this.clearRetryTimer(task)
    if (this.guard) {
      this.guard.dispose()
      this.guard = null
    }
    for (const id of this.registeredWorkers) this.manager.unregisterWorker(id)
    this.registeredWorkers.clear()
  }

  startGlobalTimer() {
    if (this.globalTimer) clearTimeout(this.globalTimer)
    this.globalTimer = setTimeout(() => {
      this.globalTimer = null
      this.safeCall(() => this.handleGlobalTimeout(), '全局超时处理')
    }, this.config.globalTimeoutMs)
    this.globalTimer.unref?.()
  }

  scheduleMetrics() {
    if (this.metricsTimer) clearTimeout(this.metricsTimer)
    this.metricsTimer = null
    if (!this.runtimeStarted || this.isTerminal() || this.terminated) return
    const interval = TIERS[this.state.mode]?.metricsIntervalMs ?? 1000
    this.metricsTimer = setTimeout(() => {
      this.metricsTimer = null
      this.safeCall(() => this.sampleMetrics(), '指标采样')
      this.scheduleMetrics()
    }, interval)
    this.metricsTimer.unref?.()
  }

  safeCall(fn, label) {
    try {
      return fn()
    } catch (error) {
      this.manager.log('error', `Swarm IT ${label}异常：${errorMessage(error)}`, errorInfo(error))
      this.addAlert(ALERTS.staticDegraded, 'error', `内部逻辑异常（${label}），已回退为静态保守并发：${clip(errorMessage(error), 240)}`)
      this.warn(`内部逻辑异常：${label}`, errorInfo(error))
      if (!this.isTerminal() && !this.terminated) {
        try {
          this.state.degradedStatic = true
          this.state.targetConcurrency = Math.max(1, Math.min(this.state.effectiveCap, this.config.staticFallbackConcurrency))
          this.state.freezeNew = false
          this.kick()
        } catch {
          // A second failure is contained by the caller's own guard.
        }
      }
      return undefined
    }
  }

  // -------------------------------------------------------------------------
  // Token accounting, budget gate, evaluation start
  // -------------------------------------------------------------------------

  addTokens(category, usage) {
    if (!TOKEN_CATEGORIES.includes(category) || !usage) return
    addUsage(this.state.tokens[category], usage)
    addUsage(this.state.tokens.total, usage)
    this.checkBudget()
    this.notify()
  }

  addWorkerUsage(task, usage) {
    if (!task || !usage) return
    addUsage(task.tokens, usage)
    addUsage(this.state.tokens.worker, usage)
    addUsage(this.state.tokens.total, usage)
    this.checkBudget()
    this.notify()
  }

  checkBudget() {
    if (this.state.budgetLimit === null || this.state.budgetHalted) return
    if (this.isTerminal() || this.state.status === 'summarizing') return
    if (this.state.tokens.total.total < this.state.budgetLimit) return
    this.haltForBudget('已消耗 token 触达单次 Swarm 预算上限')
  }

  haltForBudget(reason) {
    if (this.state.budgetHalted || this.isTerminal()) return
    this.state.budgetHalted = true
    this.state.budgetHaltAt = Date.now()
    this.addAlert(
      ALERTS.budgetHalted,
      'warning',
      `预算闸触发（${reason}）。已停止派发新任务并取消等待项，在途 worker 与已开始的预审完成后汇总现有结果。`,
    )
    this.warn('预算闸触发', { reason, limit: this.state.budgetLimit, total: this.state.tokens.total.total })
    if (!this.state.tasks.length) {
      // Evaluation tokens crossed the limit before any task existed. The
      // evaluation result is applied first, then enforceBudgetOnTasks runs.
      this.notify()
      return
    }
    for (const task of this.state.tasks) {
      if (task.status === 'queued' || task.status === 'sleeping') {
        this.markTaskFailed(task, { canceled: true, kind: 'budget', error: '预算闸触发，未执行该子任务' })
      }
    }
    this.propagateDependencyFailures()
    this.notify()
    this.settleIfDone()
  }

  enforceBudgetOnTasks() {
    if (!this.state.budgetHalted) return
    for (const task of this.state.tasks) {
      if (task.status === 'queued' || task.status === 'sleeping') {
        this.markTaskFailed(task, { canceled: true, kind: 'budget', error: '预算闸触发，未执行该子任务' })
      }
    }
    this.propagateDependencyFailures()
  }

  begin() {
    this.state.startedAt = Date.now()
    this.startRuntime()
    // Do not await: the HTTP action returns immediately and the panel follows
    // the evaluation phase over SSE.
    void this.runEvaluation().catch((error) => {
      this.manager.log('error', `评估阶段未捕获异常：${errorMessage(error)}`, errorInfo(error))
      if (!this.terminated && !this.isTerminal()) {
        this.forceStop('评估阶段未捕获异常，Swarm 已终止', { status: 'failed', archive: true, summary: false })
      }
    })
    return this
  }

  /**
   * Start the live 64-concurrency stress test without calling the evaluation
   * model. The plan is synthetic and deterministic: 72 independent micro-tasks,
   * initial target 64. Workers are still real native subagents through the
   * normal scheduler/retry/budget machinery.
   */
  beginStressTest() {
    this.state.startedAt = Date.now()
    this.startRuntime()
    const result = buildStressTestEvaluation({
      mode: this.state.mode,
      cap: this.state.effectiveCap,
      maxSubtasks: this.config.maxSubtasks,
      maxSubtaskChars: this.config.maxSubtaskChars,
    })
    this.debug('载入真实并发压力测试计划', {
      tasks: STRESS_TEST_TASK_COUNT,
      initialConcurrency: STRESS_TEST_CONCURRENCY,
      effectiveCap: this.state.effectiveCap,
    })
    this.applyEvaluation(result)
    this.addAlert(
      'stress-test',
      'warning',
      `真实 ${STRESS_TEST_CONCURRENCY} 并发压力测试：已跳过拆分评估，直接载入 ${STRESS_TEST_TASK_COUNT} 个独立微任务并启动真实原生子代理。XQC 中间校验默认关闭；本次运行会产生真实模型 token 消耗。`,
    )
    this.notify()
    return this
  }

  async runEvaluation() {
    let result
    try {
      result = await evaluateTask({
        ctx: this.ctx,
        run: this,
        config: this.config,
        signal: this.abort.signal,
      })
    } catch (error) {
      if (this.terminated || this.isTerminal() || this.abort.signal.aborted) {
        this.debug('评估中止（运行已停止）', { error: errorMessage(error) })
        return
      }
      // Last-resort safety: evaluateTask normally returns a fallback itself.
      const fallback = buildFallbackPlan({
        task: this.state.taskText,
        cap: this.state.cap,
        maxSubtaskChars: this.config.maxSubtaskChars,
      })
      result = { ...fallback, degraded: true, error: errorMessage(error), rawText: '' }
    }
    if (this.terminated || !this.isCurrent() || this.state.status !== 'evaluating') return
    try {
      this.applyEvaluation(result)
    } catch (error) {
      this.manager.log('error', `应用评估结果失败：${errorMessage(error)}`, errorInfo(error))
      try {
        const fallback = buildFallbackPlan({
          task: this.state.taskText,
          cap: this.state.cap,
          maxSubtaskChars: this.config.maxSubtaskChars,
        })
        this.applyEvaluation({ ...fallback, degraded: true, error: errorMessage(error), rawText: '' })
      } catch (fallbackError) {
        this.manager.reportFatal(this, fallbackError, '应用评估降级方案失败')
        this.manager.log('fatal', `Swarm IT 无法开始执行：${errorMessage(fallbackError)}`, errorInfo(fallbackError))
        this.cancelAllForFatal('评估阶段致命错误')
      }
    }
  }

  applyEvaluation(result) {
    if (this.terminated || !this.isCurrent()) return
    const state = this.state
    state.evalFinishedAt = Date.now()
    if (result.rawText && this.manager.debug) {
      this.debug('评估返回内容', { raw: clip(result.rawText, 12000), degraded: Boolean(result.degraded) })
    }
    if (result.degraded) {
      state.degradedEvaluation = true
      state.evalError = clip(result.error || '评估结果无效', 500)
      this.addAlert(ALERTS.evalDegraded, 'warning', `拆分评估降级：${state.evalError}。使用单个原始任务继续运行，初始并发按实际任务数计算。`)
      this.warn('拆分评估降级', { error: state.evalError })
    } else {
      state.degradedEvaluation = false
      state.evalError = null
    }

    state.candidates = result.candidates
    state.selectedCandidateId = result.selectedCandidateId
    state.selectedPlanId = result.selectedCandidateId
    state.selectedReason = result.selectedReason
    const selected = result.selected || result.candidates.find((candidate) => candidate.id === result.selectedCandidateId)
    if (!selected) throw new Error('没有选中的候选方案')
    selected.selected = true
    state.planEstimate = selected.estimatedTotalTokens
    state.planCostTokens = selected.planCostTokens
    const structure = selected.structure || analyzeTaskGraph(selected.subtasks)
    const requestedInitial = Math.round(Number(selected.recommendedConcurrency) || 0)
    const initial = state.stressTest
      ? Math.max(1, Math.min(state.effectiveCap, STRESS_TEST_CONCURRENCY))
      : initialTargetFor({
        tierId: state.mode,
        cap: state.effectiveCap,
        width: structure.width,
        taskCount: selected.subtasks.length,
        recommended: requestedInitial,
      })
    // The effective suggestion is the locally computed floor/width, so a low
    // LLM guess cannot hold a wide plan at 2–4 workers.
    state.recommendedConcurrency = initial
    state.initialConcurrency = initial
    state.targetConcurrency = state.initialConcurrency
    state.tasks = candidateToTasks(selected).map((subtask, index) => makeTaskRecord(subtask, index))
    state.planEdited = false
    state.status = 'running'
    state.planGeneration = (state.planGeneration || 0) + 1
    this.debug('拆分方案已选定', {
      selected: selected.id,
      degraded: state.degradedEvaluation,
      initialConcurrency: state.initialConcurrency,
      targetConcurrency: state.targetConcurrency,
      candidates: state.candidates.map((candidate) => ({
        id: candidate.id, scores: candidate.scores, tasks: candidate.subtasks.length,
      })),
      selectedReason: state.selectedReason,
    })
    this.enforceBudgetOnTasks()
    this.notify()
    if (!this.state.tasks.every((task) => TERMINAL_TASK.has(task.status))) this.kick()
    this.settleIfDone()
  }

  // -------------------------------------------------------------------------
  // Scheduler: evaluation refresh, queue selection, dispatch, metrics scaling
  // -------------------------------------------------------------------------

  nativeCapacity() {
    try {
      const capacity = this.ctx.subagents.capacityOf(this.rootAgent)
      if (!capacity || !Number.isFinite(capacity.limit) || !Number.isFinite(capacity.running)) return null
      return { running: Math.max(0, capacity.running), limit: Math.max(1, capacity.limit) }
    } catch {
      return null
    }
  }

  refreshCapacity() {
    const capacity = this.nativeCapacity()
    if (!capacity) return null
    this.state.nativeLimit = capacity.limit
    this.state.effectiveCap = Math.max(1, Math.min(this.state.cap, capacity.limit))
    if (this.state.targetConcurrency > this.state.effectiveCap) {
      this.state.targetConcurrency = this.state.effectiveCap
    }
    if (this.state.activeWorkers > this.state.effectiveCap) {
      // The native subagent limit is volatile. If it drops below the number of
      // workers already active, requeue the excess (newest first) so the
      // effective cap is restored without touching the tier hard cap.
      this.preemptExcess(this.state.effectiveCap)
    }
    return capacity
  }

  /**
   * Raise the target to the current task floor after a user mutation (new
   * task, rerun, wake, tier/plan switch, budget release). This never lowers a
   * target that has already ramped; the metrics controller owns shrinkage.
   */
  ensureTargetFloor() {
    if (this.terminated || !this.isCurrent()) return
    if (this.state.status !== 'running') return
    if (this.state.freezeNew || this.state.budgetHalted || this.breaker.state === 'open') return
    const remaining = this.state.tasks.filter((task) => !TERMINAL_TASK.has(task.status))
    if (remaining.length === 0) return
    let width = 1
    try {
      width = analyzeTaskGraph(remaining.map((task) => ({ id: task.id, dependsOn: task.dependsOn }))).width
    } catch {
      width = 1
    }
    const selected = this.selectedCandidate()
    const floor = initialTargetFor({
      tierId: this.state.mode,
      cap: this.state.effectiveCap,
      width,
      taskCount: remaining.length,
      recommended: selected?.recommendedConcurrency,
    })
    if (floor > this.state.targetConcurrency) {
      this.debug('目标并发提升到任务下限', {
        targetBefore: this.state.targetConcurrency,
        targetAfter: floor,
        remaining: remaining.length,
        width,
      })
      this.state.targetConcurrency = floor
    }
  }

  kick() {
    if (this.tickScheduled || this.terminated || !this.isCurrent()) return
    if (this.state.status !== 'running') return
    this.tickScheduled = true
    this.tickTimer = setTimeout(() => {
      this.tickTimer = null
      this.tickScheduled = false
      this.safeCall(() => this.tick(), '调度循环')
    }, 0)
    this.tickTimer.unref?.()
  }

  scheduleFollowUp(ms = 750) {
    if (this.followupTimer || this.terminated || this.state.status !== 'running') return
    this.followupTimer = setTimeout(() => {
      this.followupTimer = null
      this.safeCall(() => this.tick(), '容量重试')
    }, ms)
    this.followupTimer.unref?.()
  }

  isCurrentWorker(task, token, epoch) {
    return !this.terminated
      && this.isCurrent()
      && this.state.status === 'running'
      && this.workerEpoch === epoch
      && task.runToken === token
      && task.status === 'running'
      && this.state.tasks.includes(task)
  }

  pickReadyTask() {
    const byId = new Map(this.state.tasks.map((task) => [task.id, task]))
    for (const task of this.state.tasks) {
      if (task.status !== 'queued') continue
      let ready = true
      for (const dependencyId of task.dependsOn) {
        const dependency = byId.get(dependencyId)
        if (!dependency || dependency.status !== 'completed') {
          ready = false
          break
        }
      }
      if (ready) return task
    }
    return null
  }

  hasReadyQueued() {
    return Boolean(this.pickReadyTask())
  }

  clearRetryTimer(task) {
    if (task?.retryTimer) {
      clearTimeout(task.retryTimer)
      task.retryTimer = null
    }
  }

  clearTaskSleep(task) {
    this.clearRetryTimer(task)
    task.retryAt = null
    task.sleepingReason = ''
    task.sleepingKind = null
    task.retryPaused = false
  }

  propagateDependencyFailures() {
    let changed = true
    let any = false
    while (changed) {
      changed = false
      const byId = new Map(this.state.tasks.map((task) => [task.id, task]))
      for (const task of this.state.tasks) {
        if (task.status !== 'queued') continue
        for (const dependencyId of task.dependsOn) {
          const dependency = byId.get(dependencyId)
          if (!dependency || dependency.status === 'failed') {
            const canceled = Boolean(dependency?.canceled)
            const reason = dependency
              ? canceled
                ? `依赖任务“${dependency.title}”已取消或未执行`
                : `依赖任务“${dependency.title}”失败`
              : `依赖任务 ${dependencyId} 不存在`
            this.markTaskFailed(task, { canceled, kind: 'dependency', error: reason })
            changed = true
            any = true
            break
          }
        }
      }
    }
    return any
  }

  /** Fail a queued/sleeping task without touching worker slots or breakers. */
  markTaskFailed(task, { canceled = false, kind = 'unknown', error = '未知错误' } = {}) {
    if (TERMINAL_TASK.has(task.status)) return
    if (task.status === 'running' || task.status === 'validating') return
    this.clearTaskSleep(task)
    task.status = 'failed'
    task.phase = 'failed'
    task.canceled = canceled
    task.cancelRequested = false
    task.error = error
    task.errorKind = kind
    task.finishedAt = Date.now()
    task.attemptsExhausted = false
    task.isProbe = false
    task.runToken = -1
  }

  releaseSlot(task) {
    if (!task.slotHeld) return
    task.slotHeld = false
    this.state.activeWorkers = Math.max(0, this.state.activeWorkers - 1)
  }

  /**
   * The single scheduler tick. It reserves slots synchronously before
   * launching any async worker, so a microtask cannot observe and reuse an
   * unreserved slot.
   */
  tick() {
    if (this.terminated || !this.isCurrent() || this.state.status !== 'running') return
    if (this.propagateDependencyFailures()) this.notify()
    if (this.state.budgetHalted) {
      this.settleIfDone()
      return
    }
    const capacity = this.refreshCapacity()
    if (!capacity) {
      this.debug('原生子代理容量不可用，暂缓派发', {})
      this.scheduleFollowUp(500)
      return
    }

    if (this.breaker.state === 'open') {
      this.settleIfDone()
      return
    }
    const halfOpen = this.breaker.state === 'half-open'
    let limit = 0
    if (halfOpen) {
      if (this.state.activeWorkers > 0) {
        // Pre-breaker workers are still winding down. Once they settle, their
        // completion handlers kick again; this periodic retry also covers any
        // missed settle path while still ensuring only one probe is admitted.
        this.scheduleFollowUp(400)
        this.settleIfDone()
        return
      }
      // Keep a safety floor: a memory/event-loop emergency still blocks even a
      // circuit probe. An error-window freeze is allowed to probe.
      if (this.state.metrics.memoryLevel === 'alert' || this.state.metrics.memoryLevel === 'emergency'
        || this.state.metrics.eventLoopLevel === 'alert' || this.state.metrics.eventLoopLevel === 'emergency') {
        this.settleIfDone()
        return
      }
      limit = 1
    } else {
      if (this.state.freezeNew) {
        this.settleIfDone()
        return
      }
      let target = this.state.targetConcurrency
      const hasQueued = this.state.tasks.some((task) => task.status === 'queued')
      if (hasQueued && target < 1) {
        target = 1
        this.state.targetConcurrency = 1
      }
      if (target < 1) {
        this.settleIfDone()
        return
      }
      // `capacity.running` is read asynchronously before our own still-starting
      // workers reserve their native slots. Subtract those pending starts so
      // they are not counted twice when siblings (Team/native subagents) hold
      // part of the pool; otherwise we briefly over-dispatch and rely on
      // ACTIVATION_LIMIT_REACHED requeueing.
      const pendingOwn = this.state.tasks.filter((task) => task.status === 'running' && !task.activation).length
      const availableNative = Math.max(0, capacity.limit - capacity.running - pendingOwn)
      limit = Math.min(this.state.effectiveCap, target, this.state.activeWorkers + availableNative)
    }

    let dispatched = 0
    while (this.state.activeWorkers < limit) {
      const task = this.pickReadyTask()
      if (!task) break
      this.reserveAndLaunch(task, { probe: halfOpen })
      dispatched += 1
      if (halfOpen) break
    }
    if (dispatched > 0) this.notify()

    // Native capacity can be occupied by sibling Agents or by children still
    // cleaning up. Recheck shortly instead of stalling the queue forever.
    if (this.state.status === 'running' && !this.state.budgetHalted
      && this.breaker.state !== 'open' && !this.state.freezeNew
      && this.hasReadyQueued() && this.state.activeWorkers < Math.min(this.state.targetConcurrency, this.state.effectiveCap)) {
      this.scheduleFollowUp(600)
    }
    this.settleIfDone()
  }

  reserveAndLaunch(task, { probe = false } = {}) {
    const token = ++this.tokenSeq
    task.runToken = token
    task.status = 'running'
    task.phase = 'starting'
    task.attempts += 1
    task.slotHeld = true
    task.cancelRequested = false
    task.canceled = false
    task.error = null
    task.errorKind = null
    task.attemptsExhausted = false
    task.isProbe = probe
    task.dispatchOrder = ++this.dispatchSeq
    task.startedAt = task.startedAt || Date.now()
    task.finishedAt = null
    task.streamTruncated = false
    task.childId = null
    this.clearTaskSleep(task)
    this.state.activeWorkers += 1
    this.state.peakActive = Math.max(this.state.peakActive, this.state.activeWorkers)
    task.sink = new ThrottledStreamSink({ manager: this.manager, run: this, task, token })
    const epoch = this.workerEpoch
    this.debug(probe ? '熔断探测：派发 worker' : '派发 worker', {
      taskId: task.id,
      title: task.title,
      active: this.state.activeWorkers,
      target: this.state.targetConcurrency,
      effectiveCap: this.state.effectiveCap,
      breaker: this.breaker.state,
    })
    void this.launchWorker(task, token, epoch).catch((error) => {
      // launchWorker owns its expected failures; this is a last containment net.
      this.manager.log('error', `worker 启动包装器异常：${errorMessage(error)}`, errorInfo(error))
      if (this.isCurrentWorker(task, token, epoch)) {
        this.handleWorkerFailure(task, token, epoch, {
          error,
          timedOut: false,
          startFailure: true,
        })
      }
    })
  }

  /**
   * Metrics sample entry point. Sampling happens at the tier cadence; the
   * policy below only changes concurrency through guarded, sampled decisions.
   */
  sampleMetrics() {
    if (!this.guard) return
    const previous = this.state.metrics
    const sample = this.guard.sample(Date.now())
    this.state.metrics = {
      ...this.state.metrics,
      sampledAt: sample.sampledAt,
      heapUsed: sample.heapUsed,
      heapLimit: sample.heapLimit,
      heapRatio: sample.heapRatio,
      eventLoopP99Ms: sample.eventLoopP99Ms,
      memoryLevel: sample.memoryLevel,
      eventLoopLevel: sample.eventLoopLevel,
      errorLevel: sample.errorLevel,
      level: sample.level,
      streamingPaused: sample.streamingPaused,
      errorStats: sample.errorStats,
    }
    this.state.streamingPaused = sample.streamingPaused
    this.state.circuitBreaker = this.breaker.snapshot()
    if (this.state.status === 'running') {
      this.applyScaling(sample)
    }
    this.validatorLimiterSnapshot()
    if (this.manager.debug) {
      this.debug('内存/事件循环/错误窗口采样', {
        heapRatio: Number(sample.heapRatio.toFixed(4)),
        heapUsedMb: Math.round(sample.heapUsed / 1048576),
        eventLoopP99Ms: Number(sample.eventLoopP99Ms.toFixed(1)),
        memoryLevel: sample.memoryLevel,
        eventLoopLevel: sample.eventLoopLevel,
        errorLevel: sample.errorLevel,
        level: sample.level,
        activeWorkers: this.state.activeWorkers,
        targetConcurrency: this.state.targetConcurrency,
        errorStats: sample.errorStats,
      })
    }
    const changed = previous.memoryLevel !== sample.memoryLevel
      || previous.eventLoopLevel !== sample.eventLoopLevel
      || previous.errorLevel !== sample.errorLevel
      || previous.level !== sample.level
    const now = Date.now()
    if (changed || now - this.lastMetricsNotifyAt >= 1000) {
      this.lastMetricsNotifyAt = now
      this.notify()
    }
  }

  validatorLimiterSnapshot() {
    this.state.validatorLimiter = this.validatorLimiter.snapshot()
  }

  applyScaling(sample) {
    const capacity = this.refreshCapacity()
    if (!capacity) {
      this.scheduleFollowUp(500)
      return
    }
    const state = this.state
    const previousTarget = state.targetConcurrency
    const previousFrozen = state.freezeNew
    const previousEffective = state.effectiveCap
    const active = state.activeWorkers
    const queued = state.tasks.filter((task) => task.status === 'queued').length
    const cap = state.effectiveCap
    let target = state.targetConcurrency
    let reason = ''

    if (state.degradedStatic) {
      if (sample.level === 'alert' || sample.level === 'emergency') {
        if (!state.freezeNew) {
          state.freezeNew = true
          state.freezeReason = '静态降级模式下触发安全冻结'
        }
        target = Math.max(0, Math.min(target, active))
        reason = '静态降级 + 安全冻结'
      } else {
        state.freezeNew = false
        state.freezeReason = ''
        target = Math.max(1, Math.min(cap, this.config.staticFallbackConcurrency))
        reason = '静态保守并发降级'
      }
    } else if (sample.level === 'emergency') {
      state.freezeNew = true
      state.freezeReason = '内存/事件循环紧急阈值或持续高错误率'
      target = Math.max(0, Math.min(target, active) - 2)
      reason = '紧急：停止派发并收缩 2 个目标 slot'
    } else if (sample.level === 'alert') {
      state.freezeNew = true
      state.freezeReason = '指标告警或持续 API 错误'
      target = Math.max(0, Math.min(target, active) - 1)
      reason = '告警：停止派发并收缩 1 个目标 slot'
    } else if (sample.level === 'caution'
      && (sample.memoryLevel !== 'healthy' || sample.eventLoopLevel !== 'healthy')) {
      if (state.freezeNew) {
        target = Math.min(target, cap)
        reason = '观察中：保持冻结，等待连续健康采样'
      } else {
        target = Math.max(1, Math.min(cap, active || 1))
        reason = '轻度压力：停止新增并维持当前并发'
      }
    } else {
      const need = this.guard?.recoverySamplesNeeded() ?? 2
      const backlog = active + queued
      const errorOnlyCaution = sample.level === 'caution'
        && sample.memoryLevel === 'healthy' && sample.eventLoopLevel === 'healthy'
      const prefix = errorOnlyCaution ? '仅有零星错误，不收缩目标；' : ''
      if (state.freezeNew) {
        if ((this.guard?.healthyStreak ?? 0) >= need) {
          state.freezeNew = false
          state.freezeReason = ''
          target = nextConcurrencyTarget({
            current: Math.max(1, Math.min(target, cap)),
            cap,
            active,
            queued,
            recovering: true,
          })
          reason = `恢复：解除冻结，目标并发按队列回升至 ${target}`
        } else {
          target = Math.min(target, cap)
          reason = '健康采样累积中：暂不放开'
        }
      } else if (backlog > target && target < cap) {
        const next = nextConcurrencyTarget({
          current: Math.max(1, target),
          cap,
          active,
          queued,
        })
        if (next > target) {
          target = next
          reason = `${prefix}待处理任务多于目标并发：目标并发提升至 ${target}（剩余空间约 25%）`
        } else {
          reason = `${prefix}目标并发已达到当前可并行工作量`
        }
      } else if (queued > 0 && target < 1) {
        target = 1
        reason = `${prefix}队列有剩余：维持至少 1 个 worker`
      }
    }

    target = Math.max(0, Math.min(cap, target))
    state.targetConcurrency = target
    this.debug('并发决策', {
      level: sample.level,
      recoveryStreak: this.guard?.healthyStreak ?? 0,
      active,
      queued,
      targetBefore: previousTarget,
      targetAfter: target,
      freezeNew: state.freezeNew,
      freezeReason: state.freezeReason,
      reason,
    })
    if (previousTarget !== target || previousFrozen !== state.freezeNew || previousEffective !== state.effectiveCap) {
      this.notify()
    }
    if (queued > 0 && (this.breaker.state === 'half-open' || (!state.freezeNew && this.breaker.state !== 'open'))) {
      this.kick()
    }
  }

  // -------------------------------------------------------------------------
  // Worker launch and isolated settlement
  // -------------------------------------------------------------------------

  buildDependencyContext(task) {
    const byId = new Map(this.state.tasks.map((entry) => [entry.id, entry]))
    const dependencies = task.dependsOn.map((id) => byId.get(id)).filter(Boolean)
    const candidate = this.state.candidates.find((entry) => entry.id === this.state.selectedCandidateId)
    const notes = [
      dependencies.length > 0 ? `直接依赖：${dependencies.map((entry) => `“${entry.title}”`).join('、')}` : '无直接依赖',
      candidate?.dependencyNotes ? clip(candidate.dependencyNotes, 1200) : '',
    ].filter(Boolean).join('；')
    const pieces = []
    let remaining = 9000
    for (const dependency of dependencies) {
      if (dependency.status !== 'completed' || !dependency.result || remaining <= 0) continue
      const text = clip(dependency.result, Math.min(2400, remaining))
      remaining -= text.length
      pieces.push(`【依赖子任务：${dependency.title}】\n${text}`)
    }
    return {
      dependencyNotes: notes,
      dependencyContext: pieces.length > 0
        ? pieces.join('\n\n')
        : '（没有需要衔接的已完成依赖结果。）',
    }
  }

  takeWorkerRefs(task) {
    const activation = task.activation
    task.activation = null
    task.workerController = null
    const sink = task.sink
    task.sink = null
    // The child Session id is only useful while this attempt can still emit
    // llm/stream chunks. Release it at every settlement/preemption boundary so
    // long runs do not accumulate live-looking worker mappings.
    if (task.childId) {
      this.manager.unregisterWorker(task.childId)
      this.registeredWorkers.delete(task.childId)
      task.childId = null
    }
    return { activation, sink }
  }

  async launchWorker(task, token, epoch) {
    if (!this.isCurrentWorker(task, token, epoch)) return
    const controller = new AbortController()
    task.workerController = controller
    const combined = combineSignals(this.abort.signal, controller.signal)
    const { dependencyNotes, dependencyContext } = this.buildDependencyContext(task)
    const prompt = buildWorkerPrompt({
      overallTask: this.state.taskText,
      task,
      dependencyNotes,
      dependencyContext,
      maxChars: this.config.maxTaskChars,
    })
    const childId = randomUUID()
    task.childId = childId
    this.registeredWorkers.add(childId)
    this.manager.registerWorker(childId, this, task, token)
    this.debug('worker 启动', { taskId: task.id, title: task.title, childId, active: this.state.activeWorkers })

    let started = false
    try {
      const spec = {
        provider: this.config.provider,
        parent: this.rootAgent,
        label: clip(task.title, 90) || 'Swarm IT worker',
        prompt: [{ type: 'text', text: prompt }],
        signal: combined,
        delivery: 'caller',
        childId,
      }
      const liveMaxDepth = this.manager.getMaxDepth()
      // Swarm workers are a flat fan-out layer. Even if the Host allows deeper
      // native delegation, a worker must not spawn grandchildren; the prompt
      // already forbids it, and this absolute cap enforces it.
      if (Number.isFinite(liveMaxDepth)) spec.maxDepth = 1
      const startPromise = Promise.resolve().then(() => this.ctx.subagents.startActivation(spec))
      const startRace = await raceTimeout(
        startPromise,
        Math.min(this.config.startupTimeoutMs, this.config.workerTimeoutMs),
        () => {
          controller.abort(new Error('startup timeout'))
        },
      )
      if (startRace.timedOut) {
        // The activation may arrive after this point; dispose it if it does.
        startPromise.then((lateActivation) => {
          try {
            const disposal = lateActivation?.dispose?.()
            if (disposal && typeof disposal.catch === 'function') disposal.catch(() => {})
          } catch {
            // late cleanup is best effort
          }
        }).catch(() => {})
        if (this.isCurrentWorker(task, token, epoch)) {
          this.handleWorkerFailure(task, token, epoch, {
            error: null,
            diagnostic: 'subagent startup timed out',
            timedOut: true,
            startFailure: true,
          })
        }
        return
      }

      const activation = startRace.value
      if (!activation) throw new Error('子代理服务没有返回 activation')
      started = true
      if (!this.isCurrentWorker(task, token, epoch)) {
        try {
          const disposal = activation.dispose?.()
          if (disposal && typeof disposal.catch === 'function') disposal.catch(() => {})
        } catch {
          // preempted while starting
        }
        return
      }
      task.activation = activation
      if (task.status === 'running' && task.phase === 'starting') {
        task.phase = 'generating'
        this.notify()
      }

      const resultRace = await raceTimeout(
        Promise.resolve(activation.result).then(
          (value) => ({ ok: true, value }),
          (error) => ({ ok: false, error }),
        ),
        this.config.workerTimeoutMs,
        () => {
          controller.abort(new Error('worker timeout'))
          try {
            const disposal = activation.dispose?.()
            if (disposal && typeof disposal.catch === 'function') disposal.catch(() => {})
          } catch {
            // best effort
          }
        },
      )
      if (!this.isCurrentWorker(task, token, epoch)) return
      if (resultRace.timedOut) {
        this.handleWorkerFailure(task, token, epoch, {
          error: null,
          diagnostic: 'worker execution timed out',
          timedOut: true,
        })
        return
      }
      const outcome = resultRace.value
      if (!outcome.ok) {
        this.handleWorkerFailure(task, token, epoch, {
          error: outcome.error,
          canceled: task.cancelRequested,
        })
        return
      }
      const result = outcome.value || {}
      if (task.cancelRequested) {
        this.handleWorkerFailure(task, token, epoch, { error: new Error('cancelled'), canceled: true })
        return
      }
      if (result.stopReason === 'aborted') {
        this.handleWorkerFailure(task, token, epoch, { error: new Error('aborted'), canceled: true })
        return
      }
      if (result.stopReason !== 'completed') {
        this.handleWorkerFailure(task, token, epoch, {
          error: null,
          diagnostic: result.diagnostic,
          stopReason: result.stopReason,
        })
        return
      }
      const text = textFromBlocks(result.output).trim()
      if (!text) {
        this.handleWorkerFailure(task, token, epoch, {
          error: null,
          diagnostic: result.diagnostic,
          stopReason: result.stopReason,
          empty: true,
        })
        return
      }
      this.handleWorkerSuccess(task, token, epoch, { text, rawResult: result })
    } catch (error) {
      if (!this.isCurrentWorker(task, token, epoch)) return
      const code = error && error.code
      if (code === 'ACTIVATION_LIMIT_REACHED') {
        this.handleCapacityRejection(task, token, epoch)
        return
      }
      const fatalCodes = new Set([
        'DEPTH_EXCEEDED', 'INVALID_DEPTH', 'PRESET_UNAVAILABLE', 'UNSUPPORTED_CAPABILITY',
        'DUPLICATE_CHILD', 'INVALID_CWD', 'WORKING_DIRECTORY_UNAVAILABLE',
      ])
      if (fatalCodes.has(code)) {
        this.handleWorkerFailure(task, token, epoch, { error, fatalStart: true, startFailure: true })
        return
      }
      this.handleWorkerFailure(task, token, epoch, {
        error,
        startFailure: !started,
        canceled: task.cancelRequested,
      })
    }
  }

  handleCapacityRejection(task, token, epoch) {
    if (!this.isCurrentWorker(task, token, epoch)) return
    const cancelRequested = Boolean(task.cancelRequested)
    this.releaseSlot(task)
    const { activation, sink } = this.takeWorkerRefs(task)
    if (sink) sink.dispose()
    if (activation) {
      try {
        const disposal = activation.dispose?.()
        if (disposal && typeof disposal.catch === 'function') disposal.catch(() => {})
      } catch {
        // ignore
      }
    }
    task.runToken = -1
    task.isProbe = false
    if (cancelRequested) {
      task.status = 'failed'
      task.phase = 'failed'
      task.canceled = true
      task.cancelRequested = false
      task.error = '已由用户取消'
      task.errorKind = 'cancelled'
      task.finishedAt = Date.now()
      task.attemptsExhausted = false
      this.debug('原生并发容量已满且用户已取消，任务标记为取消', { taskId: task.id })
      this.propagateDependencyFailures()
      this.notify()
      this.settleIfDone()
      this.kick()
      return
    }
    task.status = 'queued'
    task.phase = 'queued'
    task.attempts = Math.max(0, task.attempts - 1)
    task.startedAt = task.startedAt || null
    task.finishedAt = null
    task.error = null
    task.errorKind = null
    task.canceled = false
    this.debug('原生并发容量已满，任务重新排队', { taskId: task.id, active: this.state.activeWorkers })
    this.notify()
    this.scheduleFollowUp(750)
  }

  /** Receives text/reasoning deltas from the manager's LLM stream tap. */
  onWorkerChunk(task, token, chunk) {
    if (!chunk || this.terminated || !this.isCurrent()) return
    if (chunk.type !== 'text-delta' && chunk.type !== 'reasoning-delta') return
    if (task.runToken !== token || task.status !== 'running') return
    const sink = task.sink
    if (!sink) return
    try {
      sink.append(chunk.type === 'reasoning-delta' ? 'reasoning' : 'text', chunk.text)
    } catch {
      // Stream presentation must never affect worker execution.
    }
  }

  disposeWorkerActivation(activation) {
    if (!activation) return
    try {
      const disposal = activation.dispose?.()
      if (disposal && typeof disposal.catch === 'function') disposal.catch(() => {})
    } catch {
      // Activation teardown is best effort after settlement/preemption.
    }
  }

  handleWorkerSuccess(task, token, epoch, { text }) {
    if (!this.isCurrentWorker(task, token, epoch)) return
    const wasProbe = task.isProbe
    this.releaseSlot(task)
    const { activation, sink } = this.takeWorkerRefs(task)
    if (sink) {
      try {
        sink.complete()
      } catch {
        // streaming is presentation only
      }
    }
    this.disposeWorkerActivation(activation)
    task.isProbe = false
    task.cancelRequested = false
    task.canceled = false
    task.error = null
    task.errorKind = null
    task.attemptsExhausted = false
    task.resultTruncated = text.length > this.config.maxResultChars
    task.result = clip(text, this.config.maxResultChars)
    task.finishedAt = null

    if (this.guard) this.guard.recordOutcome('success')
    this.handleBreakerAfterOutcome(task, true, null, wasProbe)
    this.debug('worker 完成', {
      taskId: task.id,
      title: task.title,
      chars: text.length,
      active: this.state.activeWorkers,
      target: this.state.targetConcurrency,
    })
    // A pre-breaker worker can settle after half-open cooldown has elapsed.
    // Always give the scheduler a chance to admit the single probe or continue
    // the queue; all gates are re-evaluated inside tick().
    this.kick()

    if (this.validatorActive() && !this.state.budgetHalted) this.beginValidation(task)
    else this.finalizeCompletedTask(task)
  }

  handleWorkerFailure(task, token, epoch, input = {}) {
    if (!this.isCurrentWorker(task, token, epoch)) return
    const now = Date.now()
    const wasProbe = task.isProbe
    this.releaseSlot(task)
    const { activation, sink } = this.takeWorkerRefs(task)
    if (sink) {
      try {
        sink.complete()
      } catch {
        // presentation only
      }
    }
    this.disposeWorkerActivation(activation)
    task.isProbe = false
    if (input.startupTimedOut) task.startupTimedOut = true

    if (task.cancelRequested || input.canceled) {
      this.clearTaskSleep(task)
      task.cancelRequested = false
      task.canceled = true
      task.status = 'failed'
      task.phase = 'failed'
      task.error = '已由用户取消'
      task.errorKind = 'cancelled'
      task.finishedAt = now
      task.attemptsExhausted = false
      this.debug('worker 已取消', { taskId: task.id })
      this.propagateDependencyFailures()
      this.notify()
      this.settleIfDone()
      this.kick()
      return
    }

    let failure
    if (input.fatalStart) {
      failure = { kind: 'config', label: '子代理启动被拒绝', group: 'none', retryable: false }
    } else if (input.empty) {
      failure = { kind: 'empty', label: '返回空内容', group: 'invalid', retryable: true }
    } else {
      failure = classifyFailure({
        error: input.error,
        diagnostic: input.diagnostic,
        stopReason: input.stopReason,
        timedOut: Boolean(input.timedOut),
        canceled: false,
        startFailure: Boolean(input.startFailure),
      })
    }
    const detail = input.error instanceof Error
      ? errorMessage(input.error)
      : typeof input.diagnostic === 'string' && input.diagnostic.trim()
        ? input.diagnostic.trim()
        : input.startFailure ? '启动请求被拒绝' : ''
    task.errorKind = failure.kind
    if (failure.kind !== 'config' || wasProbe) {
      if (this.guard) this.guard.recordOutcome(failure.kind, now)
      this.handleBreakerAfterOutcome(task, false, failure, wasProbe, now)
    }
    this.warn('worker 失败', {
      taskId: task.id,
      title: task.title,
      kind: failure.kind,
      retryable: failure.retryable,
      detail: clip(detail, 400),
    })

    let retry = null
    if (!input.fatalStart && !this.state.budgetHalted) {
      retry = planRetry(failure, task.retryCounts, this.config)
    }

    if (retry) {
      task.retryCounts[retry.group] = retry.nextCount
      task.canceled = false
      task.error = null
      task.errorKind = failure.kind
      task.status = 'sleeping'
      task.phase = 'sleeping'
      task.sleepingReason = failure.label
      task.sleepingKind = failure.kind
      task.finishedAt = null
      task.isProbe = false
      // Only a fully open breaker pauses retries. In half-open state the run
      // still admits one probe; a retry that fails in that window must keep its
      // timer so it can rejoin the queue (otherwise it would be stranded with
      // no timer and no future open→half-open transition to requeue it).
      const paused = this.breaker.state === 'open'
      if (paused) {
        task.retryPaused = true
        task.retryAt = null
        task.sleepingReason = `${failure.label}（熔断等待恢复）`
      } else {
        task.retryPaused = false
        task.retryAt = now + retry.delayMs
        this.clearRetryTimer(task)
        task.retryTimer = setTimeout(() => {
          task.retryTimer = null
          if (!this.isLive() || task.status !== 'sleeping' || task.retryPaused) return
          this.clearTaskSleep(task)
          task.status = 'queued'
          task.phase = 'queued'
          task.errorKind = null
          this.debug('休眠冷却结束，重新排队', {
            taskId: task.id,
            attempt: task.attempts,
            retryCounts: task.retryCounts,
          })
          this.notify()
          this.kick()
        }, retry.delayMs)
        task.retryTimer.unref?.()
      }
      this.debug('worker 进入休眠重试', {
        taskId: task.id,
        kind: failure.kind,
        group: retry.group,
        retryNumber: retry.nextCount,
        maxRetries: retry.maxRetries,
        delayMs: retry.delayMs,
        paused,
      })
      this.kick()
      this.notify()
      return
    }

    this.clearTaskSleep(task)
    task.status = 'failed'
    task.phase = 'failed'
    task.canceled = false
    task.cancelRequested = false
    task.finishedAt = now
    task.attemptsExhausted = failure.retryable && !this.state.budgetHalted
    task.errorKind = failure.kind
    task.error = `${failure.label}${detail ? `：${clip(detail, 320)}` : ''}`
    this.warn('worker 重试耗尽或不可重试，标记失败', {
      taskId: task.id,
      title: task.title,
      error: task.error,
      budgetHalted: this.state.budgetHalted,
    })
    this.kick()
    this.propagateDependencyFailures()
    this.notify()
    this.settleIfDone()
  }

  // -------------------------------------------------------------------------
  // Circuit breaker and retry-pool interactions
  // -------------------------------------------------------------------------

  handleBreakerAfterOutcome(task, success, failure, wasProbe, now = Date.now()) {
    if (task && wasProbe && this.breaker.state === 'half-open') {
      if (success) {
        this.breaker.probeSucceeded()
        this.guard?.errorWindow.clear()
        this.clearAlert(ALERTS.circuitOpen)
        this.clearAlert(ALERTS.circuitHalfOpen)
        this.state.circuitBreaker = this.breaker.snapshot()
        this.debug('熔断探测成功，恢复正常调度', {})
        this.warn('熔断探测成功，熔断关闭', {})
        this.requeuePausedRetriesForProbe()
        // The probe ran while normal dispatch was frozen. Nothing else calls
        // the scheduler after breaker closure, so release queued/remaining
        // work explicitly (the metric guard may still hold a safety freeze).
        this.kick()
      } else {
        this.breaker.probeFailed(now)
        this.clearAlert(ALERTS.circuitHalfOpen)
        this.state.circuitBreaker = this.breaker.snapshot()
        this.addAlert(
          ALERTS.circuitOpen,
          'error',
          `熔断探测失败，上游仍不稳定。冻结新派发与自动重试 ${Math.round(this.breaker.cooldownMs / 1000)} 秒后再次探测。`,
        )
        this.pauseRetriesForBreaker()
        this.scheduleBreakerTimer()
        this.warn('熔断探测失败，重新打开熔断', {
          failure: failure?.kind,
          cooldownMs: this.breaker.cooldownMs,
        })
      }
      return
    }
    if (!success && this.breaker.state === 'closed' && this.guard) {
      const stats = this.guard.errorStats(now)
      if (this.breaker.maybeOpen(stats, now)) {
        this.state.circuitBreaker = this.breaker.snapshot()
        this.addAlert(
          ALERTS.circuitOpen,
          'error',
          `滑动窗口错误率 ${(stats.errorRate * 100).toFixed(0)}%（${stats.errors}/${stats.total}）触发全局熔断。已冻结全部新派发与自动重试，在途 worker 可继续完成；${Math.round(this.breaker.cooldownMs / 1000)} 秒后定时探测恢复。`,
        )
        this.pauseRetriesForBreaker()
        this.scheduleBreakerTimer()
        this.warn('全局熔断开启', {
          stats,
          cooldownMs: this.breaker.cooldownMs,
          failure: failure?.kind,
        })
      }
    }
  }

  pauseRetriesForBreaker() {
    for (const task of this.state.tasks) {
      if (task.status !== 'sleeping') continue
      this.clearRetryTimer(task)
      if (!task.retryPaused) {
        task.retryPaused = true
        task.retryAt = null
        task.sleepingReason = `${task.sleepingReason || '等待重试'}（熔断等待恢复）`
      }
    }
  }

  requeuePausedRetriesForProbe() {
    for (const task of this.state.tasks) {
      if (task.status !== 'sleeping' || !task.retryPaused) continue
      this.clearTaskSleep(task)
      task.status = 'queued'
      task.phase = 'queued'
      task.errorKind = null
    }
  }

  scheduleBreakerTimer() {
    if (this.breakerTimer) clearTimeout(this.breakerTimer)
    this.breakerTimer = null
    if (this.breaker.state !== 'open') return
    const delay = Math.max(0, this.breaker.until - Date.now())
    this.breakerTimer = setTimeout(() => {
      this.breakerTimer = null
      this.safeCall(() => this.onBreakerCooldown(), '熔断冷却恢复')
    }, delay)
    this.breakerTimer.unref?.()
  }

  onBreakerCooldown() {
    if (!this.isLive() || this.state.status !== 'running' || this.breaker.state !== 'open') return
    if (!this.breaker.reachHalfOpen()) return
    this.state.circuitBreaker = this.breaker.snapshot()
    this.clearAlert(ALERTS.circuitOpen)
    this.addAlert(
      ALERTS.circuitHalfOpen,
      'warning',
      '熔断冷却结束，进入半开探测：只派发 1 个探测任务，成功则关闭熔断，失败则重新打开。',
    )
    this.requeuePausedRetriesForProbe()
    this.debug('熔断进入半开探测', { queued: this.state.tasks.filter((task) => task.status === 'queued').length })
    this.notify()
    this.kick()
  }

  // -------------------------------------------------------------------------
  // Completion and XQC pre-review
  // -------------------------------------------------------------------------

  finalizeCompletedTask(task) {
    if (!this.state.tasks.includes(task) || task.status === 'completed') return
    if (task.status === 'failed') return
    task.status = 'completed'
    task.phase = 'done'
    task.finishedAt = Date.now()
    task.error = null
    task.errorKind = null
    task.cancelRequested = false
    task.canceled = false
    task.isProbe = false
    this.notify()
    this.propagateDependencyFailures()
    this.settleIfDone()
  }

  beginValidation(task) {
    if (!this.validatorActive() || this.state.budgetHalted || !this.isLive() || !this.state.tasks.includes(task)) {
      this.finalizeCompletedTask(task)
      return
    }
    if (task.status === 'failed') return
    task.status = 'validating'
    task.phase = 'validating'
    task.finishedAt = null
    task.validation = null
    task.validationId = (task.validationId || 0) + 1
    const validationId = task.validationId
    const controller = new AbortController()
    task.validationController = controller
    this.state.validatorUsed = true
    this.validatorLimiterSnapshot()
    this.notify()
    const otherBriefs = this.collectOtherBriefs(task)
    void this.runValidation(task, validationId, controller, otherBriefs).catch((error) => {
      this.manager.log('error', `XQC 校验包装器异常：${errorMessage(error)}`, errorInfo(error))
      if (this.isLive() && task.status === 'validating' && task.validationId === validationId) {
        this.autoDisableValidator('XQC 校验包装器异常')
      }
    })
  }

  /**
   * After the budget gate is lifted or a completed run is reopened, completed
   * tasks that skipped pre-review while the gate was active should get their
   * annotations before the run finishes again. New completions validate
   * normally once budgetHalted is false.
   */
  backfillCompletedValidations() {
    if (!this.validatorActive() || this.state.budgetHalted || !this.isLive()) return
    if (!['evaluating', 'running'].includes(this.state.status)) return
    for (const task of [...this.state.tasks]) {
      if (task.status === 'completed' && !task.validation && task.result) this.beginValidation(task)
    }
  }

  collectOtherBriefs(task) {
    if (this.config.maxValidationDigestChars <= 0) return []
    const briefs = []
    let used = 0
    for (const other of this.state.tasks) {
      if (other.id === task.id) continue
      if (other.status !== 'completed' || !other.result) continue
      if (briefs.length >= 12) break
      const remaining = this.config.maxValidationDigestChars - used
      if (remaining <= 60) break
      const brief = clip(other.result.replace(/\s+/g, ' ').trim(), Math.min(320, remaining))
      used += brief.length + other.title.length + 8
      briefs.push({ title: other.title, brief })
    }
    return briefs
  }

  async runValidation(task, validationId, controller, otherBriefs) {
    const combined = combineSignals(this.abort.signal, controller.signal)
    try {
      const result = await validateWorkerResult({
        ctx: this.ctx,
        run: this,
        task,
        config: this.config,
        signal: combined,
        limiter: this.validatorLimiter,
        otherBriefs,
      })
      if (!this.isLive() || !this.state.tasks.includes(task) || task.validationId !== validationId) return
      if (task.status !== 'validating') return
      if (!this.validatorActive()) {
        this.completeValidation(task, validationId)
        return
      }
      task.validation = result.annotations
      if (this.manager.debug) {
        this.debug('XQC 中间校验输出', {
          taskId: task.id,
          raw: clip(result.rawText || '', 6000),
          annotations: result.annotations,
        })
      }
      this.completeValidation(task, validationId)
    } catch (error) {
      if (!this.isLive() || !this.state.tasks.includes(task) || task.validationId !== validationId) return
      if (task.status !== 'validating') return
      if (!this.validatorActive()) {
        this.completeValidation(task, validationId)
        return
      }
      if (isAbortError(error) && this.abort.signal.aborted) return
      if (isAbortError(error) && controller.signal.aborted) {
        this.completeValidation(task, validationId)
        return
      }
      this.autoDisableValidator(`中间校验调用异常：${errorMessage(error)}`)
    } finally {
      if (task.validationController === controller) task.validationController = null
      this.validatorLimiterSnapshot()
    }
  }

  completeValidation(task, validationId) {
    if (!this.state.tasks.includes(task) || task.validationId !== validationId || task.status !== 'validating') return
    task.validationController = null
    this.validatorLimiterSnapshot()
    this.finalizeCompletedTask(task)
  }

  flushValidationsWithoutAnnotations(reason) {
    for (const task of [...this.state.tasks]) {
      if (task.status !== 'validating') continue
      task.validationId = (task.validationId || 0) + 1
      const controller = task.validationController
      task.validationController = null
      try {
        controller?.abort(new Error(reason))
      } catch {
        // ignore
      }
      this.finalizeCompletedTask(task)
    }
    this.validatorLimiterSnapshot()
  }

  autoDisableValidator(reason) {
    if (!this.validatorActive()) {
      this.flushValidationsWithoutAnnotations(reason)
      return
    }
    this.state.validatorBroken = true
    this.addAlert(
      ALERTS.validatorAutoDisabled,
      'error',
      `XQC 中间校验 Agent 异常，已自动关闭中间层并继续流程：${clip(reason, 320)}`,
    )
    this.warn('XQC 中间校验层异常，自动关闭', { reason })
    this.flushValidationsWithoutAnnotations(reason)
    this.notify()
  }

  setValidator(enabled) {
    if (this.terminated || !this.isCurrent()) throw new Error('本次 Swarm 已停止')
    if (['summarizing', 'completed', 'cancelled', 'failed'].includes(this.state.status)) {
      throw new Error(this.state.status === 'summarizing'
        ? '正在生成最终汇总，暂不能切换中间校验'
        : '本次 Swarm 已结束，不能再切换中间校验')
    }
    const next = Boolean(enabled)
    if (next) {
      this.state.validatorDesired = true
      this.state.validatorBroken = false
      this.clearAlert(ALERTS.validatorAutoDisabled)
    } else {
      this.state.validatorDesired = false
      this.clearAlert(ALERTS.validatorAutoDisabled)
    }
    if (!this.validatorActive()) {
      this.flushValidationsWithoutAnnotations('中间校验开关关闭')
      this.notify()
      return
    }
    this.debug('XQC 中间校验开关更新', { enabled: next, mode: this.state.mode })
    if (this.state.status === 'running' && this.state.mode === 'xqc' && !this.state.budgetHalted) {
      for (const task of [...this.state.tasks]) {
        if (task.status === 'completed' && !task.validation && task.result) this.beginValidation(task)
      }
    }
    this.notify()
  }

  // -------------------------------------------------------------------------
  // Aggregation and terminal transitions
  // -------------------------------------------------------------------------

  settleIfDone() {
    if (!this.isLive() || this.state.status !== 'running' || this.summaryInProgress) return
    if (this.propagateDependencyFailures()) this.notify()
    if (!this.state.tasks.length) return
    if (this.state.tasks.some((task) => RUNNABLE_TASK.has(task.status))) return

    if (!this.state.budgetHalted) {
      const exceeded = this.state.budgetLimit !== null
        && this.state.tokens.total.total >= this.state.budgetLimit
      if (exceeded) {
        this.haltForBudget('已消耗 token 触达单次 Swarm 预算上限')
        return
      }
    }
    this.startSummary()
  }

  startSummary() {
    if (!this.isLive() || this.summaryInProgress) return
    this.summaryInProgress = true
    this.state.status = 'summarizing'
    this.notify()
    void this.runSummary().catch((error) => {
      this.manager.log('error', `汇总阶段未捕获异常：${errorMessage(error)}`, errorInfo(error))
      if (!this.terminated && !this.isTerminal()) {
        this.forceStop('汇总阶段未捕获异常，Swarm 已终止', { status: 'failed', archive: true, summary: false })
      }
    })
  }

  async runSummary() {
    let result
    try {
      result = await summarizeRun({
        ctx: this.ctx,
        run: this,
        config: this.config,
        signal: this.abort.signal,
      })
    } catch (error) {
      if (this.terminated || this.state.status !== 'summarizing') return
      if (this.abort.signal.aborted) return
      result = {
        text: localSummary(this, {
          reason: '汇总阶段异常，已使用本地汇总',
          fallbackNote: `汇总阶段异常（${clip(errorMessage(error), 300)}），以下为本地汇总。`,
        }),
        fallback: true,
        error: errorMessage(error),
      }
    }
    if (this.terminated || !this.isCurrent() || this.state.status !== 'summarizing') return
    this.state.summary = result.text
    this.state.summaryAt = Date.now()
    this.state.summaryFallback = Boolean(result.fallback)
    this.state.summaryError = result.error || null
    if (result.fallback && result.error) {
      this.addAlert(
        ALERTS.summaryDegraded,
        'warning',
        `最终汇总已降级为本地汇总${result.error ? `：${clip(result.error, 240)}` : ''}`,
      )
    } else {
      this.clearAlert(ALERTS.summaryDegraded)
    }
    this.debug('最终汇总完成', { fallback: Boolean(result.fallback), chars: result.text.length })
    this.completeRun('completed')
  }

  completeRun(status) {
    if (this.isTerminal()) return
    this.state.status = status
    this.state.finishedAt = Date.now()
    this.state.streamingPaused = false
    this.summaryInProgress = false
    this.releaseLooseReferences()
    this.stopRuntime()
    this.manager.archiveHistory(this)
    this.notify()
  }

  /** Drop controller/activation references while keeping user-visible results. */
  releaseLooseReferences() {
    for (const task of this.state.tasks) {
      this.clearRetryTimer(task)
      const { activation, sink } = this.takeWorkerRefs(task)
      if (sink) sink.dispose()
      this.disposeWorkerActivation(activation)
      if (task.validationController) {
        try {
          task.validationController.abort(new Error('run finished'))
        } catch {
          // ignore
        }
        task.validationController = null
      }
    }
    this.state.activeWorkers = 0
    this.state.validatorLimiter = this.validatorLimiter.snapshot()
  }

  handleGlobalTimeout() {
    if (this.isTerminal() || this.terminated) return
    this.terminated = true
    this.workerEpoch += 1
    this.abort.abort(new Error('global timeout'))
    this.summaryInProgress = false
    for (const task of this.state.tasks) {
      this.clearTaskSleep(task)
      if (task.status === 'running') {
        const { activation, sink } = this.takeWorkerRefs(task)
        try {
          task.workerController?.abort(new Error('global timeout'))
        } catch {
          // ignore
        }
        if (sink) sink.dispose()
        this.disposeWorkerActivation(activation)
        task.runToken = -1
        task.slotHeld = false
        task.status = 'failed'
        task.phase = 'failed'
        task.canceled = true
        task.error = '全局超时，worker 已终止'
        task.errorKind = 'timeout'
        task.finishedAt = Date.now()
      } else if (task.status === 'validating') {
        task.validationId = (task.validationId || 0) + 1
        try {
          task.validationController?.abort(new Error('global timeout'))
        } catch {
          // ignore
        }
        task.validationController = null
        if (task.result) {
          task.status = 'completed'
          task.phase = 'done'
          task.finishedAt = Date.now()
        } else {
          task.status = 'failed'
          task.phase = 'failed'
          task.canceled = true
          task.error = '全局超时，预审已终止'
          task.errorKind = 'timeout'
          task.finishedAt = Date.now()
        }
      } else if (task.status === 'queued' || task.status === 'sleeping') {
        this.markTaskFailed(task, { canceled: true, kind: 'timeout', error: '全局超时，任务未执行' })
      }
    }
    this.state.activeWorkers = 0
    this.state.targetConcurrency = 0
    this.state.streamingPaused = false
    this.state.freezeNew = false
    this.state.summary = localSummary(this, {
      reason: '全局超时',
      fallbackNote: 'Swarm IT 到达整体全局超时，未再调用汇总模型；以下为按现有结果生成的本地汇总。',
    })
    this.state.summaryAt = Date.now()
    this.state.summaryFallback = true
    this.state.summaryError = '全局超时'
    this.state.status = 'failed'
    this.state.finishedAt = Date.now()
    this.addAlert(ALERTS.globalTimeout, 'error', 'Swarm IT 触发整体全局超时，已终止全部子代理并生成本地汇总。')
    this.warn('Swarm 全局超时', { globalTimeoutMs: this.config.globalTimeoutMs })
    this.stopRuntime()
    this.manager.archiveHistory(this)
    this.notify()
  }

  cancelAllForFatal(reason) {
    if (this.isTerminal() && this.terminated) return
    this.forceStop(reason, { status: 'failed', archive: true, summary: true })
  }

  /**
   * Force termination used by the emergency button, session switch, and fatal
   * fallback. Pending/queued/sleeping work is cleared; already completed worker
   * text is kept; a running worker is aborted and counted as cancelled.
   */
  forceStop(reason, { status = 'cancelled', archive = true, summary = false } = {}) {
    if (this.terminated || this.isTerminal()) return
    this.terminated = true
    this.workerEpoch += 1
    this.summaryInProgress = false
    try {
      this.abort.abort(new Error(reason))
    } catch {
      // ignore
    }
    for (const task of this.state.tasks) {
      this.clearTaskSleep(task)
      if (task.status === 'running') {
        const { activation, sink } = this.takeWorkerRefs(task)
        try {
          task.workerController?.abort(new Error(reason))
        } catch {
          // ignore
        }
        if (sink) sink.dispose()
        this.disposeWorkerActivation(activation)
        task.runToken = -1
        task.slotHeld = false
        task.status = 'failed'
        task.phase = 'failed'
        task.canceled = true
        task.error = reason
        task.errorKind = 'cancelled'
        task.finishedAt = Date.now()
      } else if (task.status === 'validating') {
        task.validationId = (task.validationId || 0) + 1
        try {
          task.validationController?.abort(new Error(reason))
        } catch {
          // ignore
        }
        task.validationController = null
        if (task.result) {
          // The worker result already exists; keep it without an annotation.
          task.status = 'completed'
          task.phase = 'done'
          task.finishedAt = Date.now()
        } else {
          task.status = 'failed'
          task.phase = 'failed'
          task.canceled = true
          task.error = reason
          task.errorKind = 'cancelled'
          task.finishedAt = Date.now()
        }
      } else if (task.status === 'queued' || task.status === 'sleeping') {
        this.markTaskFailed(task, { canceled: true, kind: 'cancelled', error: reason })
      }
    }
    this.state.activeWorkers = 0
    this.state.targetConcurrency = 0
    this.state.freezeNew = false
    this.state.streamingPaused = false
    this.state.status = status
    this.state.finishedAt = Date.now()
    if (summary) {
      this.state.summary = localSummary(this, {
        reason,
        fallbackNote: '运行因致命错误被终止，以下为按现有结果生成的本地汇总。',
      })
      this.state.summaryAt = Date.now()
      this.state.summaryFallback = true
      this.state.summaryError = reason
    }
    this.stopRuntime()
    if (archive) this.manager.archiveHistory(this)
    this.notify()
  }

  emergencyStop() {
    if (this.isTerminal()) return
    this.addAlert('emergency-stop', 'warning', '用户触发紧急停止：本次 Swarm 已终止，队列与休眠池已清空。')
    this.forceStop('用户触发紧急停止，Swarm 已终止', { status: 'cancelled', archive: true, summary: false })
  }

  // -------------------------------------------------------------------------
  // Panel-controlled policy and task mutations
  // -------------------------------------------------------------------------

  requireRunningForMutation() {
    if (this.terminated || !this.isCurrent()) throw new Error('本次 Swarm 已停止')
    if (this.state.status !== 'running') {
      if (this.state.status === 'evaluating') throw new Error('拆分评估尚未完成，暂不能修改子任务')
      if (this.state.status === 'summarizing') throw new Error('正在生成最终汇总，暂不能修改')
      throw new Error('本次 Swarm 已结束，请新建 Swarm')
    }
    if (this.state.budgetHalted) throw new Error('预算闸已触发，请先提高预算或新建 Swarm')
  }

  /** Cancelling running/validating work never creates new dispatch, so it
   * remains available while the budget gate is active. */
  requireRunningForCancel() {
    if (this.terminated || !this.isCurrent()) throw new Error('本次 Swarm 已停止')
    if (this.state.status !== 'running') {
      if (this.state.status === 'evaluating') throw new Error('拆分评估尚未完成，暂不能取消子任务')
      if (this.state.status === 'summarizing') throw new Error('正在生成最终汇总，暂不能取消子任务')
      throw new Error('本次 Swarm 已结束')
    }
  }

  selectedCandidate() {
    return this.state.candidates.find((candidate) => candidate.id === this.state.selectedCandidateId) || null
  }

  refreshScoresAfterEdit() {
    const selected = this.selectedCandidate()
    if (!selected) throw new Error('找不到当前选中的方案')
    selected.edited = true
    recomputeCandidateCost(selected)
    const scored = scoreCandidates(this.state.candidates, this.state.mode, this.state.effectiveCap, {
      keepSelectedId: selected.id,
      edited: true,
    })
    const current = scored.candidates.find((candidate) => candidate.id === selected.id) || selected
    current.edited = true
    this.state.selectedReason = `${scored.selectedReason} 当前方案：${current.title}。`
    this.state.planEstimate = current.estimatedTotalTokens
    this.state.planCostTokens = current.planCostTokens || 0
    this.state.recommendedConcurrency = initialTargetFor({
      tierId: this.state.mode,
      cap: this.state.effectiveCap,
      width: analyzeTaskGraph(current.subtasks).width,
      taskCount: current.subtasks.length,
      recommended: Math.round(Number(current.recommendedConcurrency) || 0),
    })
    this.state.planEdited = true
  }

  setBudget(limit) {
    if (this.terminated) throw new Error('本次 Swarm 已停止')
    if (limit !== null && (!Number.isFinite(limit) || limit <= 0)) throw new Error('预算必须是正数，或留空表示不限制')
    const normalized = limit === null ? null : Math.round(limit)
    const wasHalted = this.state.budgetHalted
    this.state.budgetLimit = normalized
    this.debug('预算上限更新', { budgetLimit: this.state.budgetLimit, total: this.state.tokens.total.total })
    // Raising or clearing the cap while the run is live releases the gate and
    // lets the user rerun budget-stopped tasks before aggregation finishes.
    if (wasHalted && !this.terminated && ['evaluating', 'running'].includes(this.state.status)
      && (normalized === null || this.state.tokens.total.total < normalized)) {
      this.state.budgetHalted = false
      this.state.budgetHaltAt = null
      this.clearAlert(ALERTS.budgetHalted)
      this.debug('预算上限提高，预算闸已解除', {
        budgetLimit: normalized,
        total: this.state.tokens.total.total,
      })
      this.backfillCompletedValidations()
      this.ensureTargetFloor()
      this.notify()
      this.kick()
      return
    }
    if (this.isLive() && ['evaluating', 'running'].includes(this.state.status)
      && normalized !== null && this.state.tokens.total.total >= normalized) {
      this.haltForBudget('已消耗 token 触达更新后的预算上限')
    }
    this.notify()
  }

  setSummaryMode(mode) {
    if (mode !== 'strict' && mode !== 'compensating') throw new Error('未知的汇总模式')
    if (this.terminated) throw new Error('本次 Swarm 已停止')
    if (this.state.status === 'summarizing') throw new Error('正在生成最终汇总，暂不能切换汇总模式')
    if (this.state.status === 'completed') throw new Error('最终汇总已生成，不能再切换汇总模式')
    this.state.summaryMode = mode
    this.debug('汇总模式更新', { summaryMode: mode })
    this.notify()
  }

  preemptTask(task, reason) {
    if (task.status !== 'running') return
    task.runToken = -1
    task.isProbe = false
    this.releaseSlot(task)
    const { activation, sink } = this.takeWorkerRefs(task)
    try {
      task.workerController?.abort(new Error(reason))
    } catch {
      // ignore
    }
    if (sink) sink.dispose()
    this.disposeWorkerActivation(activation)
    task.status = 'queued'
    task.phase = 'queued'
    task.cancelRequested = false
    task.canceled = false
    task.error = null
    task.errorKind = null
    task.isProbe = false
    task.finishedAt = null
    task.result = ''
    task.validation = null
    task.streamTruncated = false
    task.lifecycleNote = reason
    this.debug('worker 被抢占并重新排队', { taskId: task.id, reason })
  }

  preemptExcess(limit) {
    let excess = Math.max(0, this.state.activeWorkers - Math.max(0, limit))
    if (excess <= 0) return 0
    const running = this.state.tasks
      .filter((task) => task.status === 'running' && task.slotHeld && !task.cancelRequested)
      .sort((left, right) => right.dispatchOrder - left.dispatchOrder || right.order - left.order)
    let count = 0
    for (const task of running) {
      if (excess <= 0) break
      this.preemptTask(task, '档位上限下调，释放超额并发')
      excess -= 1
      count += 1
    }
    if (count > 0) this.notify()
    return count
  }

  switchTier(mode, xqcValidatorPreference) {
    if (!TIERS[mode]) throw new Error('未知档位')
    if (this.terminated || !this.isCurrent()) throw new Error('本次 Swarm 已停止')
    if (this.state.status !== 'running') throw new Error('只有运行中的 Swarm 可以切换档位')
    if (this.state.budgetHalted) throw new Error('预算闸已触发，不能切换档位')
    if (typeof xqcValidatorPreference === 'boolean') this.state.validatorDesired = xqcValidatorPreference
    this.refreshCapacity()
    this.state.mode = mode
    this.state.cap = TIERS[mode].cap
    this.state.effectiveCap = Math.max(1, Math.min(TIERS[mode].cap, this.state.nativeLimit))
    this.state.validatorAllowed = TIERS[mode].validatorAllowed
    this.state.circuitBreaker = this.breaker.snapshot()

    const scored = scoreCandidates(this.state.candidates, mode, this.state.effectiveCap, {
      keepSelectedId: this.state.selectedCandidateId,
      edited: false,
    })
    this.state.selectedReason = `用户切换至 ${mode} 档位；评分权重已按新档位更新，当前方案：${this.selectedCandidate()?.title || ''}。`
    this.state.planEstimate = this.selectedCandidate()?.estimatedTotalTokens || this.state.planEstimate
    this.state.planCostTokens = this.selectedCandidate()?.planCostTokens || this.state.planCostTokens
    const existingValidations = this.validatorActive()
    this.preemptExcess(this.state.effectiveCap)
    if (!this.validatorActive()) {
      this.flushValidationsWithoutAnnotations('档位切换，中间校验层不再生效')
    } else if (existingValidations) {
      // Newly enabled by this tier switch: pre-review already completed results.
      for (const task of [...this.state.tasks]) {
        if (task.status === 'completed' && !task.validation && task.result) this.beginValidation(task)
      }
    }
    if (!this.state.freezeNew) {
      const selected = this.selectedCandidate()
      const remaining = this.state.tasks.filter((task) => !TERMINAL_TASK.has(task.status)).length
      const width = selected ? analyzeTaskGraph(selected.subtasks).width : 1
      this.state.targetConcurrency = initialTargetFor({
        tierId: mode,
        cap: this.state.effectiveCap,
        width,
        taskCount: Math.max(1, remaining),
        recommended: this.state.recommendedConcurrency,
      })
    } else if (this.state.targetConcurrency > this.state.effectiveCap) {
      this.state.targetConcurrency = this.state.effectiveCap
    }
    if (this.guard) this.guard.mode = mode
    this.scheduleMetrics()
    this.debug('档位切换', {
      mode,
      cap: this.state.cap,
      effectiveCap: this.state.effectiveCap,
      active: this.state.activeWorkers,
      target: this.state.targetConcurrency,
      validatorEnabled: this.validatorActive(),
    })
    this.notify()
    this.kick()
  }

  invalidateRunsForPlanReset() {
    this.workerEpoch += 1
    for (const task of this.state.tasks) {
      this.clearRetryTimer(task)
      if (task.status === 'running') {
        const { activation, sink } = this.takeWorkerRefs(task)
        try {
          task.workerController?.abort(new Error('plan switched'))
        } catch {
          // ignore
        }
        if (sink) sink.dispose()
        this.disposeWorkerActivation(activation)
        task.slotHeld = false
        task.runToken = -1
      }
      if (task.status === 'validating') {
        task.validationId = (task.validationId || 0) + 1
        try {
          task.validationController?.abort(new Error('plan switched'))
        } catch {
          // ignore
        }
        task.validationController = null
      }
    }
    this.state.activeWorkers = 0
  }

  switchPlan(candidateId) {
    this.requireRunningForMutation()
    const candidate = this.state.candidates.find((entry) => entry.id === candidateId)
    if (!candidate) throw new Error('找不到候选方案')
    if (candidate.id === this.state.selectedCandidateId) return
    if (candidate.degraded) throw new Error('评估降级方案不能用于切换')
    if (!candidate.subtasks.length) throw new Error('候选方案没有子任务')
    try {
      analyzeTaskGraph(candidate.subtasks)
    } catch (error) {
      throw new Error(`候选方案无效：${errorMessage(error)}`)
    }

    this.invalidateRunsForPlanReset()
    for (const entry of this.state.candidates) entry.selected = entry.id === candidateId
    this.state.selectedCandidateId = candidateId
    this.state.selectedPlanId = candidateId
    this.state.planEstimate = candidate.estimatedTotalTokens
    this.state.planCostTokens = candidate.planCostTokens
    this.state.recommendedConcurrency = initialTargetFor({
      tierId: this.state.mode,
      cap: this.state.effectiveCap,
      width: analyzeTaskGraph(candidate.subtasks).width,
      taskCount: candidate.subtasks.length,
      recommended: Math.round(Number(candidate.recommendedConcurrency) || 0),
    })
    this.state.targetConcurrency = this.state.recommendedConcurrency
    this.state.tasks = candidateToTasks(candidate).map((subtask, index) => makeTaskRecord(subtask, index))
    this.state.planEdited = Boolean(candidate.edited)
    this.state.planGeneration = (this.state.planGeneration || 0) + 1
    this.state.summary = null
    this.state.summaryAt = null
    this.state.summaryError = null
    this.state.summaryFallback = false
    this.state.selectedReason = `用户手动切换到「${candidate.title}」方案；旧的在途 worker 已取消，任务列表已按该候选重建。`
    this.debug('手动切换候选方案', {
      candidateId,
      tasks: this.state.tasks.length,
      target: this.state.targetConcurrency,
    })
    this.notify()
    this.kick()
  }

  taskInputFields(input) {
    if (!input || typeof input !== 'object') throw new Error('任务参数无效')
    const title = clip(typeof input.title === 'string' ? input.title.trim() : '', 200)
    const description = clip(typeof input.description === 'string' ? input.description.trim() : '', this.config.maxSubtaskChars)
    if (!title) throw new Error('子任务标题不能为空')
    if (!description) throw new Error('子任务说明不能为空')
    const depsRaw = Array.isArray(input.dependsOn) ? input.dependsOn : []
    const dependsOn = [...new Set(depsRaw.filter((entry) => typeof entry === 'string' && entry.trim()).map((entry) => entry.trim()))]
    let estimatedTokens = Number(input.estimatedTokens)
    if (!Number.isFinite(estimatedTokens) || estimatedTokens <= 0) {
      estimatedTokens = estimateTextTokens(description) + 500
    }
    estimatedTokens = Math.round(Math.max(100, Math.min(200000, estimatedTokens)))
    return { title, description, dependsOn, estimatedTokens }
  }

  syncSelectedCandidateSubtasks() {
    const selected = this.selectedCandidate()
    if (!selected) throw new Error('找不到当前选中的方案')
    const byId = new Map(this.state.tasks.map((task) => [task.id, task]))
    selected.subtasks = this.state.tasks.map((task) => ({
      id: task.id,
      title: task.title,
      description: task.description,
      estimatedTokens: task.estimatedTokens,
      dependsOn: [...task.dependsOn],
    }))
    return byId
  }

  addTask(input) {
    this.requireRunningForMutation()
    const selected = this.selectedCandidate()
    if (!selected) throw new Error('找不到当前选中的方案')
    if (this.state.tasks.length >= this.config.maxSubtasks) {
      throw new Error(`已达到最大子任务数量 ${this.config.maxSubtasks}`)
    }
    const fields = this.taskInputFields(input)
    const id = `x-${++this.manualTaskSeq}`
    if (this.state.tasks.some((task) => task.id === id)) throw new Error('子任务 ID 冲突，请重试')
    const known = new Set(this.state.tasks.map((task) => task.id))
    for (const dependency of fields.dependsOn) {
      if (!known.has(dependency)) throw new Error(`依赖任务不存在：${dependency}`)
    }
    const subtask = { id, ...fields }
    const candidateSubtasks = selected.subtasks.map((entry) => ({ ...entry, dependsOn: [...entry.dependsOn] }))
    candidateSubtasks.push(subtask)
    try {
      analyzeTaskGraph(candidateSubtasks)
    } catch (error) {
      throw new Error(`任务依赖无效：${errorMessage(error)}`)
    }
    selected.subtasks = candidateSubtasks
    const record = makeTaskRecord(subtask, this.state.tasks.length)
    this.state.tasks.push(record)
    this.refreshScoresAfterEdit()
    this.ensureTargetFloor()
    this.propagateDependencyFailures()
    this.debug('手动新增子任务', { taskId: id, title: fields.title })
    this.notify()
    this.kick()
  }

  updateTask(taskId, input) {
    this.requireRunningForMutation()
    const task = this.state.tasks.find((entry) => entry.id === taskId)
    if (!task) throw new Error('找不到子任务')
    if (task.status === 'running' || task.status === 'validating') throw new Error('运行中或预审中的子任务不能直接修改，请先取消')
    if (task.status === 'completed') throw new Error('已完成的子任务不能修改；可手动重跑或删除后新增')
    const selected = this.selectedCandidate()
    if (!selected) throw new Error('找不到当前选中的方案')
    const fields = this.taskInputFields(input)
    if (fields.dependsOn.includes(taskId)) throw new Error('子任务不能依赖自身')
    const known = new Set(this.state.tasks.map((entry) => entry.id))
    for (const dependency of fields.dependsOn) {
      if (!known.has(dependency)) throw new Error(`依赖任务不存在：${dependency}`)
    }
    const candidateSubtasks = selected.subtasks.map((entry) => ({ ...entry, dependsOn: [...entry.dependsOn] }))
    const candidateTask = candidateSubtasks.find((entry) => entry.id === taskId)
    if (!candidateTask) throw new Error('当前方案的子任务列表中找不到该任务')
    candidateTask.title = fields.title
    candidateTask.description = fields.description
    candidateTask.estimatedTokens = fields.estimatedTokens
    candidateTask.dependsOn = fields.dependsOn
    try {
      analyzeTaskGraph(candidateSubtasks)
    } catch (error) {
      throw new Error(`任务依赖无效：${errorMessage(error)}`)
    }
    this.clearTaskSleep(task)
    selected.subtasks = candidateSubtasks
    task.title = fields.title
    task.description = fields.description
    task.estimatedTokens = fields.estimatedTokens
    task.dependsOn = fields.dependsOn
    task.status = 'queued'
    task.phase = 'queued'
    task.error = null
    task.errorKind = null
    task.canceled = false
    task.cancelRequested = false
    task.isProbe = false
    task.finishedAt = null
    task.attemptsExhausted = false
    task.attempts = 0
    task.retryCounts = { rate: 0, invalid: 0 }
    task.runToken = -1
    task.result = ''
    task.validation = null
    task.streamTruncated = false
    this.refreshScoresAfterEdit()
    this.ensureTargetFloor()
    this.propagateDependencyFailures()
    this.debug('手动修改子任务', { taskId, title: fields.title })
    this.notify()
    this.kick()
    this.settleIfDone()
  }

  deleteTask(taskId) {
    this.requireRunningForMutation()
    const task = this.state.tasks.find((entry) => entry.id === taskId)
    if (!task) throw new Error('找不到子任务')
    if (task.status === 'running' || task.status === 'validating') throw new Error('运行中或预审中的子任务不能删除，请先取消')
    if (task.status === 'completed') throw new Error('已完成的子任务不能删除')
    if (this.state.tasks.length <= 1) throw new Error('至少保留一个子任务')
    const dependent = this.state.tasks.find((entry) => entry.id !== taskId && entry.dependsOn.includes(taskId))
    if (dependent) throw new Error(`子任务“${dependent.title}”依赖它，需先修改依赖关系`)
    const selected = this.selectedCandidate()
    if (!selected) throw new Error('找不到当前选中的方案')
    this.clearTaskSleep(task)
    task.runToken = -1
    this.state.tasks = this.state.tasks.filter((entry) => entry.id !== taskId)
    selected.subtasks = selected.subtasks.filter((entry) => entry.id !== taskId)
    this.refreshScoresAfterEdit()
    this.ensureTargetFloor()
    this.propagateDependencyFailures()
    this.debug('手动删除子任务', { taskId, title: task.title })
    this.notify()
    this.kick()
    this.settleIfDone()
  }

  liftBudgetHaltForRerun() {
    if (!this.state.budgetHalted) return
    if (this.state.budgetLimit !== null && this.state.tokens.total.total >= this.state.budgetLimit) {
      throw new Error('预算闸仍然生效，请先提高预算上限或留空取消限制，再重跑失败任务')
    }
    this.state.budgetHalted = false
    this.state.budgetHaltAt = null
    this.clearAlert(ALERTS.budgetHalted)
  }

  reopenRuntimeAfterCompletion() {
    this.terminated = false
    this.summaryInProgress = false
    this.abort = new AbortController()
    this.breaker = new CircuitBreaker(this.config.circuitBreaker)
    this.guard?.dispose?.()
    this.guard = null
    this.state.circuitBreaker = this.breaker.snapshot()
    this.state.freezeNew = false
    this.state.freezeReason = ''
    this.state.metrics = initialMetrics()
    this.state.streamingPaused = false
    this.state.status = 'running'
    this.state.finishedAt = null
    this.state.summary = null
    this.state.summaryAt = null
    this.state.summaryError = null
    this.state.summaryFallback = false
    this.clearAlert(ALERTS.circuitOpen)
    this.clearAlert(ALERTS.circuitHalfOpen)
    this.clearAlert(ALERTS.summaryDegraded)
    this.clearAlert(ALERTS.globalTimeout)
    this.state.targetConcurrency = Math.max(1, Math.min(this.state.effectiveCap, this.state.activeWorkers + 1))
    this.runtimeStarted = false
    this.startRuntime()
  }

  rerunTask(taskId) {
    if (this.terminated || !this.isCurrent()) throw new Error('本次 Swarm 已停止')
    if (this.state.status === 'summarizing' || this.state.status === 'evaluating') {
      throw new Error(this.state.status === 'evaluating' ? '拆分评估尚未完成' : '正在生成最终汇总，暂不能重跑')
    }
    if (this.state.status !== 'running' && this.state.status !== 'completed') {
      throw new Error('只有运行中或已完成的 Swarm 可以重跑失败子任务')
    }
    const task = this.state.tasks.find((entry) => entry.id === taskId)
    if (!task) throw new Error('找不到子任务')
    if (task.status !== 'failed') throw new Error('只有失败的子任务可以重跑')
    this.liftBudgetHaltForRerun()
    if (this.state.status === 'completed') this.reopenRuntimeAfterCompletion()
    this.clearTaskSleep(task)
    task.status = 'queued'
    task.phase = 'queued'
    task.error = null
    task.errorKind = null
    task.canceled = false
    task.cancelRequested = false
    task.isProbe = false
    task.attempts = 0
    task.retryCounts = { rate: 0, invalid: 0 }
    task.attemptsExhausted = false
    task.result = ''
    task.resultTruncated = false
    task.validation = null
    task.streamTruncated = false
    task.finishedAt = null
    task.startedAt = null
    task.runToken = -1
    task.slotHeld = false
    this.ensureTargetFloor()
    this.debug('手动重跑失败子任务', { taskId, title: task.title })
    this.backfillCompletedValidations()
    this.notify()
    this.kick()
  }

  wakeTask(taskId) {
    this.requireRunningForMutation()
    const task = this.state.tasks.find((entry) => entry.id === taskId)
    if (!task) throw new Error('找不到子任务')
    if (task.status !== 'sleeping') throw new Error('只有休眠冷却中的子任务可以唤醒')
    this.clearTaskSleep(task)
    task.status = 'queued'
    task.phase = 'queued'
    task.errorKind = null
    task.finishedAt = null
    this.ensureTargetFloor()
    this.debug('手动唤醒休眠子任务', { taskId, title: task.title })
    this.notify()
    this.kick()
  }

  cancelTask(taskId) {
    this.requireRunningForCancel()
    const task = this.state.tasks.find((entry) => entry.id === taskId)
    if (!task) throw new Error('找不到子任务')
    if (task.status === 'completed' || task.status === 'failed') throw new Error('子任务已结束，无需取消')
    if (task.status === 'running') {
      task.cancelRequested = true
      task.phase = 'cancelling'
      try {
        task.workerController?.abort(new Error('user cancelled task'))
      } catch {
        // ignore
      }
      this.disposeWorkerActivation(task.activation)
      this.debug('用户取消运行中的子任务', { taskId, title: task.title })
      this.notify()
      return
    }
    if (task.status === 'validating') {
      task.validationId = (task.validationId || 0) + 1
      try {
        task.validationController?.abort(new Error('user cancelled task'))
      } catch {
        // ignore
      }
      task.validationController = null
      task.validation = null
      task.status = 'failed'
      task.phase = 'failed'
      task.canceled = true
      task.error = '已由用户取消预审；worker 原始结果保留'
      task.errorKind = 'cancelled'
      task.finishedAt = Date.now()
      this.validatorLimiterSnapshot()
      this.propagateDependencyFailures()
      this.notify()
      this.settleIfDone()
      return
    }
    this.markTaskFailed(task, { canceled: true, kind: 'cancelled', error: '已由用户取消' })
    this.debug('用户取消等待/休眠中的子任务', { taskId, title: task.title })
    this.propagateDependencyFailures()
    this.notify()
    this.settleIfDone()
  }
}
