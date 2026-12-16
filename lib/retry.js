/**
 * Worker failure classification and retry policy.
 *
 *   - 429 / rate limit and connection timeouts: retry with a growing cooldown.
 *   - authentication / permission failures: fail immediately.
 *   - format / empty / semantically invalid results: at most ONE retry.
 *   - user cancellation or swarm shutdown: never retry.
 */

import { errorMessage, looksAborted } from './util.js'

const AUTH_RE = /\b401\b|\b403\b|unauthori[sz]ed|forbidden|authentication|permission denied|invalid api key|api key.*invalid|not authorized|ACCESS_DENIED/i
const RATE_RE = /\b429\b|rate[ _-]?limit|too many requests|quota exceeded|RATE_LIMIT/i
const TIMEOUT_RE = /\btimeout\b|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|socket hang up|connection (?:reset|closed|refused|error)|network error|fetch failed|\b502\b|\b503\b|\b504\b|\b529\b|overloaded/i

function collectFailureText({ error, diagnostic, stopReason }) {
  const parts = []
  if (error) {
    parts.push(errorMessage(error))
    if (typeof error === 'object') {
      if (error.code) parts.push(String(error.code))
      if (error.status) parts.push(String(error.status))
    }
  }
  if (typeof diagnostic === 'string') parts.push(diagnostic)
  if (typeof stopReason === 'string') parts.push(stopReason)
  return parts.join(' ')
}

export function authFailure(text) {
  return AUTH_RE.test(text)
}

/**
 * Classify one failed worker attempt. A successful worker is never passed here.
 * @returns {{kind:string,label:string,group:'rate'|'invalid'|'none',retryable:boolean,status?:number}}
 */
export function classifyFailure({ error, diagnostic, stopReason, timedOut = false, canceled = false, startFailure = false }) {
  if (canceled) return { kind: 'cancelled', label: '已取消', group: 'none', retryable: false }
  const text = collectFailureText({ error, diagnostic, stopReason })
  if (looksAborted(error) && !timedOut) {
    return { kind: 'cancelled', label: '请求已中止', group: 'none', retryable: false }
  }
  if (authFailure(text)) {
    return { kind: 'auth', label: '认证或权限错误', group: 'none', retryable: false }
  }
  if (timedOut) {
    return { kind: 'timeout', label: '请求超时', group: 'rate', retryable: true }
  }
  if (RATE_RE.test(text)) {
    return { kind: 'rate_limit', label: '429 限流', group: 'rate', retryable: true }
  }
  if (TIMEOUT_RE.test(text)) {
    return { kind: 'timeout', label: '连接超时/网络错误', group: 'rate', retryable: true }
  }
  if (startFailure) {
    return { kind: 'unknown', label: '子代理启动失败', group: 'invalid', retryable: true }
  }
  if (stopReason === 'max-tokens') {
    return { kind: 'invalid', label: '结果被 token 上限截断', group: 'invalid', retryable: true }
  }
  if (stopReason === 'refusal') {
    return { kind: 'invalid', label: '子代理拒绝或未给出有效结果', group: 'invalid', retryable: true }
  }
  if (stopReason === 'error') {
    return { kind: 'invalid', label: '子任务返回错误', group: 'invalid', retryable: true }
  }
  return { kind: 'invalid', label: '结果格式或语义无效', group: 'invalid', retryable: true }
}

/**
 * Decide whether another attempt is allowed. Callers update task.retryCounts
 * with the returned group/nextCount when they schedule a retry.
 */
export function planRetry(failure, retryCounts, config) {
  if (!failure.retryable || failure.group === 'none') return null
  const retry = config.retry
  const group = failure.group
  const current = Math.max(0, Number(retryCounts?.[group]) || 0)
  const maxRetries = group === 'rate' ? retry.rateMaxRetries : retry.invalidMaxRetries
  const nextCount = current + 1
  if (nextCount > maxRetries) return null

  let delayMs
  if (group === 'rate') {
    const base = retry.baseCooldownMs * (2 ** (nextCount - 1))
    const capped = Math.min(retry.maxCooldownMs, base)
    const jitter = retry.jitter > 0
      ? capped * (1 - retry.jitter + Math.random() * retry.jitter * 2)
      : capped
    delayMs = Math.max(100, Math.round(jitter))
  } else {
    delayMs = retry.invalidCooldownMs
  }
  return { group, nextCount, maxRetries, delayMs }
}

export function failureKindForOutcome(failure) {
  if (!failure) return 'success'
  if (failure.kind === 'cancelled') return 'cancelled'
  return failure.kind
}
