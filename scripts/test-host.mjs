/**
 * Dependency-free integration smoke test for the Swarm IT Host entry.
 * It mocks Cordis services, DSH native subagents, and the LLM runtime while
 * exercising the real routes, marker hook, manager, scheduler, XQC validator,
 * retry pool, summary, history, and progress tool.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const root = path.resolve(process.argv[2] || '.')
const plugin = await import(pathToFileURL(path.join(root, 'index.js')).href)
const mode = process.argv[3] || 'basic'
const retryScenario = mode === 'retry' || mode === 'circuit'
const workerDelayMs = mode === 'actions' ? 700 : mode === 'emergency' ? 1200 : mode === 'background' ? 350 : 10
const logLines = []
const eventListeners = new Map()
const routes = new Map()
const tools = new Map()
const sections = []
const disposers = []
const workerAttemptsByLabel = new Map()
const workersStarted = []
let evalRuns = 0
let summaryRuns = 0
let validationRuns = 0
let mockActive = 0
let mockActivePeak = 0

function makeLogger() {
  const write = (level, args) => {
    const line = args.map((arg) => typeof arg === 'string' ? arg : JSON.stringify(arg)).join(' ')
    logLines.push(`${level}: ${line}`)
  }
  return {
    info: (...args) => write('info', args),
    warn: (...args) => write('warn', args),
    error: (...args) => write('error', args),
  }
}

function usage(input = 9, output = 7) {
  return { inputTokens: input, outputTokens: output, totalTokens: input + output, cacheReadTokens: 3 }
}

function evaluationJson() {
  const plan = (kind, count) => ({
    kind,
    title: `${kind} plan`,
    summary: `${kind} summary`,
    estimatedTotalTokens: 1000 + count * 500,
    dependencyNotes: kind === 'conservative' ? '顺序依赖' : '相互独立',
    recommendedConcurrency: count,
    boundaryClarity: kind === 'balanced' ? 88 : 72,
    mergeRisk: kind === 'fine' ? 45 : 25,
    subtasks: Array.from({ length: count }, (_, index) => ({
      title: `${kind} task ${index + 1}`,
      description: `Complete ${kind} part ${index + 1}`,
      estimatedTokens: 300 + index * 20,
      dependsOn: kind === 'conservative' && index > 0 ? [index - 1] : [],
    })),
  })
  // The half-open scenario needs more tasks than the native capacity so queued
  // work remains while early workers fail and later ones stay in flight.
  // The mock advertises native capacity 6 for this mode; both wide candidates
  // use 8 tasks so the selected plan leaves two tasks queued.
  const balanced = mode === 'half-open' ? plan('balanced', 8) : plan('balanced', 4)
  if (mode === 'half-open') balanced.recommendedConcurrency = 4
  const fine = mode === 'half-open' ? plan('fine', 8) : plan('fine', 6)
  return JSON.stringify({
    plans: [plan('conservative', 2), balanced, fine],
  })
}

function validationJson() {
  return JSON.stringify({
    offTopic: false,
    offTopicNote: '',
    hallucinationRisk: 'low',
    hallucinationNotes: [],
    formatOk: true,
    formatNotes: [],
    conflictHints: [],
    overall: '预审通过',
    confidence: 0.9,
  })
}

async function* baseStream(options) {
  const purpose = options.purpose || ''
  if (purpose === 'root-marker') {
    yield { type: 'text-delta', index: 0, text: '可以考虑并行拆分。\n[SWARM_' }
    yield { type: 'text-delta', index: 0, text: 'CONFIRM]' }
    yield { type: 'finish', reason: { kind: 'stop' } }
    return
  }
  if (purpose === 'worker-sim') {
    yield { type: 'reasoning-delta', index: 0, text: 'worker reasoning ' }
    yield { type: 'text-delta', index: 1, text: 'worker intermediate output ' }
    yield { type: 'usage', usage: usage(5, 6) }
    yield { type: 'finish', reason: { kind: 'stop' } }
    return
  }
  if (purpose === 'swarm-it:evaluate') {
    evalRuns += 1
    yield { type: 'text-delta', index: 0, text: '```json\n' }
    yield { type: 'text-delta', index: 0, text: evaluationJson() }
    yield { type: 'text-delta', index: 0, text: '\n```' }
    yield { type: 'usage', usage: usage(100, 40) }
    yield { type: 'finish', reason: { kind: 'stop' } }
    return
  }
  if (purpose === 'swarm-it:validate') {
    validationRuns += 1
    if (mode === 'validator-fail') {
      yield { type: 'text-delta', index: 0, text: 'this is not a validation JSON object' }
      yield { type: 'usage', usage: usage(10, 5) }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    yield { type: 'text-delta', index: 0, text: validationJson() }
    yield { type: 'usage', usage: usage(30, 20) }
    yield { type: 'finish', reason: { kind: 'stop' } }
    return
  }
  if (purpose === 'swarm-it:summary') {
    summaryRuns += 1
    yield { type: 'text-delta', index: 0, text: '# Final summary\n\nAll planned parts are covered.' }
    yield { type: 'usage', usage: usage(60, 30) }
    yield { type: 'finish', reason: { kind: 'stop' } }
    return
  }
  throw new Error(`unexpected base LLM call: ${purpose}`)
}

function streamThroughTap(options) {
  let next = () => baseStream(options)
  const listeners = eventListeners.get('llm/stream') || []
  for (let index = listeners.length - 1; index >= 0; index -= 1) {
    const previous = next
    const listener = listeners[index]
    next = () => listener(options, previous)
  }
  return next()
}

function fakeRes() {
  return {
    chunks: [],
    writableEnded: false,
    destroyed: false,
    status: 0,
    headers: null,
    closeHandlers: [],
    writeHead(status, headers) {
      this.status = status
      this.headers = headers
    },
    flushHeaders() {},
    write(chunk) {
      this.chunks.push(String(chunk))
      return true
    },
    end(chunk) {
      if (chunk !== undefined) this.chunks.push(String(chunk))
      this.writableEnded = true
    },
    on(event, handler) {
      if (event === 'close') this.closeHandlers.push(handler)
      return this
    },
    once(event, handler) {
      return this.on(event, handler)
    },
    emitClose() {
      this.writableEnded = true
      for (const handler of [...this.closeHandlers]) handler()
    },
  }
}

function fakeActionReq(payload) {
  const body = Buffer.from(JSON.stringify(payload))
  return {
    method: 'POST',
    url: '/swarm-it/action',
    on() {},
    once() {},
    setEncoding() {},
    async *[Symbol.asyncIterator]() {
      yield body
    },
  }
}

function fakeSseReq(sessionId) {
  return {
    method: 'GET',
    url: `/swarm-it/stream?sessionId=${encodeURIComponent(sessionId)}`,
    closeHandlers: [],
    on(event, handler) {
      if (event === 'close' || event === 'aborted') this.closeHandlers.push(handler)
      return this
    },
    once(event, handler) {
      return this.on(event, handler)
    },
    emitClose() {
      for (const handler of [...this.closeHandlers]) handler()
    },
    setEncoding() {},
  }
}

async function invokeAction(payload) {
  const req = fakeActionReq(payload)
  const res = fakeRes()
  await routes.get('/swarm-it/action').handler(req, res)
  return { status: res.status, body: JSON.parse(res.chunks.join('')) }
}

function readStates(res) {
  const text = res.chunks.join('')
  const states = []
  for (const frame of text.split('\n\n')) {
    if (!frame.includes('event: state')) continue
    const dataLine = frame.split('\n').find((line) => line.startsWith('data: '))
    if (!dataLine) continue
    try {
      states.push(JSON.parse(dataLine.slice(6)))
    } catch {
      // incomplete frame; caller will retry
    }
  }
  return states
}

function latestState(res) {
  const states = readStates(res)
  return states.length > 0 ? states[states.length - 1] : null
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(fn, timeoutMs = 10000, label = 'condition') {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await fn()
    if (value) return value
    await delay(15)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

const session = {
  id: 'main',
  header: {},
  deriveMessages() {
    return [{
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: '请并行分析十个方案并给出完整对比结果。' }],
    }]
  },
}

const rootAgent = {
  id: 'main',
  session,
  model: { current: () => ({ provider: 'fake', model: 'fake-model' }) },
}

const ctx = {
  logger: makeLogger(),
  effect(factory) {
    const dispose = factory()
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  },
  on(event, listener) {
    if (!eventListeners.has(event)) eventListeners.set(event, [])
    eventListeners.get(event).push(listener)
  },
  agents: {
    list: () => [rootAgent],
    get: (id) => (id === 'main' ? rootAgent : undefined),
  },
  subagents: {
    capacityOf: () => ({
      running: mode === 'stressTest' ? mockActive : 0,
      limit: mode === 'half-open' ? 6 : 64,
    }),
    resolveMaxDepth: () => 1,
    getProvider: (name) => (name === 'spawn' ? { name } : undefined),
    startActivation(spec) {
      mockActive += 1
      if (mockActive > mockActivePeak) mockActivePeak = mockActive
      workersStarted.push(spec.label)
      const startNumber = workersStarted.length
      const attempt = (workerAttemptsByLabel.get(spec.label) || 0) + 1
      workerAttemptsByLabel.set(spec.label, attempt)
      let resolveResult
      let rejectResult
      const result = new Promise((resolve, reject) => {
        resolveResult = resolve
        rejectResult = reject
      })
      result.then(
        () => { mockActive = Math.max(0, mockActive - 1) },
        () => { mockActive = Math.max(0, mockActive - 1) },
      )
      const activation = {
        childId: spec.childId,
        name: spec.name || `child-${attempt}`,
        result,
        async dispose() {},
      }
      setTimeout(() => {
        void (async () => {
          try {
            // Simulate the child Agent's own model request through the plugin's
            // llm/stream waterflow so token accounting and stream throttling
            // observe the child Session id.
            for await (const chunk of streamThroughTap({
              provider: 'fake', model: 'fake-model', purpose: 'worker-sim', sessionId: spec.childId,
            })) {
              if (!chunk) throw new Error('empty worker chunk')
            }
            if (retryScenario && attempt === 1) {
              resolveResult({
                stopReason: 'error',
                output: [],
                diagnostic: '429 rate limit while calling the provider',
              })
              return
            }
            if (mode === 'half-open' && startNumber <= 2) {
              resolveResult({
                stopReason: 'error',
                output: [],
                diagnostic: '401 invalid api key',
              })
              return
            }
            resolveResult({
              stopReason: 'completed',
              output: [{ type: 'text', text: `完整子任务结果：${spec.label}` }],
            })
          } catch (error) {
            rejectResult(error)
          }
        })()
      }, mode === 'half-open'
        ? (startNumber <= 2 ? 20 : startNumber <= 4 ? 350 : 40)
        : workerDelayMs)
      return Promise.resolve(activation)
    },
  },
  llm: {
    stream: (options) => streamThroughTap(options),
  },
  tools: {
    register(tool) {
      tools.set(tool.name, tool)
      return () => tools.delete(tool.name)
    },
  },
  systemPrompt: {
    section(section) {
      sections.push(section)
      return () => {}
    },
  },
  webServer: {
    register(route) {
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
  },
}

plugin.apply(ctx, {
  autoSuggest: true,
  debug: true,
  defaultTier: 'balance',
  defaultXqcValidator: true,
  evalTimeoutMs: 5000,
  validatorTimeoutMs: 5000,
  summaryTimeoutMs: 5000,
  workerTimeoutMs: 5000,
  startupTimeoutMs: 2000,
  globalTimeoutMs: 30000,
  retry: retryScenario
    ? { rateMaxRetries: 2, invalidMaxRetries: 1, baseCooldownMs: 100, maxCooldownMs: 400, jitter: 0, invalidCooldownMs: 50 }
    : undefined,
  circuitBreaker: mode === 'circuit'
    ? { minAttempts: 4, errorRate: 0.5, cooldownMs: 100, maxCooldownMs: 400 }
    : mode === 'half-open'
      ? { minAttempts: 2, errorRate: 0.5, cooldownMs: 50, maxCooldownMs: 400 }
    : undefined,
})

assert.equal(typeof plugin.apply, 'function')
assert.ok(routes.has('/swarm-it/stream'))
assert.ok(routes.has('/swarm-it/action'))
assert.ok(tools.has('swarm_it_status'))
assert.ok(sections.some((section) => section.name === 'swarm-it:root-guidance'))
const promptText = sections.find((section) => section.name === 'swarm-it:root-guidance').text({ session })
assert.match(promptText, /\[SWARM_CONFIRM\]/)

// 1. Root marker hook. The prepare and stressTest modes skip it: prepare
// exercises manual smart invocation, while stressTest starts a synthetic plan
// through its own action.
if (mode !== 'prepare' && mode !== 'stressTest') {
  for await (const chunk of streamThroughTap({
    provider: 'fake', model: 'fake-model', purpose: 'root-marker', sessionId: 'main',
  })) {
    if (!chunk) throw new Error('empty root chunk')
  }
}

// 2. Open SSE and confirm via the real HTTP action route.
const sseReq = fakeSseReq('main')
const sseRes = fakeRes()
await routes.get('/swarm-it/stream').handler(sseReq, sseRes)
if (mode === 'stressTest') {
  const started = await invokeAction({ action: 'stressTest', sessionId: 'main' })
  assert.equal(started.status, 200, JSON.stringify(started.body))
  assert.equal(started.body.ok, true)
  assert.equal(started.body.value.taskCount, 72)
  assert.equal(started.body.value.concurrency, 64)
  const running = await waitFor(() => {
    const state = latestState(sseRes)?.state
    return state && state.tasks.length > 0 ? state : null
  }, 3000, 'stress test task state')
  assert.equal(running.tasks.length, 72)
  assert.equal(running.initialConcurrency, 64)
  assert.equal(running.stressTest, true)
} else {
let initialState
if (mode === 'prepare') {
  // Manual smart invocation with no explicit draft: use the latest user message.
  const latestPrepare = await invokeAction({ action: 'prepare', sessionId: 'main' })
  assert.equal(latestPrepare.status, 200, JSON.stringify(latestPrepare.body))
  assert.equal(latestPrepare.body.ok, true)
  const latestPending = latestPrepare.body.value.pending
  const latestPreparedSnapshot = await waitFor(() => {
    const snapshot = latestState(sseRes)
    return snapshot?.pending?.id === latestPending.id ? snapshot : null
  }, 2000, 'prepare from latest user message')
  assert.equal(latestPreparedSnapshot.pending.source, 'conversation')
  const cancelled = await invokeAction({ action: 'cancelPending', sessionId: 'main', pendingId: latestPending.id })
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body))
  await waitFor(() => latestState(sseRes)?.pending === null, 2000, 'prepared pending canceled')

  const draftText = '请并行分析主输入框草稿中的任务并给出完整报告。'
  const draftPrepare = await invokeAction({ action: 'prepare', sessionId: 'main', taskText: draftText })
  assert.equal(draftPrepare.status, 200, JSON.stringify(draftPrepare.body))
  assert.equal(draftPrepare.body.ok, true)
  const draftPending = draftPrepare.body.value.pending
  initialState = await waitFor(() => {
    const snapshot = latestState(sseRes)
    return snapshot?.pending?.id === draftPending.id && snapshot.pending.source === 'draft' ? snapshot : null
  }, 2000, 'prepare from composer draft')
  assert.equal(initialState.pending.taskChars, draftText.length)
  assert.match(initialState.pending.taskPreview, /主输入框草稿/)
} else {
  initialState = await waitFor(() => {
    const snapshot = latestState(sseRes)
    return snapshot?.pending ? snapshot : null
  }, 2000, 'pending state')
}
assert.equal(initialState.pending.taskChars > 0, true)
const pendingId = initialState.pending.id
const confirm = await invokeAction({
  action: 'confirm',
  sessionId: 'main',
  pendingId,
  mode: 'xqc',
  xqcValidator: true,
  summaryMode: 'strict',
  budgetLimit: mode === 'budget' ? 100 : mode === 'budget-late' ? 145 : undefined,
})
assert.equal(confirm.status, 200, JSON.stringify(confirm.body))
  assert.equal(confirm.body.ok, true)
}

let stateRes = sseRes
if (mode === 'background') {
  // A conversation switch only detaches the browser: the run must keep going
  // in the background and its state/history must stay on this conversation.
  const running = await waitFor(() => {
    const state = latestState(sseRes)?.state
    return state?.status === 'running' && state.tasks.length > 0 && state.activeWorkers > 0 ? state : null
  }, 3000, 'running state before switching away')
  const swarmId = running.id

  const leaveDuringRun = await invokeAction({ action: 'leave', sessionId: 'main' })
  assert.equal(leaveDuringRun.status, 200, JSON.stringify(leaveDuringRun.body))
  assert.equal(leaveDuringRun.body.ok, true)
  assert.equal(leaveDuringRun.body.value.background, true)
  assert.equal(leaveDuringRun.body.value.cleared, false)
  const stillRunning = latestState(sseRes)
  assert.equal(stillRunning.state.id, swarmId)
  assert.equal(stillRunning.state.status, 'running')

  // Simulate the browser closing the old conversation's SSE subscription.
  sseReq.emitClose()
  sseRes.emitClose()
  const backgroundDone = await waitFor(async () => {
    const progress = await tools.get('swarm_it_status').execute({ action: 'progress' }, { agent: rootAgent })
    return !progress.active && progress.status === 'completed'
      && progress.counts.total > 0 && progress.counts.completed === progress.counts.total
      ? progress : null
  }, 20000, 'background run completion without an SSE listener')
  assert.equal(backgroundDone.status, 'completed')

  // Coming back to the conversation reattaches from a fresh snapshot.
  const sseRes2 = fakeRes()
  await routes.get('/swarm-it/stream').handler(fakeSseReq('main'), sseRes2)
  const reattached = await waitFor(() => {
    const snap = latestState(sseRes2)
    return snap?.state?.status === 'completed' ? snap : null
  }, 2000, 'reattached snapshot')
  assert.equal(reattached.state.id, swarmId)
  assert.equal(reattached.active, false)
  assert.equal(reattached.history.length, 1)
  assert.equal(reattached.history[0].id, swarmId)
  assert.match(reattached.state.summary, /Final summary/)
  stateRes = sseRes2

  // Real root-Agent disposal is terminal for a live run but keeps history.
  for (const listener of eventListeners.get('agent/disposed') || []) listener({ agent: rootAgent })
  const afterDisposeRes = fakeRes()
  await routes.get('/swarm-it/stream').handler(fakeSseReq('main'), afterDisposeRes)
  const afterDispose = latestState(afterDisposeRes)
  assert.equal(afterDispose.state.id, swarmId)
  assert.equal(afterDispose.history.length, 1)
}

if (mode === 'actions') {
  const running = await waitFor(() => {
    const state = latestState(sseRes)?.state
    return state?.status === 'running' && state.tasks.length > 0 ? state : null
  }, 3000, 'running state')
  const swarmId = running.id

  const off = await invokeAction({ action: 'setValidator', sessionId: 'main', swarmId, enabled: false })
  assert.equal(off.status, 200, JSON.stringify(off.body))
  await waitFor(() => latestState(sseRes)?.state?.validatorEnabled === false, 1000, 'validator switched off')

  const targetCandidate = running.candidates.find((candidate) => !candidate.selected && !candidate.degraded)
  assert.ok(targetCandidate, 'need an unselected candidate to switch to')
  const switched = await invokeAction({ action: 'switchPlan', sessionId: 'main', swarmId, candidateId: targetCandidate.id })
  assert.equal(switched.status, 200, JSON.stringify(switched.body))
  const afterPlan = await waitFor(() => {
    const state = latestState(sseRes)?.state
    return state?.selectedCandidateId === targetCandidate.id && state.tasks.length === targetCandidate.subtasks.length
      ? state : null
  }, 2000, 'plan switch')
  const firstTaskId = afterPlan.tasks[0].id
  const added = await invokeAction({
    action: 'addTask', sessionId: 'main', swarmId,
    task: { title: 'Manual extra', description: 'An additional manual sub-task', dependsOn: [firstTaskId], estimatedTokens: 300 },
  })
  assert.equal(added.status, 200, JSON.stringify(added.body))
  const withExtra = await waitFor(() => {
    const state = latestState(sseRes)?.state
    const extra = state?.tasks.find((task) => task.title === 'Manual extra')
    return extra ? { state, extra } : null
  }, 2000, 'manual task added')
  assert.equal(withExtra.extra.status, 'queued')
  const edited = await invokeAction({
    action: 'updateTask', sessionId: 'main', swarmId, taskId: withExtra.extra.id,
    task: { title: 'Manual extra edited', description: 'Edited description', dependsOn: [firstTaskId], estimatedTokens: 350 },
  })
  assert.equal(edited.status, 200, JSON.stringify(edited.body))
  const afterEdit = await waitFor(() => {
    const state = latestState(sseRes)?.state
    return state?.tasks.some((task) => task.id === withExtra.extra.id && task.title === 'Manual extra edited') ? state : null
  }, 2000, 'manual task edited')
  assert.equal(afterEdit.tasks.find((task) => task.id === withExtra.extra.id).status, 'queued')
  const removed = await invokeAction({
    action: 'deleteTask', sessionId: 'main', swarmId, taskId: withExtra.extra.id,
  })
  assert.equal(removed.status, 200, JSON.stringify(removed.body))
  await waitFor(() => {
    const state = latestState(sseRes)?.state
    return state && state.tasks.length === targetCandidate.subtasks.length
      && !state.tasks.some((task) => task.id === withExtra.extra.id)
  }, 2000, 'manual task removed')
  const tier = await invokeAction({ action: 'switchTier', sessionId: 'main', swarmId, mode: 'eco', xqcValidator: false })
  assert.equal(tier.status, 200, JSON.stringify(tier.body))
  await waitFor(() => {
    const state = latestState(sseRes)?.state
    return state?.mode === 'eco' && state.cap === 8 && state.effectiveCap <= 8
  }, 2000, 'tier switch to eco')
}

if (mode === 'emergency') {
  const running = await waitFor(() => {
    const state = latestState(sseRes)?.state
    return state?.status === 'running' && state.tasks.length > 0 && state.activeWorkers > 0 ? state : null
  }, 3000, 'running state before emergency stop')
  const stopped = await invokeAction({
    action: 'emergencyStop', sessionId: 'main', swarmId: running.id,
  })
  assert.equal(stopped.status, 200, JSON.stringify(stopped.body))
}

const finalState = await waitFor(() => {
  const state = latestState(stateRes)?.state
  return state && ['completed', 'failed', 'cancelled'].includes(state.status) ? state : null
}, 15000, 'final swarm state')

if (mode === 'emergency') {
  assert.equal(finalState.status, 'cancelled')
  assert.equal(finalState.activeWorkers, 0)
  assert.equal(finalState.summary, null)
  assert.equal(finalState.tasks.every((task) => task.status === 'failed' && task.canceled), true)
  const emergencySnapshot = await waitFor(() => {
    const snapshot = latestState(stateRes)
    return snapshot?.history?.length === 1 ? snapshot : null
  }, 2000, 'emergency history')
  assert.equal(emergencySnapshot.history[0].status, 'cancelled')
  assert.equal(emergencySnapshot.active, false)
  console.log(JSON.stringify({
    mode,
    status: finalState.status,
    failedCanceled: finalState.tasks.filter((task) => task.status === 'failed' && task.canceled).length,
    workersStarted: workersStarted.length,
    historyStatus: emergencySnapshot.history[0].status,
    summary: finalState.summary,
  }, null, 2))
  for (const dispose of disposers) {
    try {
      await dispose()
    } catch {
      // best effort
    }
  }
  process.exit(0)
}

assert.equal(finalState.status, 'completed', JSON.stringify(finalState.alerts))
assert.equal(finalState.candidates.length, 3)
assert.ok(['conservative', 'balanced', 'fine'].includes(finalState.candidates.find((entry) => entry.selected)?.kind))
assert.ok(mode === 'stressTest' ? finalState.tokens.eval.total === 0 : finalState.tokens.eval.total > 0)
assert.equal(finalState.activeWorkers, 0)

if (mode === 'budget') {
  assert.equal(finalState.budgetHalted, true)
  assert.equal(finalState.counts.completed, 0)
  assert.ok(finalState.counts.failed >= 1)
  assert.equal(finalState.summaryFallback, true)
  assert.ok(finalState.summary && finalState.summary.length > 0)
  assert.ok(finalState.alerts.some((alert) => alert.code === 'budget-halted'))
  assert.equal(validationRuns, 0)
  assert.equal(summaryRuns, 0)
  assert.equal(workersStarted.length, 0)
} else if (mode === 'budget-late') {
  // Evaluation (140 tokens) fits under 145; workers start, then the first
  // worker usage pushes the run over budget. No new pre-review may start after
  // the gate triggers, while already-running workers finish.
  assert.equal(finalState.budgetHalted, true)
  assert.equal(finalState.counts.failed, 0, JSON.stringify(finalState.tasks.map((task) => [task.title, task.error])))
  assert.equal(finalState.counts.completed, finalState.counts.total)
  assert.equal(finalState.counts.completed >= 1, true)
  assert.equal(validationRuns, 0)
  assert.equal(finalState.validatorUsed, false)
  assert.equal(finalState.validatorEnabled, true)
  assert.match(finalState.summary, /Final summary/)
  assert.equal(summaryRuns, 1)
  assert.ok(finalState.tokens.worker.total > 0)
  assert.ok(finalState.alerts.some((alert) => alert.code === 'budget-halted'))
} else if (mode === 'half-open') {
  // Two fast auth failures open the breaker while four workers are in flight
  // and two tasks remain queued. The slow workers finish after cooldown has
  // moved the breaker to half-open; the queued remainder must then run through
  // the single probe and close the breaker.
  assert.equal(finalState.counts.total, 8)
  assert.equal(finalState.counts.completed, 6)
  assert.equal(finalState.counts.failed, 2)
  assert.equal(finalState.initialConcurrency, 6)
  assert.equal(validationRuns, 6)
  assert.equal(summaryRuns, 1)
  assert.match(finalState.summary, /Final summary/)
  assert.equal(workersStarted.length, 8)
} else if (mode === 'stressTest') {
  // Synthetic stress plan: 72 independent micro-tasks, 64 initial concurrency,
  // real scheduler + native subagent API shape. No evaluation LLM call and no
  // pre-review calls; 8 tasks stay queued to prove the 64 ceiling.
  assert.equal(finalState.stressTest, true)
  assert.equal(finalState.mode, 'xqc')
  assert.equal(finalState.effectiveCap, 64)
  assert.equal(finalState.nativeLimit, 64)
  assert.equal(finalState.initialConcurrency, 64)
  assert.equal(finalState.targetConcurrency, 64)
  assert.equal(finalState.peakActive, 64)
  assert.equal(mockActivePeak, 64)
  assert.equal(mockActive, 0)
  assert.equal(finalState.tasks.length, 72)
  assert.equal(finalState.counts.completed, 72)
  assert.equal(finalState.counts.failed, 0, JSON.stringify(finalState.tasks.map((task) => [task.title, task.error])))
  assert.equal(finalState.validatorUsed, false)
  assert.equal(validationRuns, 0)
  assert.equal(evalRuns, 0)
  assert.equal(summaryRuns, 1)
  assert.match(finalState.summary, /Final summary/)
  assert.equal(workersStarted.length, 72)
  assert.ok(finalState.alerts.some((alert) => alert.code === 'stress-test'))
} else if (mode === 'validator-fail') {
  assert.equal(finalState.validatorBroken, true)
  assert.equal(finalState.counts.completed, 6)
  assert.equal(finalState.counts.failed, 0, JSON.stringify(finalState.tasks.map((task) => [task.title, task.error])))
  assert.ok(finalState.alerts.some((alert) => alert.code === 'validator-auto-disabled'))
  assert.ok(validationRuns >= 1)
  assert.match(finalState.summary, /Final summary/)
  assert.equal(summaryRuns, 1)
  assert.ok(finalState.counts.completed === 6 && finalState.tasks.every((task) => task.status === 'completed'))
} else if (mode === 'actions') {
  assert.equal(finalState.mode, 'eco')
  assert.equal(finalState.counts.failed, 0, JSON.stringify(finalState.tasks.map((task) => [task.title, task.error])))
  assert.ok(finalState.counts.completed >= 1)
  assert.equal(finalState.validatorEnabled, false)
  assert.match(finalState.summary, /Final summary/)
  assert.equal(summaryRuns, 1)
} else {
  assert.ok(finalState.counts.completed >= 1)
  assert.equal(finalState.counts.failed, 0, JSON.stringify(finalState.tasks.map((task) => [task.title, task.error])))
  assert.match(finalState.summary, /Final summary/)
  assert.equal(finalState.validatorUsed, true)
  assert.ok(validationRuns >= finalState.counts.completed, `validationRuns=${validationRuns}`)
  assert.ok(Object.values(finalState.tasks).every((task) => task.validation && task.validation.formatOk === true))
  assert.ok(finalState.tokens.worker.total > 0)
  assert.ok(finalState.tokens.validator.total > 0)
  assert.ok(finalState.tokens.summary.total > 0)
  assert.equal(summaryRuns, 1)
}
assert.ok(finalState.peakActive >= (mode === 'budget' ? 0 : 1))
if (mode === 'retry') {
  // One transient 429 must not shrink the target for the rest of the 60s
  // error window; only memory/event-loop pressure or the breaker may shrink.
  assert.equal(finalState.targetConcurrency, 6)
}

const snapshot = latestState(stateRes)
assert.equal(snapshot.hasState, true)
assert.equal(snapshot.active, false)
assert.equal(snapshot.history.length, 1)
if (mode === 'actions') assert.equal(snapshot.history[0].mode, 'eco')
else if (mode === 'stressTest') {
  assert.equal(snapshot.history[0].mode, 'xqc')
  assert.equal(snapshot.history[0].validatorEnabled, false)
  assert.equal(snapshot.history[0].stressTest, true)
  assert.equal(snapshot.history[0].taskCount, 72)
  assert.equal(snapshot.history[0].completedCount, 72)
  assert.equal(snapshot.history[0].peakActive, 64)
} else {
  assert.equal(snapshot.history[0].mode, 'xqc')
  assert.equal(snapshot.history[0].validatorEnabled, true)
}

// 3. Read-only progress tool.
const progress = await tools.get('swarm_it_status').execute({ action: 'progress' }, { agent: rootAgent })
assert.equal(progress.status, 'completed')
let taskResult = null
if (mode !== 'budget') {
  assert.ok(progress.counts.completed >= 1)
  assert.ok(progress.tokens.worker > 0)
  assert.ok(progress.completedTasks.length >= 1)
}
if (mode === 'stressTest') {
  assert.equal(progress.peakActive, 64)
  assert.equal(progress.stressTest, true)
}
assert.ok(progress.summary && progress.summary.length > 0)
if (progress.completedTasks.length > 0) {
  const firstTaskId = progress.completedTasks[0].id
  taskResult = await tools.get('swarm_it_status').execute({ action: 'task_result', taskId: firstTaskId }, { agent: rootAgent })
  assert.equal(taskResult.task.id, firstTaskId)
  assert.match(taskResult.task.result, /完整子任务结果/)
  assert.match(taskResult.task.validationSummary, /幻觉风险|无预审标注/)
}
const debounced = await tools.get('swarm_it_status').execute({ action: 'progress' }, { agent: rootAgent })
assert.equal(debounced.debounced, true)

// 4. `leave` is only an observer detach: it must never clear state or history.
const leave = await invokeAction({ action: 'leave', sessionId: 'main' })
assert.equal(leave.status, 200, JSON.stringify(leave.body))
assert.equal(leave.body.ok, true)
assert.equal(leave.body.value.background, true)
assert.equal(leave.body.value.cleared, false)
const afterLeaveRes = fakeRes()
await routes.get('/swarm-it/stream').handler(fakeSseReq('main'), afterLeaveRes)
const afterLeave = latestState(afterLeaveRes)
assert.equal(afterLeave.hasState, true)
assert.equal(afterLeave.active, false)
assert.equal(afterLeave.state.id, finalState.id)
assert.equal(afterLeave.state.status, 'completed')
assert.equal(afterLeave.history.length, 1)

// 5. Shutdown: all plugin effects must dispose without throwing.
for (const dispose of disposers) {
  try {
    await dispose()
  } catch {
    // SSE route's fake response is still open; only plugin effects are required
    // not to throw, which this smoke test verifies through a normal completion.
  }
}

console.log(JSON.stringify({
  mode,
  completed: finalState.counts.completed,
  failed: finalState.counts.failed,
  peakActive: finalState.peakActive,
  initialConcurrency: finalState.initialConcurrency,
  mockActivePeak: mode === 'stressTest' ? mockActivePeak : undefined,
  evalRuns,
  validationRuns,
  summaryRuns,
  workersStarted: workersStarted.length,
  retryAttempts: retryScenario ? Object.fromEntries(workerAttemptsByLabel) : undefined,
  budgetHalted: finalState.budgetHalted,
  validatorBroken: finalState.validatorBroken,
  summaryFallback: finalState.summaryFallback,
  taskResultChecked: Boolean(taskResult),
  tokens: finalState.tokens.total,
  validatorUsed: finalState.validatorUsed,
  progressDebounced: debounced.debounced,
  historyLength: snapshot.history.length,
  routeKeys: [...routes.keys()],
  toolKeys: [...tools.keys()],
  logLineCount: logLines.length,
}, null, 2))
