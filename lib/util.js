/** Small dependency-free utilities shared by Swarm IT host modules. */

/** @param {unknown} value */
export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Clip from the start, marking the omission. */
export function clip(text, max) {
  if (typeof text !== 'string') return ''
  if (!Number.isFinite(max) || text.length <= max) return text
  if (max <= 1) return text.slice(0, Math.max(0, max))
  return `${text.slice(0, max - 1)}…`
}

/** Clip from the end, keeping the newest part (streaming tails). */
export function clipEnd(text, max) {
  if (typeof text !== 'string') return ''
  if (!Number.isFinite(max) || text.length <= max) return text
  return max <= 1 ? text.slice(-Math.max(0, max)) : `…${text.slice(-(max - 1))}`
}

/** Normalize any thrown value into a concise message. */
export function errorMessage(error) {
  if (error instanceof Error) return error.message || error.name
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

/** A stable, serializable description of an error for logs and diagnostics. */
export function errorInfo(error) {
  if (!error || typeof error !== 'object') return { name: 'Error', message: errorMessage(error) }
  const info = {
    name: typeof error.name === 'string' ? error.name : 'Error',
    message: errorMessage(error),
  }
  if (typeof error.code === 'string') info.code = error.code
  if (typeof error.status === 'number') info.status = error.status
  if (typeof error.stack === 'string') info.stack = clip(error.stack, 4000)
  return info
}

/** True for AbortError and DOMException abort variants. */
export function isAbortError(error) {
  return Boolean(error) && (
    error.name === 'AbortError'
    || error.code === 'ABORT_ERR'
    || error.code === 'ABORTED'
    || errorMessage(error) === 'This operation was aborted'
  )
}

/** True when a message/code/status says the caller or provider aborted. */
export function looksAborted(value) {
  const text = `${errorMessage(value)} ${value && value.code ? value.code : ''}`
  return /\bABORT(?:ED)?\b|AbortError|operation was aborted|request was aborted/i.test(text)
}

export function safeJson(value, max = 4000) {
  try {
    return clip(JSON.stringify(value), max)
  } catch {
    return '[无法序列化]'
  }
}

export function nextId(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

/**
 * Session ids reach HTTP routes and diagnostics filenames. DSH generates UUID
 * ids; accept the conservative id alphabet everywhere so the same predicate
 * protects route parameters and host bookkeeping.
 */
export function isValidSessionId(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 200
    && /^[A-Za-z0-9._:-]+$/.test(value)
}

/** Make any host-provided token safe as one filename component. */
export function safeFileToken(value, fallback = 'unknown') {
  const token = String(value ?? '').replace(/[^A-Za-z0-9_-]/g, '_').replace(/^_+|_+$/g, '').slice(0, 64)
  return token || fallback
}

export function roundTo(value, places = 2) {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

export function emptyUsage() {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
}

/** Convert a StreamChunk usage payload into host accounting fields. */
export function normalizeUsage(usage) {
  if (!isRecord(usage)) return null
  const input = Number.isFinite(usage.inputTokens) ? Math.max(0, usage.inputTokens) : 0
  const output = Number.isFinite(usage.outputTokens) ? Math.max(0, usage.outputTokens) : 0
  const cacheRead = Number.isFinite(usage.cacheReadTokens) ? Math.max(0, usage.cacheReadTokens) : 0
  const cacheWrite = Number.isFinite(usage.cacheWriteTokens) ? Math.max(0, usage.cacheWriteTokens) : 0
  const total = Number.isFinite(usage.totalTokens)
    ? Math.max(0, usage.totalTokens)
    : input + output + cacheRead + cacheWrite
  return { input, output, cacheRead, cacheWrite, total }
}

export function addUsage(target, usage) {
  if (!target || !usage) return
  target.input += usage.input ?? 0
  target.output += usage.output ?? 0
  target.cacheRead += usage.cacheRead ?? 0
  target.cacheWrite += usage.cacheWrite ?? 0
  target.total += usage.total ?? 0
}

export function emptyTokenReport() {
  return {
    eval: emptyUsage(),
    worker: emptyUsage(),
    validator: emptyUsage(),
    summary: emptyUsage(),
    total: emptyUsage(),
  }
}

/** Extract plain text from DSH ContentBlock arrays. */
export function textFromBlocks(blocks) {
  if (!Array.isArray(blocks)) return typeof blocks === 'string' ? blocks : ''
  return blocks
    .map((block) => (isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? block.text : ''))
    .join('')
}

/** Extract the latest human-authored user message from a live Session. */
export function latestHumanTask(session) {
  try {
    const messages = typeof session?.deriveMessages === 'function' ? session.deriveMessages() : []
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (!isRecord(message) || message.role !== 'user') continue
      const sourceKind = isRecord(message.source) ? message.source.kind : undefined
      if (sourceKind !== undefined && sourceKind !== 'user') continue
      const text = textFromBlocks(message.content).trim()
      if (text) return text
    }
  } catch {
    // The detector must never break a model call because a session projection failed.
  }
  return ''
}

/** Create an abort signal that also cancels when the parent signal aborts. */
export function createDeadlineSignal(parentSignal, timeoutMs) {
  const controller = new AbortController()
  let timedOut = false
  let timer = null
  const onParentAbort = () => {
    if (!controller.signal.aborted) controller.abort(parentSignal.reason ?? new Error('aborted'))
  }
  if (parentSignal?.aborted) onParentAbort()
  else if (parentSignal) parentSignal.addEventListener('abort', onParentAbort, { once: true })
  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true
      controller.abort(Object.assign(new Error('timeout'), { code: 'SWARM_IT_TIMEOUT' }))
    }, timeoutMs)
    timer.unref?.()
  }
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup() {
      if (timer) clearTimeout(timer)
      timer = null
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort)
    },
  }
}

/** Combine signals without depending on a platform-specific helper. */
export function combineSignals(...signals) {
  const active = signals.filter(Boolean)
  if (active.length === 0) return new AbortController().signal
  if (active.length === 1) return active[0]
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(active)
  const controller = new AbortController()
  for (const signal of active) {
    if (signal.aborted) {
      controller.abort(signal.reason)
      break
    }
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true })
  }
  return controller.signal
}

/**
 * Resolve with { timedOut, value } or reject. A timed-out operation still has
 * its signal cancelled; callers attach a rejection handler to the loser.
 */
export function raceTimeout(promise, timeoutMs, onTimeout) {
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try {
        onTimeout?.()
      } catch {
        // Timeout cleanup must not replace the timeout outcome.
      }
      resolve({ timedOut: true })
    }, timeoutMs)
    timer.unref?.()
    Promise.resolve(promise).then(
      (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ timedOut: false, value })
      },
      (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/** Detect whether a string looks Chinese, for deterministic local summaries. */
export function prefersChinese(text) {
  return /[\u3400-\u9fff]/.test(text ?? '')
}

/** Find the first balanced JSON object/array in free text. */
function findBalancedJson(text) {
  const starts = []
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '{' || char === '[') starts.push(index)
  }
  for (const start of starts) {
    const open = text[start]
    const close = open === '{' ? '}' : ']'
    let depth = 0
    let inString = false
    let escaped = false
    for (let index = start; index < text.length; index += 1) {
      const char = text[index]
      if (inString) {
        if (escaped) escaped = false
        else if (char === '\\') escaped = true
        else if (char === '"') inString = false
        continue
      }
      if (char === '"') {
        inString = true
        continue
      }
      if (char === '{' || char === '[') depth += 1
      else if (char === '}' || char === ']') {
        depth -= 1
        if (depth === 0 && char === close) {
          const candidate = text.slice(start, index + 1)
          try {
            return JSON.parse(candidate)
          } catch {
            // Keep scanning; another balanced span may be valid JSON.
          }
          break
        }
      }
    }
  }
  return undefined
}

/**
 * Parse JSON from a model reply that may contain a code fence or a short
 * preamble. Returns undefined when no valid JSON value can be recovered.
 */
export function parseModelJson(text) {
  if (typeof text !== 'string') return undefined
  const trimmed = text.trim()
  if (!trimmed) return undefined
  const candidates = [trimmed]
  const fence = /```(?:json)?\s*([\s\S]*?)```/gi
  let match
  while ((match = fence.exec(trimmed)) !== null) candidates.push(match[1].trim())
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate)
    } catch {
      // Try other candidates.
    }
  }
  return findBalancedJson(trimmed)
}

export function safeArray(value) {
  return Array.isArray(value) ? value : []
}

export function safeStringArray(value, maxItems = 50, maxLength = 1000) {
  return safeArray(value)
    .filter((entry) => typeof entry === 'string' && entry.trim())
    .slice(0, maxItems)
    .map((entry) => clip(entry.trim(), maxLength))
}
