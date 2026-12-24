/**
 * Swarm IT constants: tier definitions, defaults, and bounded runtime limits.
 *
 * The four tiers deliberately share ONE worker prompt, ONE reasoning standard,
 * and ONE result standard. Tiers differ only in:
 *   1. the instantaneous worker concurrency ceiling;
 *   2. how quickly the runtime controller may ramp toward that ceiling;
 *   3. how much live worker detail the Web UI receives;
 *   4. whether the XQC-only middle validation layer is available.
 */

export const PLUGIN_ID = 'swarm-it'
export const PLUGIN_VERSION = '1.4.0'

/** Marker emitted by the main agent to request the tier chooser. */
export const SWARM_MARKER = '[SWARM_CONFIRM]'

/** Ordered tier identifiers. */
export const TIER_ORDER = ['eco', 'balance', 'turbo', 'xqc']

/**
 * Tier policy table.
 *
 * `cap` is a hard instantaneous ceiling: no scheduler path, fallback, or
 * evaluation result may create a worker beyond it. There is intentionally no
 * lower bound; the runtime may float between zero and the ceiling, with a
 * minimal non-zero target only while dispatch is healthy and work remains.
 */
export const TIERS = Object.freeze({
  eco: Object.freeze({
    id: 'eco',
    cap: 8,
    streamEnabled: false,
    streamIntervalMs: 0,
    validatorAllowed: false,
    metricsIntervalMs: 1500,
    initialTarget: 4,
    initialCeiling: 8,
    planTarget: 4,
    weights: Object.freeze({ cost: 0.30, parallel: 0.40, risk: 0.30 }),
  }),
  balance: Object.freeze({
    id: 'balance',
    cap: 16,
    streamEnabled: false,
    streamIntervalMs: 0,
    validatorAllowed: false,
    metricsIntervalMs: 1000,
    initialTarget: 8,
    initialCeiling: 16,
    planTarget: 8,
    weights: Object.freeze({ cost: 0.30, parallel: 0.40, risk: 0.30 }),
  }),
  turbo: Object.freeze({
    id: 'turbo',
    cap: 24,
    streamEnabled: true,
    streamIntervalMs: 800,
    validatorAllowed: false,
    metricsIntervalMs: 750,
    initialTarget: 12,
    initialCeiling: 24,
    planTarget: 12,
    weights: Object.freeze({ cost: 0.30, parallel: 0.40, risk: 0.30 }),
  }),
  xqc: Object.freeze({
    id: 'xqc',
    cap: 64,
    streamEnabled: true,
    streamIntervalMs: 150,
    validatorAllowed: true,
    metricsIntervalMs: 250,
    // Widen to the plan's DAG width first; 16 is only the floor for narrow
    // plans. A wide XQC plan starts at its width up to 32, then ramps to 64
    // within a few hundred-millisecond samples; a cold 64-worker burst is
    // needlessly likely to trip provider rate limits and memory spikes.
    initialTarget: 16,
    initialCeiling: 32,
    planTarget: 32,
    // XQC weakens cost pressure in favour of parallel benefit and risk control.
    weights: Object.freeze({ cost: 0.15, parallel: 0.45, risk: 0.4 }),
  }),
})

/** The canonical three candidate split kinds. */
export const PLAN_KINDS = ['conservative', 'balanced', 'fine']

/**
 * Live concurrency stress test.
 *
 * The stress plan is synthetic and skips the evaluation LLM: 72 independent
 * micro-tasks start with an initial target of 64, so 64 real native workers can
 * run at once while 8 remain queued. The scheduler's hard XQC ceiling is still
 * exercised because the tier cap is 64.
 */
export const STRESS_TEST_TASK_COUNT = 72
export const STRESS_TEST_CONCURRENCY = 64
export const STRESS_TEST_TASK_TEXT = 'Swarm IT 真实 64 并发压力测试：72 个独立微任务，每个子代理只回复一行确认结果；不要调用工具，不要相互依赖，不要扩展任务范围。'

/** Terminal swarm states. */
export const FINISHED_STATUSES = new Set(['completed', 'cancelled', 'failed'])

/** Token categories reported independently by the panel. */
export const TOKEN_CATEGORIES = ['eval', 'worker', 'validator', 'summary']

/** Fixed prompt-overhead estimate used to price duplicated child context. */
export const WORKER_PROMPT_OVERHEAD_TOKENS = 1200
export const EVALUATION_OVERHEAD_TOKENS = 2200
export const SUMMARY_OVERHEAD_TOKENS = 2200

/**
 * User-configurable defaults (and the single source of truth for normalized
 * config). The Cordis row config is optional; `normalizeConfig` fills gaps.
 */
export const DEFAULT_CONFIG = Object.freeze({
  autoSuggest: true,
  defaultTier: 'balance',
  defaultXqcValidator: true,
  defaultSummaryMode: 'strict',
  provider: 'spawn',
  debug: false,

  maxTaskChars: 100000,
  maxSubtasks: 128,
  historyLimit: 20,
  maxResultChars: 30000,
  maxSubtaskChars: 4000,
  streamDetailMaxChars: 8000,
  maxSummaryInputChars: 60000,
  maxValidationResultChars: 12000,
  maxValidationDigestChars: 6000,
  debugLogLimit: 160,

  workerTimeoutMs: 300000,
  startupTimeoutMs: 60000,
  evalTimeoutMs: 120000,
  validatorTimeoutMs: 45000,
  summaryTimeoutMs: 120000,
  globalTimeoutMs: 1800000,

  // Three candidates for XQC can contain 16 + 32 + 64 = 112 subtasks; a 6k
  // output cap truncated that JSON and silently degraded to one task.
  evalMaxTokens: 16000,
  validatorMaxTokens: 2000,
  summaryMaxTokens: 6000,

  // Stability guard thresholds. Ratios refer to used heap / V8 heap limit.
  memorySoftRatio: 0.68,
  memoryWarnRatio: 0.78,
  memoryCriticalRatio: 0.9,
  eventLoopSoftMs: 40,
  eventLoopWarnMs: 80,
  eventLoopCriticalMs: 250,
  autoScaleMinAttempts: 6,
  autoScaleAlertErrorRate: 0.25,
  normalRecoveryHealthySamples: 2,
  xqcRecoveryHealthySamples: 1,
  staticFallbackConcurrency: 4,

  errorWindowMs: 60000,
  circuitBreaker: Object.freeze({
    minAttempts: 8,
    errorRate: 0.5,
    cooldownMs: 30000,
    maxCooldownMs: 300000,
  }),
  retry: Object.freeze({
    // DSH's native llm-retry already retries transient model failures inside
    // each worker step (provider default: up to 5 retries). This is only a
    // last-resort whole-activation retry after that budget is exhausted.
    rateMaxRetries: 1,
    invalidMaxRetries: 1,
    baseCooldownMs: 2000,
    maxCooldownMs: 60000,
    jitter: 0.2,
    invalidCooldownMs: 1000,
  }),
  maxValidatorConcurrency: 8,
  diagnosticsDir: '',
})

/** Alert codes used by the panel and debug log. */
export const ALERTS = Object.freeze({
  evalDegraded: 'eval-degraded',
  budgetHalted: 'budget-halted',
  validatorAutoDisabled: 'validator-auto-disabled',
  summaryDegraded: 'summary-degraded',
  staticDegraded: 'static-degraded',
  circuitOpen: 'circuit-open',
  circuitHalfOpen: 'circuit-half-open',
  globalTimeout: 'global-timeout',
  nativeCapacity: 'native-capacity',
})
