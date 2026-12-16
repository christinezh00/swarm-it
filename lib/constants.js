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
export const PLUGIN_VERSION = '1.1.0'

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
    initialTarget: 2,
    weights: Object.freeze({ cost: 0.4, parallel: 0.35, risk: 0.25 }),
  }),
  balance: Object.freeze({
    id: 'balance',
    cap: 16,
    streamEnabled: false,
    streamIntervalMs: 0,
    validatorAllowed: false,
    metricsIntervalMs: 1000,
    initialTarget: 4,
    weights: Object.freeze({ cost: 0.4, parallel: 0.35, risk: 0.25 }),
  }),
  turbo: Object.freeze({
    id: 'turbo',
    cap: 24,
    streamEnabled: true,
    streamIntervalMs: 800,
    validatorAllowed: false,
    metricsIntervalMs: 750,
    initialTarget: 6,
    weights: Object.freeze({ cost: 0.4, parallel: 0.35, risk: 0.25 }),
  }),
  xqc: Object.freeze({
    id: 'xqc',
    cap: 64,
    streamEnabled: true,
    streamIntervalMs: 150,
    validatorAllowed: true,
    metricsIntervalMs: 250,
    initialTarget: 8,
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

/** Default weighted-scoring weights (Eco / Balance / Turbo). */
export const DEFAULT_SCORE_WEIGHTS = TIERS.balance.weights

/** Terminal swarm states. */
export const FINISHED_STATUSES = new Set(['completed', 'cancelled', 'failed'])

/** Task states that still need scheduler work. */
export const TERMINAL_TASK_STATUSES = new Set(['completed', 'failed'])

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
  evalTimeoutMs: 60000,
  validatorTimeoutMs: 45000,
  summaryTimeoutMs: 120000,
  globalTimeoutMs: 1800000,

  evalMaxTokens: 6000,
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
    rateMaxRetries: 3,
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
