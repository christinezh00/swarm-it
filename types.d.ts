/**
 * Swarm IT public type definitions.
 *
 * These are documentation and integration types for the Host snapshot, the
 * panel action payloads, the persisted browser preferences, and the bundle
 * config. The runtime itself is plain ESM JavaScript.
 */

export type TierId = 'eco' | 'balance' | 'turbo' | 'xqc'
export type SummaryMode = 'strict' | 'compensating'
export type SwarmStatus = 'evaluating' | 'running' | 'summarizing' | 'completed' | 'cancelled' | 'failed'
export type TaskStatus = 'queued' | 'running' | 'validating' | 'sleeping' | 'completed' | 'failed'
export type TaskPhase = 'queued' | 'starting' | 'generating' | 'validating' | 'sleeping' | 'cancelling' | 'done' | 'failed'
export type PlanKind = 'conservative' | 'balanced' | 'fine'
export type ValidatorRisk = 'low' | 'medium' | 'high'
export type MetricLevel = 'healthy' | 'caution' | 'alert' | 'emergency'
export type CircuitState = 'closed' | 'open' | 'half-open'

export interface TokenUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  total: number
}

export interface TokenReport {
  eval: TokenUsage
  worker: TokenUsage
  validator: TokenUsage
  summary: TokenUsage
  total: TokenUsage
}

export interface SwarmItConfig {
  autoSuggest?: boolean
  defaultTier?: TierId
  defaultXqcValidator?: boolean
  defaultSummaryMode?: SummaryMode
  provider?: string
  debug?: boolean

  maxTaskChars?: number
  maxSubtasks?: number
  historyLimit?: number
  maxResultChars?: number
  maxSubtaskChars?: number
  streamDetailMaxChars?: number
  maxSummaryInputChars?: number
  maxValidationResultChars?: number
  maxValidationDigestChars?: number
  debugLogLimit?: number

  workerTimeoutMs?: number
  startupTimeoutMs?: number
  evalTimeoutMs?: number
  validatorTimeoutMs?: number
  summaryTimeoutMs?: number
  globalTimeoutMs?: number
  evalMaxTokens?: number
  validatorMaxTokens?: number
  summaryMaxTokens?: number

  memorySoftRatio?: number
  memoryWarnRatio?: number
  memoryCriticalRatio?: number
  eventLoopSoftMs?: number
  eventLoopWarnMs?: number
  eventLoopCriticalMs?: number
  autoScaleMinAttempts?: number
  autoScaleAlertErrorRate?: number
  normalRecoveryHealthySamples?: number
  xqcRecoveryHealthySamples?: number
  staticFallbackConcurrency?: number

  errorWindowMs?: number
  circuitBreaker?: Partial<{
    minAttempts: number
    errorRate: number
    cooldownMs: number
    maxCooldownMs: number
  }>
  retry?: Partial<{
    rateMaxRetries: number
    invalidMaxRetries: number
    baseCooldownMs: number
    maxCooldownMs: number
    jitter: number
    invalidCooldownMs: number
  }>
  maxValidatorConcurrency?: number
  diagnosticsDir?: string
}

export interface QualityEstimate {
  boundaryClarity: number
  mergeRisk: number
}

export interface PlanScores {
  cost: number | null
  parallel: number | null
  risk: number | null
  total: number | null
  degraded: boolean
}

export interface PlanSubtask {
  id: string
  title: string
  description: string
  estimatedTokens: number
  dependsOn: string[]
}

export interface CandidatePlan {
  id: string
  kind: PlanKind
  title: string
  summary: string
  estimatedTotalTokens: number
  effectiveCostTokens: number
  planCostTokens: number
  dependencyNotes: string
  recommendedConcurrency: number
  quality: QualityEstimate
  scores: PlanScores | null
  selected: boolean
  degraded: boolean
  edited: boolean
  subtasks: PlanSubtask[]
}

export interface ValidationAnnotation {
  offTopic: boolean
  offTopicNote: string
  hallucinationRisk: ValidatorRisk
  hallucinationNotes: string[]
  formatOk: boolean
  formatNotes: string[]
  conflictHints: string[]
  overall: string
  confidence: number
  reviewedAt: number
}

export interface TaskSnapshot {
  id: string
  title: string
  estimatedTokens: number
  dependsOn: string[]
  status: TaskStatus
  phase: TaskPhase | string
  attempts: number
  canceled: boolean
  cancelRequested: boolean
  error: string | null
  errorKind: string | null
  sleep: null | {
    reason: string
    kind: string | null
    retryAt: number | null
    paused: boolean
  }
  retryCounts: { rate?: number; invalid?: number }
  attemptsExhausted: boolean
  validation: ValidationAnnotation | null
  hasResult: boolean
  brief: string
  resultChars: number
  streamTruncated: boolean
  tokens: TokenUsage
  startedAt: number | null
  finishedAt: number | null
  isProbe: boolean
}

export interface TaskDetail extends TaskSnapshot {
  description: string
  result: string
  resultTruncated: boolean
}

export interface ErrorWindowStats {
  total: number
  successes: number
  errors: number
  errorRate: number
  rate429: number
  counts: Record<string, number>
  windowMs: number
  lastErrorAt: number | null
  sampledAt: number
}

export interface RuntimeMetrics {
  sampledAt: number | null
  heapUsed: number
  heapLimit: number
  heapRatio: number
  eventLoopP99Ms: number
  memoryLevel: MetricLevel
  eventLoopLevel: MetricLevel
  errorLevel: MetricLevel
  level: MetricLevel
  streamingPaused: boolean
  errorStats: ErrorWindowStats | null
}

export interface AlertEntry {
  code: string
  level: 'warning' | 'error'
  message: string
  at: number
}

export interface RunSnapshot {
  id: string
  status: SwarmStatus
  mode: TierId
  cap: number
  nativeLimit: number
  effectiveCap: number
  targetConcurrency: number
  activeWorkers: number
  peakActive: number
  validatorAllowed: boolean
  validatorDesired: boolean
  validatorEnabled: boolean
  validatorBroken: boolean
  validatorUsed: boolean
  summaryMode: SummaryMode
  taskPreview: string
  taskChars: number
  createdAt: number
  startedAt: number | null
  evalFinishedAt: number | null
  finishedAt: number | null
  evaluating: boolean
  degradedEvaluation: boolean
  stressTest?: boolean
  evalError: string | null
  planEstimate: number
  recommendedConcurrency: number
  initialConcurrency: number
  planEdited: boolean
  budgetLimit: number | null
  budgetHalted: boolean
  budgetHaltAt: number | null
  counts: {
    queued: number
    running: number
    validating: number
    sleeping: number
    completed: number
    failed: number
    total: number
    active: number
    settled: number
    canceled: number
  }
  tokens: TokenReport
  metrics: RuntimeMetrics
  streamingPaused: boolean
  circuitBreaker: {
    state: CircuitState
    cooldownMs: number
    consecutiveOpens: number
    openedAt: number | null
    until: number | null
  }
  alerts: AlertEntry[]
  candidates: CandidatePlan[]
  selectedCandidateId: string | null
  selectedPlan: string | null
  selectedReason: string
  tasks: TaskSnapshot[]
  summary: string | null
  summaryAt: number | null
  summaryError: string | null
  summaryFallback: boolean
  debugLogs: DebugLogEntry[]
  validatorLimiter: { active: number; queued: number; max: number } | null
  staticFallback: boolean
  terminated: boolean
}

export interface DebugLogEntry {
  at: number
  level: 'debug' | 'info' | 'warning' | 'error' | 'fatal'
  message: string
  detail: string
}

export interface PendingConfirmation {
  id: string
  createdAt: number
  taskPreview: string
  taskChars: number
  marker: string
  /** Where the manual smart invocation came from: composer draft or latest user message. */
  source?: 'auto' | 'draft' | 'conversation'
  estimates: {
    taskTokens: number
    tiers: {
      eco: number
      balance: number
      turbo: number
      xqc: { off: number; on: number; count: number }
    }
  }
}

export interface HistoryRecord {
  id: string
  mode: TierId
  status: SwarmStatus
  peakActive: number
  totalTokens: number
  failedTasks: Array<{ title: string; error: string }>
  validatorEnabled: boolean
  validatorUsed: boolean
  validatorBroken: boolean
  taskCount: number
  completedCount: number
  budgetHalted: boolean
  degradedEvaluation: boolean
  stressTest?: boolean
  startedAt: number | null
  finishedAt: number | null
  summaryPreview: string
}

export interface TierInfo {
  id: TierId
  cap: number
  streamEnabled: boolean
  validatorAllowed: boolean
  initialTarget: number
  initialCeiling: number
  planTarget: number
  metricsIntervalMs: number
}

export interface SessionSnapshot {
  version: 1
  sessionId: string
  serverTime: number
  autoSuggest: boolean
  debug: boolean
  defaultTier: TierId
  defaultSummaryMode: SummaryMode
  nativeSubagentLimit: number | null
  limits: {
    maxTaskChars: number
    maxSubtasks: number
    historyLimit: number
    defaultXqcValidator: boolean
  }
  tiers: TierInfo[]
  pending: PendingConfirmation | null
  active: boolean
  hasState: boolean
  state: RunSnapshot | null
  history: HistoryRecord[]
}

export interface TaskInput {
  title: string
  description: string
  dependsOn?: string[]
  estimatedTokens?: number
}

/** Valid browser action payloads for POST /swarm-it/action. */
export type SwarmAction =
  | { action: 'setAutoSuggest'; enabled: boolean }
  | { action: 'setDebug'; enabled: boolean }
  /** Observer detach only (old clients send this on a conversation switch). Never stops or clears a run. */
  | { action: 'leave'; sessionId: string }
  | {
    action: 'confirm'
    sessionId: string
    pendingId: string
    mode: TierId
    xqcValidator?: boolean
    summaryMode?: SummaryMode
    budgetLimit?: number | null
  }
  | { action: 'cancelPending'; sessionId: string; pendingId: string }
  | { action: 'prepare'; sessionId: string; taskText?: string }
  | { action: 'stressTest'; sessionId: string }
  | {
    action: 'start'
    sessionId: string
    task: string
    mode: TierId
    xqcValidator?: boolean
    summaryMode?: SummaryMode
    budgetLimit?: number | null
  }
  | { action: 'taskDetail'; sessionId: string; swarmId: string; taskId: string }
  | { action: 'emergencyStop'; sessionId: string; swarmId: string }
  | { action: 'switchTier'; sessionId: string; swarmId: string; mode: TierId; xqcValidator?: boolean }
  | { action: 'setValidator'; sessionId: string; swarmId: string; enabled: boolean }
  | { action: 'setBudget'; sessionId: string; swarmId: string; budgetLimit: number | null }
  | { action: 'setSummaryMode'; sessionId: string; swarmId: string; mode: SummaryMode }
  | { action: 'switchPlan'; sessionId: string; swarmId: string; candidateId: string }
  | { action: 'addTask'; sessionId: string; swarmId: string; task: TaskInput }
  | { action: 'updateTask'; sessionId: string; swarmId: string; taskId: string; task: TaskInput }
  | { action: 'deleteTask'; sessionId: string; swarmId: string; taskId: string }
  | { action: 'rerunTask'; sessionId: string; swarmId: string; taskId: string }
  | { action: 'wakeTask'; sessionId: string; swarmId: string; taskId: string }
  | { action: 'cancelTask'; sessionId: string; swarmId: string; taskId: string }
  | { action: 'setPreferredTier'; sessionId?: string; tier?: TierId }
  | { action: 'setXqcValidatorPreference'; sessionId?: string; enabled?: boolean }

/** Browser-local preferences, persisted in localStorage key `swarmIt.prefs.v1`. */
export interface SwarmPreferences {
  preferredTier?: TierId
  xqcValidator?: boolean
  autoSuggest?: boolean
  debug?: boolean
  summaryMode?: SummaryMode
}

export interface ProgressToolValue {
  active: boolean
  status: SwarmStatus | 'idle'
  mode: TierId | ''
  swarmId: string
  activeWorkers: number
  peakActive: number
  targetConcurrency: number
  maxConcurrency: number
  validatorEnabled: boolean
  validatorBroken: boolean
  stressTest: boolean
  counts: {
    queued: number
    running: number
    validating: number
    sleeping: number
    completed: number
    failed: number
    total: number
    active: number
  }
  tokens: { eval: number; worker: number; validator: number; summary: number; total: number }
  budgetLimit: number
  budgetHalted: boolean
  alerts: string[]
  completedTasks: Array<{ id: string; title: string; brief: string }>
  summary: string
  task: {
    id: string
    title: string
    status: string
    result: string
    error: string
    attempts: number
    validationSummary: string
  }
  message: string
  debounced: boolean
}

export interface SwarmItHostApi {
  /** Action route response envelope. */
  actionResult: { ok: true; value: unknown } | { ok: false; error: string }
  /** SSE frames sent on /swarm-it/stream. */
  sseEvent: { type: 'state'; data: SessionSnapshot } | { type: 'stream'; data: TaskStreamEvent }
}

export interface TaskStreamEvent {
  type: 'stream'
  swarmId: string
  taskId: string
  token: number
  channel: 'reasoning' | 'text'
  delta: string
  seq: number
  truncated: boolean
  mode: TierId
}
