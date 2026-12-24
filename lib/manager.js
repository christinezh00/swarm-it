/**
 * Session-scoped Swarm IT orchestrator.
 *
 * Owns root-Agent detection, pending confirmation payloads, per-session
 * history, worker-session token/stream mapping, and all panel actions. Only
 * this module mutates panel state; the Web UI and the model-facing progress
 * tool call into the same methods.
 */

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

import {
  FINISHED_STATUSES,
  STRESS_TEST_CONCURRENCY,
  STRESS_TEST_TASK_COUNT,
  STRESS_TEST_TASK_TEXT,
  TIER_ORDER,
} from './constants.js'
import { DetectionHook, isSubagentSession } from './detection.js'
import { estimateTierCosts } from './estimator.js'
import { SwarmRun } from './run.js'
import { historyRecord, pendingView, sessionSnapshot, taskDetail } from './snapshot.js'
import {
  clip,
  errorInfo,
  errorMessage,
  isRecord,
  isValidSessionId,
  latestHumanTask,
  normalizeUsage,
  safeFileToken,
  safeJson,
} from './util.js'

const PROGRESS_DEBOUNCE_MS = 2000

function bool(value, fallback = false) {
  return typeof value === 'boolean' ? value : fallback
}

function requiredString(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} 不能为空`)
  return value.trim()
}

export class SwarmManager {
  constructor(ctx, config) {
    this.ctx = ctx
    this.config = config
    this.autoSuggest = config.autoSuggest
    this.debug = config.debug
    this.sessions = new Map()
    this.rootAgents = new Map()
    this.workerSessions = new Map()
    this.progressCache = new Map()
    this.detection = new DetectionHook(this)
    this.disposing = false
    this.runCounter = 0

    // A plugin may be hot-reloaded while root Agents already exist.
    try {
      for (const agent of ctx.agents.list()) this.trackAgent(agent)
    } catch {
      // The live registry may be unavailable during early boot; agent/created
      // will still populate it.
    }
  }

  // -------------------------------------------------------------------------
  // Host logging and diagnostics
  // -------------------------------------------------------------------------

  log(level, message, data) {
    const logger = this.ctx.logger
    const suffix = data === undefined ? '' : ` ${safeJson(data, 4000)}`
    const line = `[Swarm IT] ${message}${suffix}`
    try {
      if (level === 'fatal' || level === 'error') {
        if (typeof logger?.error === 'function') logger.error(line)
        else console.error(line)
      } else if (level === 'warning' || level === 'warn') {
        if (typeof logger?.warn === 'function') logger.warn(line)
        else console.warn(line)
      } else if (this.debug) {
        if (typeof logger?.info === 'function') logger.info(line)
        else console.info(line)
      }
    } catch {
      // Logging must not break orchestration.
    }
  }

  debugLog(run, level, message, data) {
    if (!this.debug && level !== 'warning' && level !== 'error' && level !== 'fatal') return
    this.log(level, message, data)
    if (!run || !this.debug) return
    try {
      const entry = {
        at: Date.now(),
        level,
        message,
        detail: data === undefined ? '' : safeJson(data, 10000),
      }
      run.state.debugLogs.push(entry)
      if (run.state.debugLogs.length > this.config.debugLogLimit) {
        run.state.debugLogs.splice(0, run.state.debugLogs.length - this.config.debugLogLimit)
      }
    } catch {
      // Debug capture is best effort.
    }
  }

  async writeFatalSnapshot(run, error, context) {
    const dir = this.config.diagnosticsDir
      || path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'swarm-it-diagnostics')
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const file = path.join(dir, `fatal-${stamp}-${safeFileToken(run?.sessionId?.slice(0, 8) ?? 'host', 'host')}.json`)
    const payload = {
      time: new Date().toISOString(),
      plugin: 'swarm-it',
      context,
      error: errorInfo(error),
      sessionId: run?.sessionId ?? null,
      runId: run?.id ?? null,
      mode: run?.state?.mode ?? null,
      status: run?.state?.status ?? null,
      taskPreview: run?.state?.taskText ? clip(run.state.taskText, 300) : null,
      tokens: run?.state?.tokens ?? null,
      metrics: run?.state?.metrics ?? null,
      circuitBreaker: run?.state?.circuitBreaker ?? null,
      alerts: run?.state?.alerts ?? [],
      selectedCandidateId: run?.state?.selectedCandidateId ?? null,
      selectedReason: run?.state?.selectedReason ?? null,
      tasks: (run?.state?.tasks ?? []).map((task) => ({
        id: task.id,
        title: task.title,
        status: task.status,
        attempts: task.attempts,
        errorKind: task.errorKind,
        error: task.error ? clip(task.error, 400) : null,
      })),
      // Keep diagnostic metadata only. Raw evaluation/validation model output
      // can contain user data and belongs in the explicit debug panel, not in
      // an unattended fatal dump.
      debugLogs: (run?.state?.debugLogs ?? []).slice(-80).map((entry) => ({
        at: entry.at,
        level: entry.level,
        message: entry.message,
      })),
    }
    try {
      await fs.mkdir(dir, { recursive: true })
      await fs.writeFile(file, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 })
      this.log('fatal', `已保存致命错误状态快照：${file}`, { error: errorMessage(error) })
      return file
    } catch (writeError) {
      this.log('error', `保存致命错误状态快照失败：${errorMessage(writeError)}`, errorInfo(writeError))
      return null
    }
  }

  reportFatal(run, error, context = 'Swarm IT 致命错误') {
    this.log('fatal', `${context}：${errorMessage(error)}`, errorInfo(error))
    try {
      run?.addAlert?.('fatal', 'error', `${context}：${clip(errorMessage(error), 260)}`)
    } catch {
      // ignore
    }
    void this.writeFatalSnapshot(run, error, context).catch((writeError) => {
      this.log('error', `写入致命错误快照异常：${errorMessage(writeError)}`, errorInfo(writeError))
    })
  }

  // -------------------------------------------------------------------------
  // Session records, listeners, and snapshots
  // -------------------------------------------------------------------------

  getOrCreate(sessionId) {
    let record = this.sessions.get(sessionId)
    if (!record) {
      record = {
        swarm: null,
        pending: null,
        history: [],
        listeners: new Set(),
        notifyTimer: null,
        nativeLimit: null,
      }
      this.sessions.set(sessionId, record)
    }
    return record
  }

  subscribe(sessionId, listener) {
    if (this.disposing) throw new Error('Swarm IT 插件正在卸载')
    if (!isValidSessionId(sessionId)) throw new Error('无效的会话 ID')
    const record = this.getOrCreate(sessionId)
    record.listeners.add(listener)
    return () => {
      const current = this.sessions.get(sessionId)
      if (!current) return
      current.listeners.delete(listener)
      if (current.listeners.size === 0 && !current.swarm && !current.pending
        && current.history.length === 0 && !current.notifyTimer
        && this.sessions.get(sessionId) === current) {
        this.sessions.delete(sessionId)
      }
    }
  }

  notify(sessionId) {
    if (this.disposing) return
    const record = this.sessions.get(sessionId)
    if (!record || record.notifyTimer) return
    if (record.listeners.size === 0) {
      // Nobody is watching this conversation right now (for example it keeps
      // running in the background after a session switch). State still mutates
      // synchronously and a later subscriber receives a fresh snapshot, so
      // there is nothing to schedule or serialize here.
      if (!record.swarm && !record.pending && record.history.length === 0
        && this.sessions.get(sessionId) === record) {
        this.sessions.delete(sessionId)
      }
      return
    }
    record.notifyTimer = setTimeout(() => {
      record.notifyTimer = null
      if (this.disposing) return
      if (record.listeners.size === 0) {
        if (!record.swarm && !record.pending && record.history.length === 0
          && this.sessions.get(sessionId) === record) {
          this.sessions.delete(sessionId)
        }
        return
      }
      let snapshot
      try {
        snapshot = sessionSnapshot(this, sessionId)
      } catch (error) {
        this.log('error', `构建 Swarm IT 状态快照失败：${errorMessage(error)}`, errorInfo(error))
        return
      }
      for (const listener of [...record.listeners]) {
        try {
          listener({ type: 'state', data: snapshot })
        } catch {
          // A closed SSE response must not break other listeners or the run.
        }
      }
    }, 60)
    record.notifyTimer.unref?.()
  }

  emitStream(sessionId, event) {
    if (this.disposing) return
    const record = this.sessions.get(sessionId)
    if (!record || record.listeners.size === 0) return
    if (!record.swarm || record.swarm.id !== event.swarmId) return
    if (FINISHED_STATUSES.has(record.swarm.state.status)) return
    for (const listener of [...record.listeners]) {
      try {
        listener({ type: 'stream', data: event })
      } catch {
        // ignore closed listeners
      }
    }
  }

  snapshot(sessionId) {
    return sessionSnapshot(this, sessionId)
  }

  nativeCapacityFor(agent) {
    try {
      const capacity = this.ctx.subagents.capacityOf(agent)
      if (!capacity || !Number.isFinite(capacity.limit)) return null
      return {
        running: Math.max(0, capacity.running),
        limit: Math.max(1, capacity.limit),
      }
    } catch {
      return null
    }
  }

  getMaxDepth() {
    try {
      return this.ctx.subagents.resolveMaxDepth()
    } catch {
      return undefined
    }
  }

  nativeLimitFor(sessionId) {
    try {
      const agent = this.rootAgents.get(sessionId) || this.ctx.agents.get(sessionId)
      if (!agent) return null
      return this.nativeCapacityFor(agent)?.limit ?? null
    } catch {
      return null
    }
  }

  archiveHistory(run) {
    try {
      this.flushProgressCache(run.sessionId)
      const record = this.sessions.get(run.sessionId)
      if (!record) return
      const entry = historyRecord(run)
      const existing = record.history.findIndex((item) => item.id === entry.id)
      if (existing >= 0) record.history.splice(existing, 1)
      record.history.unshift(entry)
      if (record.history.length > this.config.historyLimit) {
        record.history.splice(this.config.historyLimit)
      }
    } catch (error) {
      this.log('error', `保存 Swarm IT 历史失败：${errorMessage(error)}`, errorInfo(error))
    }
  }

  // -------------------------------------------------------------------------
  // Root Agent tracking and marker detection
  // -------------------------------------------------------------------------

  trackAgent(agent) {
    if (!agent || typeof agent.id !== 'string') return
    if (isSubagentSession(agent.session)) return
    this.rootAgents.set(agent.id, agent)
    this.detection.trackAgent(agent)
  }

  untrackAgent(agent) {
    if (!agent || typeof agent.id !== 'string') return
    this.detection.untrackAgent(agent)
    if (!this.rootAgents.has(agent.id)) return
    this.rootAgents.delete(agent.id)
    if (!this.disposing) this.onRootAgentDisposed(agent.id)
  }

  /**
   * The root Agent is really gone (session archived, host shutting down, ...):
   * its native subagent tree can no longer dispatch, so stop a live run there.
   * Unlike a conversation switch this is terminal for the run, but finished
   * history and the last state stay in memory for the conversation record.
   */
  onRootAgentDisposed(sessionId) {
    const record = this.sessions.get(sessionId)
    if (!record) return
    this.flushProgressCache(sessionId)
    if (record.swarm && !FINISHED_STATUSES.has(record.swarm.state.status)) {
      try {
        record.swarm.forceStop('该对话的代理已关闭，Swarm 已终止', {
          status: 'cancelled',
          archive: true,
          summary: false,
        })
      } catch (error) {
        this.log('error', `终止已关闭对话的 Swarm 时异常：${errorMessage(error)}`, errorInfo(error))
      }
    }
    record.pending = null
    record.nativeLimit = null
    if (record.listeners.size === 0 && !record.swarm && !record.pending && record.history.length === 0) {
      this.sessions.delete(sessionId)
      return
    }
    this.notify(sessionId)
  }

  shouldScanForMarker(sessionId) {
    if (this.disposing) return false
    if (!this.autoSuggest) return false
    const record = this.sessions.get(sessionId)
    if (record?.pending) return false
    if (record?.swarm && !FINISHED_STATUSES.has(record.swarm.state.status)) return false
    return true
  }

  onMarkerDetected(sessionId) {
    if (this.disposing) return
    if (!this.shouldScanForMarker(sessionId)) return
    const agent = this.rootAgents.get(sessionId) || this.ctx.agents.get(sessionId)
    if (!agent) return
    const taskText = latestHumanTask(agent.session).trim()
    if (!taskText) {
      this.debugLog(null, 'warning', '检测到 Swarm 标记但找不到当前用户任务，已忽略', { sessionId })
      return
    }
    const record = this.getOrCreate(sessionId)
    if (record.pending) return
    record.pending = {
      id: randomUUID(),
      createdAt: Date.now(),
      taskText,
      source: 'auto',
      estimates: estimateTierCosts(taskText, this.config),
    }
    this.debugLog(null, 'debug', '检测到 Swarm 标记，弹出档位确认', {
      sessionId,
      taskChars: taskText.length,
      estimates: record.pending.estimates,
    })
    this.notify(sessionId)
  }

  /**
   * Manual smart invocation from the main conversation: explicit composer
   * draft first, otherwise the latest human message. This never sends a chat
   * message and never creates a second task input surface.
   */
  prepareFromConversation(sessionId, taskText) {
    if (this.disposing) throw new Error('Swarm IT 插件正在卸载')
    if (!isValidSessionId(sessionId)) throw new Error('无效的会话 ID')
    const existing = this.sessions.get(sessionId)
    if (existing?.swarm && !FINISHED_STATUSES.has(existing.swarm.state.status)) {
      throw new Error('当前对话已有活跃的 Swarm IT，请等待完成或先紧急停止')
    }
    if (existing?.pending) return pendingView(existing.pending)
    const agent = this.rootAgents.get(sessionId) || this.ctx.agents.get(sessionId)
    if (!agent) throw new Error('当前对话没有可用的主代理')
    const provided = typeof taskText === 'string' ? taskText.trim() : ''
    const resolved = provided || latestHumanTask(agent.session).trim()
    if (!resolved) throw new Error('主输入框和当前对话中都没有可用任务，请先在主输入框输入任务')
    if (resolved.length > this.config.maxTaskChars) {
      throw new Error(`任务过长（${resolved.length} 字符），上限为 ${this.config.maxTaskChars} 字符`)
    }
    // Create the record only after validation so rejected requests do not
    // leave empty session shells in the in-memory map.
    const record = this.getOrCreate(sessionId)
    record.pending = {
      id: randomUUID(),
      createdAt: Date.now(),
      taskText: resolved,
      source: provided ? 'draft' : 'conversation',
      estimates: estimateTierCosts(resolved, this.config),
    }
    this.debugLog(null, 'debug', '从主对话唤起 Swarm，弹出档位确认', {
      sessionId,
      source: record.pending.source,
      taskChars: resolved.length,
      estimates: record.pending.estimates,
    })
    this.notify(sessionId)
    return pendingView(record.pending)
  }

  onSessionEvent(session, event) {
    try {
      if (!session || !event || event.type !== 'user/message') return
      if (event.data?.source?.kind !== 'user') return
      const record = this.sessions.get(session.id)
      if (!record?.pending) return
      // A newer human message supersedes a stale chooser left on screen.
      if (event.time >= record.pending.createdAt) {
        record.pending = null
        this.notify(session.id)
      }
    } catch {
      // Detection bookkeeping must not affect the session log.
    }
  }

  tapLLMStream(options, next) {
    const source = next()
    try {
      // Compaction is a background summarization call on the same child
      // Session id. Its text is not worker output and its usage is not worker
      // tokens; do not fold it into live detail or the worker budget.
      if (options?.purpose === 'compaction') return source
      const sessionId = options?.sessionId
      if (typeof sessionId !== 'string') return source
      const worker = this.workerSessions.get(sessionId)
      const scan = worker ? null : this.detection.beginCall(sessionId)
      if (!worker && !scan) return source
      return this.tapIterable(worker, scan, source)
    } catch (error) {
      this.log('warning', `LLM 流观察器初始化异常（已忽略）：${errorMessage(error)}`, errorInfo(error))
      return source
    }
  }

  async *tapIterable(worker, scan, source) {
    for await (const chunk of source) {
      try {
        if (worker) {
          if (chunk?.type === 'usage') {
            const usage = normalizeUsage(chunk.usage)
            if (usage) worker.run.addWorkerUsage(worker.task, usage)
          } else if (worker.run.isCurrent()) {
            worker.run.onWorkerChunk(worker.task, worker.token, chunk)
          }
        } else if (scan && chunk?.type === 'text-delta') {
          this.detection.observeText(scan, chunk.text)
        }
      } catch (error) {
        // Swarm IT observation is passive. A plugin bug must never interrupt
        // the underlying agent or provider stream.
        this.debugLog(null, 'warning', 'LLM 流观察器异常（已忽略）', errorInfo(error))
      }
      yield chunk
    }
  }

  registerWorker(childId, run, task, token) {
    this.workerSessions.set(childId, { run, task, token })
  }

  unregisterWorker(childId) {
    this.workerSessions.delete(childId)
  }

  // -------------------------------------------------------------------------
  // Start, confirm, and mutation actions
  // -------------------------------------------------------------------------

  activeRecord(sessionId) {
    const record = this.sessions.get(sessionId)
    if (!record?.swarm) throw new Error('当前对话没有 Swarm IT 运行记录')
    return record
  }

  requireRun(sessionId, swarmId) {
    const record = this.activeRecord(sessionId)
    if (record.swarm.id !== swarmId) throw new Error('Swarm IT 记录已更新，请刷新面板')
    return record.swarm
  }

  setAutoSuggest(enabled) {
    this.autoSuggest = Boolean(enabled)
    for (const [sessionId, record] of this.sessions) {
      if (!this.autoSuggest && record.pending) {
        record.pending = null
      }
      this.notify(sessionId)
    }
    this.log('info', `自动识别询问已${this.autoSuggest ? '开启' : '关闭'}`)
  }

  setDebug(enabled) {
    this.debug = Boolean(enabled)
    this.log('info', `调试日志已${this.debug ? '开启' : '关闭'}`)
    for (const sessionId of this.sessions.keys()) this.notify(sessionId)
  }

  createRun(sessionId, { taskText, mode, validatorDesired, summaryMode, budgetLimit, stressTest = false }) {
    if (this.disposing) throw new Error('Swarm IT 插件正在卸载')
    if (!isValidSessionId(sessionId)) throw new Error('无效的会话 ID')
    if (!TIER_ORDER.includes(mode)) throw new Error('未知档位')
    const task = requiredString(taskText, '任务内容')
    if (task.length > this.config.maxTaskChars) {
      throw new Error(`任务过长（${task.length} 字符），上限为 ${this.config.maxTaskChars} 字符`)
    }
    const existing = this.sessions.get(sessionId)
    if (existing?.swarm && !FINISHED_STATUSES.has(existing.swarm.state.status)) {
      throw new Error('当前对话已有活跃的 Swarm IT，请等待完成或先紧急停止')
    }
    const agent = this.rootAgents.get(sessionId) || this.ctx.agents.get(sessionId)
    if (!agent) throw new Error('当前对话没有可用的主代理')
    const provider = this.ctx.subagents.getProvider(this.config.provider)
    if (!provider) throw new Error(`DSH 原生子代理 provider “${this.config.provider}” 不可用`)
    // Swarm IT pre-registers each random childId so it can tap the child's
    // llm/stream usage, and workers are prompted as fresh independent agents.
    // A fork provider contradicts both assumptions; external providers do not
    // honor a caller-chosen local childId. Keep the default spawn backend.
    if (provider.inheritsParentContext === true
      || provider.continuable === false
      || provider.capabilities?.depthLimit === false) {
      throw new Error('Swarm IT 需要独立的 in-process spawn 型子代理 provider；fork/外部后端会继承主对话，或不支持本地 childId 与深度约束')
    }
    const maxDepth = this.getMaxDepth()
    if (Number.isFinite(maxDepth) && maxDepth < 1) {
      throw new Error('DSH 原生子代理委派深度为 0；请先在 DSH 子代理设置中允许委派后再启动 Swarm IT')
    }
    const capacity = this.nativeCapacityFor(agent)
    if (!capacity) throw new Error('无法读取 DSH 原生子代理容量')
    const budget = budgetLimit === null || budgetLimit === undefined || budgetLimit === ''
      ? null
      : Number(budgetLimit)
    if (budget !== null && (!Number.isFinite(budget) || budget <= 0)) {
      throw new Error('预算上限必须是正数，或留空表示不限制')
    }
    this.flushProgressCache(sessionId)
    this.runCounter += 1
    const run = new SwarmRun(this, {
      id: `swarm-${Date.now().toString(36)}-${this.runCounter.toString(36)}-${randomUUID().slice(0, 8)}`,
      sessionId,
      rootAgent: agent,
      taskText: task,
      mode,
      validatorDesired: bool(validatorDesired, this.config.defaultXqcValidator),
      summaryMode: summaryMode === 'compensating' ? 'compensating' : 'strict',
      budgetLimit: budget,
      maxDepth,
      nativeLimit: capacity.limit,
      stressTest,
    })
    // Create the record only after every precondition passed; failed starts
    // must not leave empty session shells behind.
    const record = this.getOrCreate(sessionId)
    record.swarm = run
    record.pending = null
    record.nativeLimit = capacity.limit
    try {
      if (stressTest) run.beginStressTest()
      else run.begin()
    } catch (error) {
      record.swarm = null
      if (record.listeners.size === 0 && !record.pending && record.history.length === 0
        && this.sessions.get(sessionId) === record) {
        this.sessions.delete(sessionId)
      }
      throw error
    }
    this.notify(sessionId)
    return run
  }

  /**
   * Live, user-triggered 64-concurrency stress test. It skips the evaluation
   * LLM but uses the normal native-subagent scheduler and real models for all
   * workers. 72 tasks with an initial target of 64 exercise both the ceiling
   * and the queue. It deliberately defaults XQC pre-review off to avoid 72
   * extra model calls.
   */
  startStressTest(sessionId) {
    if (this.disposing) throw new Error('Swarm IT 插件正在卸载')
    if (!isValidSessionId(sessionId)) throw new Error('无效的会话 ID')
    const record = this.sessions.get(sessionId)
    if (record?.swarm && !FINISHED_STATUSES.has(record.swarm.state.status)) {
      throw new Error('当前对话已有活跃的 Swarm IT，请等待完成或先紧急停止')
    }
    if (record?.pending) throw new Error('当前有未处理的 Swarm IT 确认窗口，请先确认或取消')
    if (this.config.maxSubtasks < STRESS_TEST_TASK_COUNT) {
      throw new Error(`maxSubtasks 当前为 ${this.config.maxSubtasks}，不足以创建 ${STRESS_TEST_TASK_COUNT} 个压测任务`)
    }
    const agent = this.rootAgents.get(sessionId) || this.ctx.agents.get(sessionId)
    if (!agent) throw new Error('当前对话没有可用的主代理')
    const capacity = this.nativeCapacityFor(agent)
    if (!capacity) throw new Error('无法读取 DSH 原生子代理容量')
    const free = Math.max(0, capacity.limit - capacity.running)
    if (capacity.limit < STRESS_TEST_CONCURRENCY || free < STRESS_TEST_CONCURRENCY) {
      throw new Error(
        `当前原生子代理上限 ${capacity.limit}、运行中 ${capacity.running}、空闲 ${free}，不足以跑满 ${STRESS_TEST_CONCURRENCY} 并发。请等待其他子代理结束，并在 Plugins → Subagent 将并行上限设为至少 ${STRESS_TEST_CONCURRENCY}。`,
      )
    }
    const run = this.createRun(sessionId, {
      taskText: STRESS_TEST_TASK_TEXT,
      mode: 'xqc',
      validatorDesired: false,
      summaryMode: 'strict',
      budgetLimit: null,
      stressTest: true,
    })
    return {
      swarmId: run.id,
      taskCount: STRESS_TEST_TASK_COUNT,
      concurrency: STRESS_TEST_CONCURRENCY,
      nativeLimit: capacity.limit,
    }
  }

  startManual(sessionId, payload) {
    const mode = requiredString(payload.mode, '档位')
    const validatorDesired = bool(payload.xqcValidator, this.config.defaultXqcValidator)
    const summaryMode = payload.summaryMode === 'compensating' || payload.summaryMode === 'strict'
      ? payload.summaryMode
      : this.config.defaultSummaryMode
    const run = this.createRun(sessionId, {
      taskText: payload.task,
      mode,
      validatorDesired,
      summaryMode,
      budgetLimit: payload.budgetLimit,
    })
    return { swarmId: run.id }
  }

  confirmPending(sessionId, payload) {
    if (!isValidSessionId(sessionId)) throw new Error('无效的会话 ID')
    const record = this.sessions.get(sessionId)
    if (!record) throw new Error('确认窗口已失效，请重新触发或使用手动按钮')
    if (!record.pending) throw new Error('确认窗口已失效，请重新触发或使用手动按钮')
    if (payload.pendingId !== record.pending.id) throw new Error('确认窗口已更新，请重新确认')
    const mode = requiredString(payload.mode, '档位')
    const pending = record.pending
    const run = this.createRun(sessionId, {
      taskText: pending.taskText,
      mode,
      validatorDesired: bool(payload.xqcValidator, this.config.defaultXqcValidator),
      summaryMode: payload.summaryMode === 'compensating' || payload.summaryMode === 'strict'
        ? payload.summaryMode
        : this.config.defaultSummaryMode,
      budgetLimit: payload.budgetLimit,
    })
    return { swarmId: run.id }
  }

  cancelPending(sessionId, payload) {
    const record = this.sessions.get(sessionId)
    if (!record?.pending) return { canceled: false }
    if (payload.pendingId && payload.pendingId !== record.pending.id) throw new Error('确认窗口已更新')
    record.pending = null
    this.notify(sessionId)
    return { canceled: true }
  }

  // Conversation switching never clears the session record. A conversation's
  // run, pending confirmation, and history stay attached to that conversation
  // until the plugin unloads or the Host process ends.

  // -------------------------------------------------------------------------
  // Panel action dispatcher (HTTP/SSE entry point)
  // -------------------------------------------------------------------------

  async executeAction(payload) {
    if (this.disposing) throw new Error('Swarm IT 插件正在卸载')
    if (!isRecord(payload)) throw new Error('请求体必须是 JSON 对象')
    const action = requiredString(payload.action, 'action')
    if (action === 'setAutoSuggest') {
      this.setAutoSuggest(bool(payload.enabled, this.autoSuggest))
      return { autoSuggest: this.autoSuggest }
    }
    if (action === 'setDebug') {
      this.setDebug(bool(payload.enabled, this.debug))
      return { debug: this.debug }
    }
    const sessionId = requiredString(payload.sessionId, 'sessionId')
    if (!isValidSessionId(sessionId)) throw new Error('无效的会话 ID')
    // Any panel/user action invalidates short-lived progress reads, so a
    // follow-up progress query never reflects the pre-action topology.
    this.flushProgressCache(sessionId)
    if (action === 'leave') {
      // Deliberately a no-op observer detach. Older clients still send this on
      // a conversation switch; a switch must never stop a run or drop the
      // conversation's history. The run keeps going in the background and a
      // later subscriber receives a fresh snapshot from this session record.
      return { cleared: false, background: true }
    }
    if (action === 'start') return this.startManual(sessionId, payload)
    if (action === 'prepare') {
      return {
        pending: this.prepareFromConversation(
          sessionId,
          typeof payload.taskText === 'string' ? payload.taskText : undefined,
        ),
      }
    }
    if (action === 'stressTest') return this.startStressTest(sessionId)
    if (action === 'confirm') return this.confirmPending(sessionId, payload)
    if (action === 'cancelPending') return this.cancelPending(sessionId, payload)

    if (action === 'taskDetail') {
      const record = this.activeRecord(sessionId)
      if (record.swarm.id !== payload.swarmId) throw new Error('Swarm IT 记录已更新')
      const task = record.swarm.state.tasks.find((entry) => entry.id === payload.taskId)
      if (!task) throw new Error('找不到子任务')
      return { task: taskDetail(task) }
    }

    const run = this.requireRun(sessionId, requiredString(payload.swarmId, 'swarmId'))
    switch (action) {
      case 'emergencyStop':
        run.emergencyStop()
        return { stopped: true }
      case 'switchTier':
        run.switchTier(requiredString(payload.mode, 'mode'), payload.xqcValidator)
        return { mode: run.state.mode }
      case 'setValidator':
        run.setValidator(bool(payload.enabled))
        return { validatorEnabled: run.validatorActive() }
      case 'setBudget':
        run.setBudget(payload.budgetLimit === null || payload.budgetLimit === '' || payload.budgetLimit === undefined
          ? null
          : Number(payload.budgetLimit))
        return { budgetLimit: run.state.budgetLimit }
      case 'setSummaryMode':
        run.setSummaryMode(requiredString(payload.mode, 'mode'))
        return { summaryMode: run.state.summaryMode }
      case 'switchPlan':
        run.switchPlan(requiredString(payload.candidateId, 'candidateId'))
        return { selectedCandidateId: run.state.selectedCandidateId }
      case 'addTask':
        run.addTask(payload.task || {})
        return { tasks: run.state.tasks.length }
      case 'updateTask':
        run.updateTask(requiredString(payload.taskId, 'taskId'), payload.task || {})
        return { taskId: payload.taskId }
      case 'deleteTask':
        run.deleteTask(requiredString(payload.taskId, 'taskId'))
        return { tasks: run.state.tasks.length }
      case 'rerunTask':
        run.rerunTask(requiredString(payload.taskId, 'taskId'))
        return { taskId: payload.taskId }
      case 'wakeTask':
        run.wakeTask(requiredString(payload.taskId, 'taskId'))
        return { taskId: payload.taskId }
      case 'cancelTask':
        run.cancelTask(requiredString(payload.taskId, 'taskId'))
        return { taskId: payload.taskId }
      case 'setPreferredTier':
      case 'setXqcValidatorPreference':
        // Preferences are stored in browser localStorage; acknowledge without
        // touching Host schedule state.
        return { saved: true }
      default:
        throw new Error(`未知操作：${action}`)
    }
  }

  // -------------------------------------------------------------------------
  // Read-only progress surface for the main Agent's tool
  // -------------------------------------------------------------------------

  flushProgressCache(sessionId) {
    for (const [key, entry] of [...this.progressCache.entries()]) {
      if (entry.sessionId === sessionId) this.progressCache.delete(key)
    }
  }

  progressForTool(sessionId, args) {
    const action = args?.action === 'task_result' ? 'task_result' : 'progress'
    const taskId = typeof args?.taskId === 'string' ? args.taskId.trim() : ''
    if (action === 'task_result' && !taskId) throw new Error('task_result 操作需要 taskId')
    const record = this.sessions.get(sessionId)
    const run = record?.swarm || null
    const cacheKey = `${sessionId}:${run?.id || 'none'}:${action}:${taskId}`
    const now = Date.now()
    const cached = this.progressCache.get(cacheKey)
    if (cached && now - cached.at < PROGRESS_DEBOUNCE_MS) {
      return { ...JSON.parse(cached.json), debounced: true }
    }
    const base = {
      active: Boolean(run && !FINISHED_STATUSES.has(run.state.status)),
      status: run ? run.state.status : 'idle',
      mode: run ? run.state.mode : '',
      swarmId: run ? run.id : '',
      activeWorkers: run ? run.state.activeWorkers : 0,
      peakActive: run ? run.state.peakActive : 0,
      targetConcurrency: run ? run.state.targetConcurrency : 0,
      maxConcurrency: run ? run.state.effectiveCap : 0,
      validatorEnabled: run ? run.validatorActive() : false,
      validatorBroken: run ? Boolean(run.state.validatorBroken) : false,
      stressTest: run ? Boolean(run.state.stressTest) : false,
      counts: {
        queued: 0,
        running: 0,
        validating: 0,
        sleeping: 0,
        completed: 0,
        failed: 0,
        total: 0,
        active: 0,
      },
      tokens: { eval: 0, worker: 0, validator: 0, summary: 0, total: 0 },
      budgetLimit: 0,
      budgetHalted: false,
      alerts: [],
      completedTasks: [],
      summary: '',
      task: {
        id: '',
        title: '',
        status: '',
        result: '',
        error: '',
        attempts: 0,
        validationSummary: '',
      },
      message: '',
      debounced: false,
    }
    if (!run) {
      base.message = '当前对话没有 Swarm IT 记录'
      this.progressCache.set(cacheKey, { at: now, sessionId, json: JSON.stringify(base) })
      return base
    }
    for (const task of run.state.tasks) {
      if (task.status === 'queued') base.counts.queued += 1
      else if (task.status === 'running') base.counts.running += 1
      else if (task.status === 'validating') base.counts.validating += 1
      else if (task.status === 'sleeping') base.counts.sleeping += 1
      else if (task.status === 'completed') base.counts.completed += 1
      else if (task.status === 'failed') base.counts.failed += 1
    }
    base.counts.total = run.state.tasks.length
    base.counts.active = run.state.activeWorkers
    base.tokens = {
      eval: run.state.tokens.eval.total,
      worker: run.state.tokens.worker.total,
      validator: run.state.tokens.validator.total,
      summary: run.state.tokens.summary.total,
      total: run.state.tokens.total.total,
    }
    base.budgetLimit = run.state.budgetLimit ?? 0
    base.budgetHalted = Boolean(run.state.budgetHalted)
    base.alerts = run.state.alerts.map((alert) => `${alert.level.toUpperCase()}: ${alert.message}`)
    base.completedTasks = run.state.tasks
      .filter((task) => task.status === 'completed')
      .map((task) => ({
        id: task.id,
        title: task.title,
        brief: clip((task.result || '').replace(/\s+/g, ' ').trim(), 200),
      }))
    base.summary = run.state.summary ? clip(run.state.summary, 5000) : ''
    if (action === 'task_result') {
      const task = run.state.tasks.find((entry) => entry.id === taskId)
      if (!task) {
        base.message = `未找到子任务 ${taskId}`
      } else {
        const validation = task.validation
          ? `跑题=${task.validation.offTopic ? '是' : '否'}；幻觉风险=${task.validation.hallucinationRisk}；格式=${task.validation.formatOk ? '通过' : '有问题'}；冲突提示=${task.validation.conflictHints?.join('；') || '无'}`
          : (run.state.mode === 'xqc' && run.validatorActive() && !run.state.budgetHalted ? '尚未完成预审' : '无预审标注')
        base.task = {
          id: task.id,
          title: task.title,
          status: task.status,
          result: task.result ? clip(task.result, 30000) : '',
          error: task.error || '',
          attempts: task.attempts,
          validationSummary: validation,
        }
        base.message = task.status === 'completed'
          ? '以下是该已完成子任务的详细结果'
          : '该子任务当前尚未成功完成'
        base.summary = ''
      }
    } else {
      base.message = base.active
        ? 'Swarm IT 正在运行；进度查询不会停止、中断或重新调度它'
        : '当前对话没有活跃的 Swarm IT'
    }
    this.progressCache.set(cacheKey, { at: now, sessionId, json: JSON.stringify(base) })
    if (this.progressCache.size > 100) {
      const oldest = [...this.progressCache.keys()].slice(0, 20)
      for (const key of oldest) this.progressCache.delete(key)
    }
    return base
  }

  // -------------------------------------------------------------------------
  // Plugin unload
  // -------------------------------------------------------------------------

  dispose() {
    this.disposing = true
    for (const record of this.sessions.values()) {
      if (record.notifyTimer) clearTimeout(record.notifyTimer)
      record.notifyTimer = null
      if (record.swarm && !FINISHED_STATUSES.has(record.swarm.state.status)) {
        try {
          record.swarm.forceStop('Swarm IT 插件已卸载', { status: 'cancelled', archive: false, summary: false })
        } catch {
          // best effort
        }
      }
    }
    for (const record of this.sessions.values()) {
      if (record.notifyTimer) clearTimeout(record.notifyTimer)
      record.notifyTimer = null
      record.listeners.clear()
    }
    this.sessions.clear()
    this.rootAgents.clear()
    this.workerSessions.clear()
    this.progressCache.clear()
    this.detection.clear()
  }
}
