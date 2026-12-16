/** Config normalization for the untyped (no-build) JavaScript plugin entry. */

import { DEFAULT_CONFIG, TIER_ORDER } from './constants.js'

const SUMMARY_MODES = new Set(['strict', 'compensating'])

function asRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function asBool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

function asString(value, fallback, maxLength = 512) {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim().slice(0, maxLength) : fallback
}

function asNumber(value, fallback, min, max) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

function asInteger(value, fallback, min, max) {
  return Math.round(asNumber(value, fallback, min, max))
}

/**
 * Merge a row config over the plugin defaults and clamp every numeric value.
 * The plugin intentionally does not export a Config schema because it is a
 * dependency-free local bundle; all values are validated here at activation.
 *
 * @param {unknown} raw - config supplied by the Cordis row.
 * @returns normalized config.
 */
export function normalizeConfig(raw) {
  const source = asRecord(raw)
  const config = {
    autoSuggest: asBool(source.autoSuggest, DEFAULT_CONFIG.autoSuggest),
    defaultTier: TIER_ORDER.includes(source.defaultTier) ? source.defaultTier : DEFAULT_CONFIG.defaultTier,
    defaultXqcValidator: asBool(source.defaultXqcValidator, DEFAULT_CONFIG.defaultXqcValidator),
    defaultSummaryMode: SUMMARY_MODES.has(source.defaultSummaryMode) ? source.defaultSummaryMode : DEFAULT_CONFIG.defaultSummaryMode,
    provider: asString(source.provider, DEFAULT_CONFIG.provider, 80),
    debug: asBool(source.debug, DEFAULT_CONFIG.debug),

    maxTaskChars: asInteger(source.maxTaskChars, DEFAULT_CONFIG.maxTaskChars, 100, 500000),
    maxSubtasks: asInteger(source.maxSubtasks, DEFAULT_CONFIG.maxSubtasks, 1, 256),
    historyLimit: asInteger(source.historyLimit, DEFAULT_CONFIG.historyLimit, 0, 100),
    maxResultChars: asInteger(source.maxResultChars, DEFAULT_CONFIG.maxResultChars, 500, 200000),
    maxSubtaskChars: asInteger(source.maxSubtaskChars, DEFAULT_CONFIG.maxSubtaskChars, 200, 20000),
    streamDetailMaxChars: asInteger(source.streamDetailMaxChars, DEFAULT_CONFIG.streamDetailMaxChars, 500, 100000),
    maxSummaryInputChars: asInteger(source.maxSummaryInputChars, DEFAULT_CONFIG.maxSummaryInputChars, 4000, 400000),
    maxValidationResultChars: asInteger(source.maxValidationResultChars, DEFAULT_CONFIG.maxValidationResultChars, 500, 100000),
    maxValidationDigestChars: asInteger(source.maxValidationDigestChars, DEFAULT_CONFIG.maxValidationDigestChars, 0, 50000),
    debugLogLimit: asInteger(source.debugLogLimit, DEFAULT_CONFIG.debugLogLimit, 20, 500),

    workerTimeoutMs: asInteger(source.workerTimeoutMs, DEFAULT_CONFIG.workerTimeoutMs, 5000, 3600000),
    startupTimeoutMs: asInteger(source.startupTimeoutMs, DEFAULT_CONFIG.startupTimeoutMs, 1000, 600000),
    evalTimeoutMs: asInteger(source.evalTimeoutMs, DEFAULT_CONFIG.evalTimeoutMs, 5000, 600000),
    validatorTimeoutMs: asInteger(source.validatorTimeoutMs, DEFAULT_CONFIG.validatorTimeoutMs, 5000, 600000),
    summaryTimeoutMs: asInteger(source.summaryTimeoutMs, DEFAULT_CONFIG.summaryTimeoutMs, 5000, 600000),
    globalTimeoutMs: asInteger(source.globalTimeoutMs, DEFAULT_CONFIG.globalTimeoutMs, 10000, 86400000),

    evalMaxTokens: asInteger(source.evalMaxTokens, DEFAULT_CONFIG.evalMaxTokens, 512, 32000),
    validatorMaxTokens: asInteger(source.validatorMaxTokens, DEFAULT_CONFIG.validatorMaxTokens, 256, 16000),
    summaryMaxTokens: asInteger(source.summaryMaxTokens, DEFAULT_CONFIG.summaryMaxTokens, 512, 32000),

    memorySoftRatio: asNumber(source.memorySoftRatio, DEFAULT_CONFIG.memorySoftRatio, 0.1, 0.99),
    memoryWarnRatio: asNumber(source.memoryWarnRatio, DEFAULT_CONFIG.memoryWarnRatio, 0.1, 0.99),
    memoryCriticalRatio: asNumber(source.memoryCriticalRatio, DEFAULT_CONFIG.memoryCriticalRatio, 0.1, 0.999),
    eventLoopSoftMs: asNumber(source.eventLoopSoftMs, DEFAULT_CONFIG.eventLoopSoftMs, 5, 5000),
    eventLoopWarnMs: asNumber(source.eventLoopWarnMs, DEFAULT_CONFIG.eventLoopWarnMs, 10, 5000),
    eventLoopCriticalMs: asNumber(source.eventLoopCriticalMs, DEFAULT_CONFIG.eventLoopCriticalMs, 20, 10000),
    autoScaleMinAttempts: asInteger(source.autoScaleMinAttempts, DEFAULT_CONFIG.autoScaleMinAttempts, 1, 1000),
    autoScaleAlertErrorRate: asNumber(source.autoScaleAlertErrorRate, DEFAULT_CONFIG.autoScaleAlertErrorRate, 0.01, 1),
    normalRecoveryHealthySamples: asInteger(source.normalRecoveryHealthySamples, DEFAULT_CONFIG.normalRecoveryHealthySamples, 1, 10),
    xqcRecoveryHealthySamples: asInteger(source.xqcRecoveryHealthySamples, DEFAULT_CONFIG.xqcRecoveryHealthySamples, 1, 10),
    staticFallbackConcurrency: asInteger(source.staticFallbackConcurrency, DEFAULT_CONFIG.staticFallbackConcurrency, 1, 64),

    errorWindowMs: asInteger(source.errorWindowMs, DEFAULT_CONFIG.errorWindowMs, 5000, 600000),
    maxValidatorConcurrency: asInteger(source.maxValidatorConcurrency, DEFAULT_CONFIG.maxValidatorConcurrency, 1, 64),
    diagnosticsDir: asString(source.diagnosticsDir, DEFAULT_CONFIG.diagnosticsDir, 1000),
  }

  // Keep the guard ordering coherent even with hand-edited config.
  if (config.memoryWarnRatio >= config.memoryCriticalRatio) {
    config.memoryWarnRatio = Math.min(0.95, Math.max(0.2, config.memoryCriticalRatio - 0.08))
  }
  if (config.memorySoftRatio >= config.memoryWarnRatio) {
    config.memorySoftRatio = Math.max(0.1, config.memoryWarnRatio - 0.08)
  }
  if (config.eventLoopWarnMs >= config.eventLoopCriticalMs) {
    config.eventLoopWarnMs = Math.max(20, config.eventLoopCriticalMs - 20)
  }
  if (config.eventLoopSoftMs >= config.eventLoopWarnMs) {
    config.eventLoopSoftMs = Math.max(5, config.eventLoopWarnMs - 20)
  }
  if (config.startupTimeoutMs > config.workerTimeoutMs) {
    config.startupTimeoutMs = config.workerTimeoutMs
  }

  const breaker = asRecord(source.circuitBreaker)
  config.circuitBreaker = {
    minAttempts: asInteger(breaker.minAttempts, DEFAULT_CONFIG.circuitBreaker.minAttempts, 2, 100),
    errorRate: asNumber(breaker.errorRate, DEFAULT_CONFIG.circuitBreaker.errorRate, 0.05, 1),
    cooldownMs: asInteger(breaker.cooldownMs, DEFAULT_CONFIG.circuitBreaker.cooldownMs, 1000, 3600000),
    maxCooldownMs: asInteger(breaker.maxCooldownMs, DEFAULT_CONFIG.circuitBreaker.maxCooldownMs, 1000, 86400000),
  }
  if (config.circuitBreaker.maxCooldownMs < config.circuitBreaker.cooldownMs) {
    config.circuitBreaker.maxCooldownMs = config.circuitBreaker.cooldownMs
  }

  const retry = asRecord(source.retry)
  config.retry = {
    rateMaxRetries: asInteger(retry.rateMaxRetries, DEFAULT_CONFIG.retry.rateMaxRetries, 0, 20),
    invalidMaxRetries: asInteger(retry.invalidMaxRetries, DEFAULT_CONFIG.retry.invalidMaxRetries, 0, 10),
    baseCooldownMs: asInteger(retry.baseCooldownMs, DEFAULT_CONFIG.retry.baseCooldownMs, 100, 600000),
    maxCooldownMs: asInteger(retry.maxCooldownMs, DEFAULT_CONFIG.retry.maxCooldownMs, 100, 3600000),
    jitter: asNumber(retry.jitter, DEFAULT_CONFIG.retry.jitter, 0, 0.8),
    invalidCooldownMs: asInteger(retry.invalidCooldownMs, DEFAULT_CONFIG.retry.invalidCooldownMs, 0, 600000),
  }
  if (config.retry.maxCooldownMs < config.retry.baseCooldownMs) {
    config.retry.maxCooldownMs = config.retry.baseCooldownMs
  }

  return config
}

export { SUMMARY_MODES }
