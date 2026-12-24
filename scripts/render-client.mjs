/**
 * Lightweight single-pass render smoke test for Swarm IT client components.
 *
 * No React installation is needed: the script exposes internal components from
 * an in-memory copy of client.js, provides a tiny hook dispatcher, and walks
 * returned element trees. Effects and event handlers do not run. This catches
 * undefined references and malformed render-time data access without claiming
 * to reproduce browser layout or interaction.
 */
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(process.argv[2] || '.')
const sourceFile = path.join(root, 'client.js')
let code = fs.readFileSync(sourceFile, 'utf8')
const exposeNames = [
  'ConfirmModal', 'StressTestCard', 'StatusCard', 'MetricsCard', 'AlertList', 'SummaryCard',
  'VirtualTaskList', 'TaskRow', 'TaskDetail', 'ValidationView', 'PlanTab', 'PlanEditor',
  'HistoryTab', 'PrefsTab', 'OutputTab', 'Drawer', 'RunTab', 'Overlay', 'SwarmButton',
  'RunControls', 'AttentionStrip', 'ArtifactsRail', 'LiveAgents', 'ActivityStream',
  'HealthFold', 'RunDockView', 'buildActivity', 'LiveRunDock',
]
const needle = /    return \{\n      inject: \[[^\]]*\],/
if (!needle.test(code)) throw new Error('client return marker not found')
code = code.replace(needle, (match) => match.replace('return {', `return {\n      __test: { ${exposeNames.join(', ')} },`))

let spec
const fakeWindow = {
  __ModuleLoader__: {
    load(value) {
      spec = value
    },
  },
}
new Function('window', code)(fakeWindow)
if (!spec) throw new Error('client module did not register')

let currentHooks = null
const fakeReact = {
  Fragment: Symbol.for('react.fragment'),
  createElement(type, props, ...children) {
    return {
      type,
      props: {
        ...(props || {}),
        ...(children.length > 0 ? { children: children.length === 1 ? children[0] : children } : {}),
      },
    }
  },
  useState(initial) {
    const index = currentHooks.index++
    if (!(index in currentHooks.slots)) {
      currentHooks.slots[index] = typeof initial === 'function' ? initial() : initial
    }
    return [currentHooks.slots[index], () => {}]
  },
  useEffect() {
    currentHooks.index += 1
  },
  useRef(initial) {
    const index = currentHooks.index++
    if (!(index in currentHooks.slots)) currentHooks.slots[index] = { current: initial }
    return currentHooks.slots[index]
  },
  useMemo(factory) {
    currentHooks.index += 1
    return factory()
  },
  useCallback(callback) {
    currentHooks.index += 1
    return callback
  },
  useSyncExternalStore(_subscribe, getSnapshot, getServerSnapshot) {
    currentHooks.index += 1
    return getServerSnapshot ? getServerSnapshot() : getSnapshot()
  },
}
const plugin = spec.factory((name) => {
  if (name === 'react') return fakeReact
  throw new Error(`unexpected require: ${name}`)
})
const components = plugin.__test

function walk(node, trail = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, trail)
    return
  }
  if (typeof node !== 'object' || !('type' in node)) return
  const { type, props } = node
  if (type === fakeReact.Fragment) {
    walk(props.children, trail)
    return
  }
  if (typeof type === 'function') {
    const label = type.name || 'anonymous'
    const previous = currentHooks
    currentHooks = { index: 0, slots: [] }
    let output
    try {
      output = type(props)
    } catch (error) {
      error.message = `${label}: ${error.message} (at ${trail.join(' > ')})`
      throw error
    } finally {
      currentHooks = previous
    }
    walk(output, [...trail, label])
    return
  }
  if (props && 'children' in props) walk(props.children, trail)
}

function render(name, props) {
  const component = components[name]
  if (typeof component !== 'function') throw new Error(`missing test component ${name}`)
  walk(fakeReact.createElement(component, props))
}

const t = (key) => key
const usage = (input = 100, output = 50) => ({
  input, output, cacheRead: 0, cacheWrite: 0, total: input + output,
})
const validation = {
  offTopic: false,
  offTopicNote: '',
  hallucinationRisk: 'medium',
  hallucinationNotes: ['关键数字缺少来源'],
  formatOk: true,
  formatNotes: [],
  conflictHints: ['与任务二的结论可能不一致'],
  overall: '建议人工核对关键数字。',
  confidence: 0.78,
  reviewedAt: Date.now(),
}
const taskBase = {
  estimatedTokens: 500,
  dependsOn: [],
  attempts: 1,
  canceled: false,
  cancelRequested: false,
  error: null,
  errorKind: null,
  sleep: null,
  retryCounts: { rate: 0, invalid: 0 },
  attemptsExhausted: false,
  validation: null,
  hasResult: false,
  brief: '',
  resultChars: 0,
  streamTruncated: false,
  tokens: usage(10, 20),
  startedAt: Date.now() - 5000,
  finishedAt: null,
  isProbe: false,
}
const tasks = [
  {
    ...taskBase, id: 'balanced-1', title: '分析现有方案', status: 'running', phase: 'generating',
  },
  {
    ...taskBase, id: 'balanced-2', title: '收集证据', status: 'sleeping', phase: 'sleeping',
    sleep: { reason: '429 限流', kind: 'rate_limit', retryAt: Date.now() + 17000, paused: false },
    retryCounts: { rate: 1, invalid: 0 },
  },
  {
    ...taskBase, id: 'balanced-3', title: '验证假设', status: 'completed', phase: 'done',
    validation, hasResult: true, brief: '已验证的完整结果摘要。', resultChars: 210,
    error: null, finishedAt: Date.now() - 1000, validation,
  },
  {
    ...taskBase, id: 'balanced-4', title: '失败任务示例', status: 'failed', phase: 'failed',
    error: '连接超时/网络错误：socket hang up', errorKind: 'timeout', attemptsExhausted: true,
    finishedAt: Date.now() - 2000,
  },
  {
    ...taskBase, id: 'balanced-5', title: '等待依赖', status: 'queued', phase: 'queued',
    dependsOn: ['balanced-1'], estimatedTokens: 400,
  },
]
const subtasks = tasks.map((task) => ({
  id: task.id, title: task.title, description: `完成 ${task.title} 的详细说明`,
  estimatedTokens: task.estimatedTokens, dependsOn: task.dependsOn,
}))
const scores = (cost, parallel, risk) => ({
  cost, parallel, risk, total: cost * 0.30 + parallel * 0.40 + risk * 0.30, degraded: false,
})
const candidates = [
  {
    id: 'conservative', kind: 'conservative', title: '保守方案', summary: '较少的粗粒度子任务',
    estimatedTotalTokens: 5000, effectiveCostTokens: 5000, planCostTokens: 1000,
    dependencyNotes: '主要顺序执行', recommendedConcurrency: 2,
    quality: { boundaryClarity: 80, mergeRisk: 25 }, scores: scores(100, 32.5, 78),
    selected: false, degraded: false, edited: false,
    subtasks: [{ id: 'conservative-1', title: '粗任务一', description: '说明一', estimatedTokens: 500, dependsOn: [] }],
  },
  {
    id: 'balanced', kind: 'balanced', title: '均衡方案', summary: '并行收益与成本平衡',
    estimatedTotalTokens: 6200, effectiveCostTokens: 6200, planCostTokens: 1600,
    dependencyNotes: '任务 5 依赖任务 1', recommendedConcurrency: 4,
    quality: { boundaryClarity: 88, mergeRisk: 30 }, scores: scores(86, 72, 82),
    selected: true, degraded: false, edited: false, subtasks,
  },
  {
    id: 'fine', kind: 'fine', title: '偏细方案', summary: '更多独立子任务',
    estimatedTotalTokens: 8500, effectiveCostTokens: 8500, planCostTokens: 2400,
    dependencyNotes: '任务之间基本独立', recommendedConcurrency: 6,
    quality: { boundaryClarity: 75, mergeRisk: 45 }, scores: scores(63, 94, 68),
    selected: false, degraded: false, edited: false, subtasks,
  },
]
const counts = {
  queued: 1, running: 1, validating: 0, sleeping: 1, completed: 1, failed: 1,
  total: 5, active: 1, settled: 2, canceled: 0,
}
const tokens = {
  eval: usage(100, 40),
  worker: usage(500, 300),
  validator: usage(60, 30),
  summary: usage(20, 10),
  total: usage(680, 380),
}
const run = {
  id: 'swarm-test',
  status: 'running',
  mode: 'xqc',
  cap: 64,
  nativeLimit: 8,
  effectiveCap: 8,
  targetConcurrency: 4,
  activeWorkers: 1,
  peakActive: 3,
  validatorAllowed: true,
  validatorDesired: true,
  validatorEnabled: true,
  validatorBroken: false,
  validatorUsed: true,
  summaryMode: 'strict',
  taskPreview: '请并行分析多个方案并给出完整对比。',
  taskChars: 200,
  createdAt: Date.now() - 20000,
  startedAt: Date.now() - 20000,
  evalFinishedAt: Date.now() - 15000,
  finishedAt: null,
  evaluating: false,
  degradedEvaluation: false,
  evalError: null,
  planEstimate: 6200,
  recommendedConcurrency: 4,
  initialConcurrency: 4,
  planEdited: false,
  budgetLimit: 20000,
  budgetHalted: false,
  budgetHaltAt: null,
  counts,
  tokens,
  metrics: {
    sampledAt: Date.now(), heapUsed: 320 * 1048576, heapLimit: 2048 * 1048576, heapRatio: 0.16,
    eventLoopP99Ms: 21.4, memoryLevel: 'healthy', eventLoopLevel: 'healthy',
    errorLevel: 'caution', level: 'caution',
    errorStats: { total: 2, successes: 1, errors: 1, errorRate: 0.5, rate429: 0.5, counts: { rate_limit: 1, success: 1 }, windowMs: 60000, lastErrorAt: Date.now(), sampledAt: Date.now() },
  },
  streamingPaused: false,
  circuitBreaker: { state: 'closed', cooldownMs: 30000, consecutiveOpens: 0, openedAt: null, until: null },
  alerts: [
    { code: 'eval-degraded', level: 'warning', message: '拆分评估降级示例。', at: Date.now() },
  ],
  candidates,
  selectedCandidateId: 'balanced',
  selectedPlan: 'balanced',
  selectedReason: '加权总分最高（示例理由）。',
  tasks,
  summary: '## 最终汇总\\n\\n这是独立区域中的汇总结果。',
  summaryAt: Date.now(),
  summaryError: null,
  summaryFallback: false,
  debugLogs: [
    { at: Date.now(), level: 'debug', message: '并发决策', detail: '{"targetBefore":2,"targetAfter":3}' },
    { at: Date.now(), level: 'warning', message: 'worker 失败', detail: '{"kind":"timeout"}' },
  ],
  validatorLimiter: { active: 1, queued: 0, max: 8 },
  staticFallback: false,
  terminated: false,
}
const snapshot = {
  version: 1,
  sessionId: 'session-1',
  serverTime: Date.now(),
  autoSuggest: true,
  debug: true,
  defaultTier: 'balance',
  defaultSummaryMode: 'strict',
  nativeSubagentLimit: 8,
  limits: { maxTaskChars: 100000, maxSubtasks: 128, historyLimit: 20, defaultXqcValidator: true },
  tiers: [
    { id: 'eco', cap: 8, streamEnabled: false, validatorAllowed: false, initialTarget: 4, initialCeiling: 8, planTarget: 4, metricsIntervalMs: 1500 },
    { id: 'balance', cap: 16, streamEnabled: false, validatorAllowed: false, initialTarget: 8, initialCeiling: 16, planTarget: 8, metricsIntervalMs: 1000 },
    { id: 'turbo', cap: 24, streamEnabled: true, validatorAllowed: false, initialTarget: 12, initialCeiling: 24, planTarget: 12, metricsIntervalMs: 750 },
    { id: 'xqc', cap: 64, streamEnabled: true, validatorAllowed: true, initialTarget: 16, initialCeiling: 32, planTarget: 32, metricsIntervalMs: 250 },
  ],
  pending: {
    id: 'pending-1',
    createdAt: Date.now(),
    taskPreview: '请并行分析这些方案并生成对比报告。',
    taskChars: 120,
    marker: 'MARKER',
    source: 'draft',
    estimates: {
      taskTokens: 900,
      tiers: {
        eco: 5000, balance: 8000, turbo: 10000,
        xqc: { off: 18000, on: 26000, count: 12 },
      },
    },
  },
  active: true,
  hasState: true,
  state: run,
  history: [{
    id: 'old-swarm', mode: 'balance', status: 'completed', peakActive: 6, totalTokens: 12345,
    failedTasks: [{ title: '失败示例', error: '超时' }], validatorEnabled: false, validatorUsed: false,
    validatorBroken: false, taskCount: 5, completedCount: 4, budgetHalted: false,
    degradedEvaluation: false, startedAt: Date.now() - 100000, finishedAt: Date.now() - 50000,
    summaryPreview: '上一轮的汇总摘要。',
  }],
}
const ui = {
  selectedTaskId: 'balanced-3',
  streams: {
    'balanced-1': { reasoning: '正在思考…', text: '中间输出片段', truncated: false, seq: 2, attempts: 1 },
  },
  detail: {
    ...tasks[2],
    description: '完成验证假设的详细说明',
    result: '这是 worker 的完整原始结果，包含结论、依据和限制。',
    resultTruncated: false,
  },
  detailLoading: false,
  detailError: null,
}
const caps = { eco: 8, balance: 16, turbo: 24, xqc: 64 }
const activityEvents = components.buildActivity(t, run)
const taskById = new Map(tasks.map((task) => [task.id, task]))
const runningSnapshot = {
  ...snapshot,
  state: {
    ...run,
    summary: null,
    status: 'running',
    finishedAt: null,
    summaryAt: null,
    counts: { ...counts, completed: 1, failed: 0, settled: 1 },
  },
}

const checks = [
  ['ConfirmModal', { t, snapshot, pending: snapshot.pending, prefs: { preferredTier: 'balance' } }],
  ['SwarmButton', {
    sessionId: 'session-1',
    t,
    useInput: (selector) => selector({ draft: '请并行分析这些方案并生成对比报告。' }),
    inputActions: { setDraft() {}, persistDraft() {} },
  }],
  ['StressTestCard', { t, nativeLimit: 64, disabled: false }],
  ['StatusCard', { t, snapshot, run }],
  ['RunControls', { t, run, open: true, onToggle() {} }],
  ['HealthFold', { t, run, open: true, onToggle() {} }],
  ['AttentionStrip', { t, run, taskById, onSelect() {} }],
  ['ArtifactsRail', { t, run, onOpenPlan() {}, onOpenOutput() {} }],
  ['LiveAgents', { t, run, tasks, now: Date.now(), ui, onSelect() {}, onShowAll() {} }],
  ['ActivityStream', { t, run, events: activityEvents, expanded: false, onToggle() {}, onSelect() {} }],
  ['MetricsCard', { t, run }],
  ['AlertList', { t, alerts: run.alerts }],
  ['SummaryCard', { t, run }],
  ['VirtualTaskList', { t, run, tasks, now: Date.now(), selectedTaskId: 'balanced-3' }],
  ['TaskRow', { t, run, task: tasks[0], now: Date.now(), top: 0, selected: false }],
  ['TaskDetail', { t, run, task: tasks[0], ui }],
  ['TaskDetail', { t, run, task: tasks[2], ui }],
  ['TaskDetail', { t, run, task: tasks[3], ui }],
  ['ValidationView', { t, run, task: tasks[2], annotation: validation, pending: false }],
  ['ValidationView', { t, run, task: tasks[2], annotation: null, pending: true }],
  ['PlanTab', { t, snapshot, ui }],
  ['PlanEditor', { t, editing: true, initial: { title: '标题', description: '说明', dependsOn: ['balanced-1'], estimatedTokens: 300 }, onSubmit: async () => true, onCancel: () => {} }],
  ['HistoryTab', { t, snapshot }],
  ['PrefsTab', { t, snapshot }],
  ['OutputTab', { t, snapshot, ui }],
  ['OutputTab', { t, snapshot: runningSnapshot, ui: { ...ui, selectedTaskId: 'balanced-1', detail: null } }],
  ['RunDockView', {
    t, snapshot, now: Date.now(), dismissedRunId: null, onOpen() {}, onDismiss() {},
  }],
  ['RunDockView', {
    t,
    snapshot: {
      ...snapshot,
      active: false,
      state: { ...run, status: 'completed', summary: '已完成', finishedAt: Date.now(), counts: { ...counts, queued: 0, running: 0, sleeping: 0, completed: 3, failed: 2, settled: 5 } },
    },
    now: Date.now(),
    dismissedRunId: null,
    onOpen() {},
    onDismiss() {},
  }],
  ['LiveRunDock', { session: { id: 'session-1' }, t }],
  ['Drawer', { t, state: { tab: 'run', connection: 'open', snapshot, ...ui }, snapshot }],
  ['Drawer', { t, state: { tab: 'output', connection: 'open', snapshot, ...ui }, snapshot }],
  ['RunTab', { t, snapshot, ui }],
  ['RunTab', { t, snapshot: { ...snapshot, state: null, active: false, hasState: false, pending: null }, ui: { ...ui, selectedTaskId: null, detail: null } }],
]

for (const [name, props] of checks) {
  render(name, props)
}
console.log(JSON.stringify({ rendered: checks.map(([name]) => name), count: checks.length }, null, 2))
