/**
 * Stability guard, sliding error windows, circuit breaker, and the small
 * concurrency limiter used by the XQC pre-review layer.
 *
 * Guard rules:
 *   - Memory and event-loop thresholds require consecutive samples. A single
 *     spike may raise "caution" but never freezes or shrinks the schedule.
 *   - Memory uses used heap / V8 heap limit, a more stable signal than
 *     heapTotal (which grows on demand).
 *   - Healthy means every sensor is in range and the error window is empty.
 */

import { monitorEventLoopDelay } from 'node:perf_hooks'
import v8 from 'node:v8'

const LEVELS = ['healthy', 'caution', 'alert', 'emergency']

export function maxLevel(...levels) {
  let result = 'healthy'
  for (const level of levels) {
    if (LEVELS.indexOf(level) > LEVELS.indexOf(result)) result = level
  }
  return result
}

/** Sliding counts of worker attempts and their failure classes. */
export class ErrorWindow {
  constructor(windowMs) {
    this.windowMs = windowMs
    this.entries = []
  }

  record(kind, now = Date.now()) {
    this.entries.push({ at: now, kind: kind || 'unknown' })
    this.prune(now)
  }

  prune(now = Date.now()) {
    const floor = now - this.windowMs
    while (this.entries.length > 0 && this.entries[0].at < floor) this.entries.shift()
  }

  clear() {
    this.entries.length = 0
  }

  stats(now = Date.now()) {
    this.prune(now)
    const counts = {}
    let successes = 0
    for (const entry of this.entries) {
      counts[entry.kind] = (counts[entry.kind] || 0) + 1
      if (entry.kind === 'success') successes += 1
    }
    const total = this.entries.length
    const errors = total - successes
    return {
      total,
      successes,
      errors,
      errorRate: total > 0 ? errors / total : 0,
      rate429: (counts.rate_limit || 0) / Math.max(1, total),
      counts,
      windowMs: this.windowMs,
      lastErrorAt: errors > 0 ? this.entries[this.entries.length - 1]?.at ?? null : null,
      sampledAt: now,
    }
  }
}

/**
 * Sliding-window circuit breaker. Triggers only from the closed state; the
 * scheduler owns the recovery timer and sends exactly one half-open probe.
 */
export class CircuitBreaker {
  constructor(config) {
    this.config = config
    this.state = 'closed'
    this.cooldownMs = config.cooldownMs
    this.until = 0
    this.openedAt = 0
    this.consecutiveOpens = 0
  }

  /** @returns {boolean} true when this call changed closed → open. */
  maybeOpen(stats, now = Date.now()) {
    if (this.state !== 'closed') return false
    if (stats.total < this.config.minAttempts || stats.errorRate < this.config.errorRate) return false
    this.cooldownMs = this.config.cooldownMs
    this.consecutiveOpens = 1
    this.open(now)
    return true
  }

  open(now = Date.now()) {
    this.state = 'open'
    this.openedAt = now
    this.until = now + this.cooldownMs
  }

  /** Called by the recovery timer; open → half-open. */
  reachHalfOpen(now = Date.now()) {
    if (this.state !== 'open') return false
    this.state = 'half-open'
    this.until = 0
    return true
  }

  probeSucceeded() {
    this.state = 'closed'
    this.cooldownMs = this.config.cooldownMs
    this.until = 0
    this.consecutiveOpens = 0
    this.openedAt = 0
  }

  /** A failed probe doubles the cooldown, bounded by maxCooldownMs. */
  probeFailed(now = Date.now()) {
    this.consecutiveOpens += 1
    this.cooldownMs = Math.min(this.config.maxCooldownMs, Math.max(this.config.cooldownMs, this.cooldownMs * 2))
    this.open(now)
  }

  snapshot() {
    return {
      state: this.state,
      cooldownMs: this.cooldownMs,
      consecutiveOpens: this.consecutiveOpens,
      openedAt: this.openedAt || null,
      until: this.until || null,
    }
  }
}

/** Heap, event-loop, and error-window guard for one Swarm run. */
export class StabilityGuard {
  constructor(config, mode) {
    this.config = config
    this.mode = mode
    this.memorySamples = []
    this.loopSamples = []
    this.errorWindow = new ErrorWindow(config.errorWindowMs)
    this.healthyStreak = 0
    this.sampleCount = 0
    this.last = {
      sampledAt: 0,
      heapUsed: 0,
      heapLimit: 1,
      heapRatio: 0,
      eventLoopP99Ms: 0,
      memoryLevel: 'healthy',
      eventLoopLevel: 'healthy',
      errorLevel: 'healthy',
      level: 'healthy',
      streamingPaused: false,
      errorStats: this.errorWindow.stats(0),
    }
    // Perf hooks histogram; resolution is in milliseconds.
    this.monitor = monitorEventLoopDelay({ resolution: 20 })
    try {
      this.monitor.enable()
    } catch {
      this.monitor = null
    }
  }

  recordOutcome(kind, now = Date.now()) {
    this.errorWindow.record(kind, now)
  }

  errorStats(now = Date.now()) {
    return this.errorWindow.stats(now)
  }

  static levelFromSamples(samples, soft, warn, critical) {
    const length = samples.length
    if (length === 0) return 'healthy'
    const latest = samples[length - 1]
    const previous = length >= 2 ? samples[length - 2] : undefined
    if (latest >= critical && previous !== undefined && previous >= critical) return 'emergency'
    if (latest >= warn && previous !== undefined && previous >= warn) return 'alert'
    if (latest >= soft) return 'caution'
    return 'healthy'
  }

  /**
   * Sample once, update levels/streak, and return a plain metrics record.
   * This method is intentionally synchronous; the scheduler wraps it in
   * try/catch so a guard fault degrades concurrency instead of ending a run.
   */
  sample(now = Date.now()) {
    const memory = process.memoryUsage()
    let heapLimit = memory.heapTotal || 1
    try {
      const heap = v8.getHeapStatistics()
      if (heap.heap_size_limit > 0) heapLimit = heap.heap_size_limit
    } catch {
      // Keep process.memoryUsage fallback.
    }
    let p99 = 0
    if (this.monitor) {
      try {
        const value = this.monitor.percentile(99)
        p99 = Number.isFinite(value) ? value / 1e6 : 0
        // monitorEventLoopDelay's histogram is cumulative. Reset after each
        // read so "consecutive samples" reflect two distinct intervals rather
        // than one long block counted twice.
        this.monitor.reset()
      } catch {
        p99 = 0
      }
    }
    const heapRatio = heapLimit > 0 ? memory.heapUsed / heapLimit : 0
    this.memorySamples.push(heapRatio)
    this.loopSamples.push(p99)
    if (this.memorySamples.length > 4) this.memorySamples.shift()
    if (this.loopSamples.length > 4) this.loopSamples.shift()
    this.sampleCount += 1

    const memoryLevel = StabilityGuard.levelFromSamples(
      this.memorySamples, this.config.memorySoftRatio, this.config.memoryWarnRatio, this.config.memoryCriticalRatio,
    )
    const eventLoopLevel = StabilityGuard.levelFromSamples(
      this.loopSamples, this.config.eventLoopSoftMs, this.config.eventLoopWarnMs, this.config.eventLoopCriticalMs,
    )
    const errorStats = this.errorWindow.stats(now)
    let errorLevel = 'healthy'
    if (errorStats.total >= this.config.autoScaleMinAttempts
      && (errorStats.errorRate >= this.config.autoScaleAlertErrorRate || errorStats.rate429 >= this.config.autoScaleAlertErrorRate)) {
      errorLevel = 'alert'
    } else if (errorStats.errors > 0) {
      errorLevel = 'caution'
    }
    const level = maxLevel(memoryLevel, eventLoopLevel, errorLevel)
    if (level === 'healthy') this.healthyStreak += 1
    else this.healthyStreak = 0
    const streamingPaused = eventLoopLevel === 'alert' || eventLoopLevel === 'emergency'
    this.last = {
      sampledAt: now,
      heapUsed: memory.heapUsed,
      heapLimit,
      heapRatio,
      eventLoopP99Ms: p99,
      memoryLevel,
      eventLoopLevel,
      errorLevel,
      level,
      streamingPaused,
      errorStats,
    }
    return this.last
  }

  latest() {
    return this.last
  }

  recoverySamplesNeeded() {
    return this.mode === 'xqc'
      ? this.config.xqcRecoveryHealthySamples
      : this.config.normalRecoveryHealthySamples
  }

  dispose() {
    if (!this.monitor) return
    try {
      this.monitor.disable()
    } catch {
      // ignore
    }
    this.monitor = null
  }
}

/** Abort-aware FIFO limiter used for XQC validator calls. */
export class ConcurrencyLimiter {
  constructor(max) {
    this.max = Math.max(1, max)
    this.active = 0
    this.queue = []
  }

  acquire(signal) {
    if (signal?.aborted) return Promise.reject(signal.reason ?? new Error('aborted'))
    if (this.active < this.max) {
      this.active += 1
      return Promise.resolve(this.makeRelease())
    }
    return new Promise((resolve, reject) => {
      const item = { resolve, reject, signal, onAbort: null }
      const cleanup = () => {
        if (item.signal) item.signal.removeEventListener('abort', item.onAbort)
      }
      item.onAbort = () => {
        const index = this.queue.indexOf(item)
        if (index >= 0) this.queue.splice(index, 1)
        cleanup()
        reject(item.signal.reason ?? new Error('aborted'))
      }
      if (signal) signal.addEventListener('abort', item.onAbort, { once: true })
      item.cleanup = cleanup
      item.resolveWrapped = () => {
        cleanup()
        resolve(this.makeRelease())
      }
      this.queue.push(item)
    })
  }

  makeRelease() {
    let released = false
    return () => {
      if (released) return
      released = true
      this.active = Math.max(0, this.active - 1)
      while (this.queue.length > 0 && this.active < this.max) {
        const next = this.queue.shift()
        if (next.signal?.aborted) {
          next.cleanup?.()
          continue
        }
        this.active += 1
        next.resolveWrapped()
      }
    }
  }

  snapshot() {
    return { active: this.active, queued: this.queue.length, max: this.max }
  }
}
