/**
 * Throttled worker-detail dispatcher.
 *
 * Turbo merges deltas at a larger minimum interval; XQC uses a smaller one for
 * near-real-time detail. Every sink has a hard forwarded-character bound,
 * drops queued detail while event-loop pressure pauses streaming, and never
 * changes the worker's actual output.
 */

import { TIERS } from './constants.js'

export class ThrottledStreamSink {
  constructor({ manager, run, task, token }) {
    this.manager = manager
    this.run = run
    this.task = task
    this.token = token
    this.pending = { reasoning: '', text: '' }
    this.sentChars = 0
    this.seq = 0
    this.timer = null
    this.lastFlushAt = 0
    this.truncated = false
    this.disposed = false
    this.maxChars = manager.config.streamDetailMaxChars
  }

  /** True while this execution token still owns the task and detail is allowed. */
  accepts() {
    if (this.disposed || this.truncated) return false
    if (this.run.terminated || this.task.runToken !== this.token) return false
    const mode = this.run.state.mode
    return Boolean(TIERS[mode]?.streamEnabled) && !this.run.state.streamingPaused
  }

  append(channel, rawDelta) {
    if (typeof rawDelta !== 'string' || rawDelta.length === 0) return
    if (this.disposed || this.truncated) return
    const mode = this.run.state.mode
    if (!TIERS[mode]?.streamEnabled) return
    if (this.run.state.streamingPaused) {
      // Keep only the task title in the UI during event-loop pressure. Do not
      // accumulate an unbounded backlog while the main thread recovers.
      this.pending.reasoning = ''
      this.pending.text = ''
      return
    }
    this.pending[channel] += rawDelta
    this.pump(mode)
  }

  pump(mode = this.run.state.mode) {
    if (this.disposed || this.timer || this.truncated) return
    const interval = Math.max(40, TIERS[mode]?.streamIntervalMs || 150)
    const wait = Math.max(0, this.lastFlushAt + interval - Date.now())
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush()
    }, wait)
    this.timer.unref?.()
  }

  flush(force = false) {
    if (this.disposed || this.truncated) return
    const mode = this.run.state.mode
    if (!TIERS[mode]?.streamEnabled) {
      this.pending.text = ''
      this.pending.reasoning = ''
      return
    }
    if (this.run.state.streamingPaused) {
      this.pending.text = ''
      this.pending.reasoning = ''
      return
    }
    if (this.pending.text.length === 0 && this.pending.reasoning.length === 0) return

    const payloads = []
    for (const channel of ['reasoning', 'text']) {
      let delta = this.pending[channel]
      if (!delta) continue
      this.pending[channel] = ''
      const remaining = this.maxChars - this.sentChars
      if (remaining <= 0) {
        this.markTruncated()
        return
      }
      if (delta.length > remaining) delta = delta.slice(0, remaining)
      this.sentChars += delta.length
      payloads.push({ channel, delta })
    }
    this.lastFlushAt = Date.now()
    for (const payload of payloads) {
      if (this.sentChars > this.maxChars) break
      this.seq += 1
      this.manager.emitStream(this.run.sessionId, {
        type: 'stream',
        swarmId: this.run.id,
        taskId: this.task.id,
        token: this.token,
        channel: payload.channel,
        delta: payload.delta,
        seq: this.seq,
        truncated: false,
        mode,
      })
    }
    if (this.sentChars >= this.maxChars) this.markTruncated()
    else if (!force) this.pump(mode)
  }

  markTruncated() {
    if (this.truncated) return
    this.truncated = true
    this.task.streamTruncated = true
    this.manager.emitStream(this.run.sessionId, {
      type: 'stream',
      swarmId: this.run.id,
      taskId: this.task.id,
      token: this.token,
      channel: 'text',
      delta: '',
      seq: this.seq + 1,
      truncated: true,
      mode: this.run.state.mode,
    })
  }

  complete() {
    if (this.disposed) return
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.flush(true)
    this.dispose()
  }

  dispose() {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.pending.text = ''
    this.pending.reasoning = ''
    this.disposed = true
  }
}
