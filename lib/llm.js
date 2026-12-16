/**
 * One-shot, non-tool model calls used by the plugin-owned phases: split
 * evaluation, optional XQC pre-review, and final aggregation.
 *
 * Worker subagents never go through this helper; they are started through
 * DSH's native `ctx.subagents` mechanism. Direct calls do not set a Session id,
 * so they cannot be confused with root-agent marker output or child usage.
 */

import { createDeadlineSignal, errorMessage, normalizeUsage } from './util.js'

export class ModelCallError extends Error {
  constructor(message, options = {}) {
    super(message)
    this.name = 'ModelCallError'
    this.code = options.code ?? 'MODEL_CALL_FAILED'
    this.status = options.status
    this.timedOut = Boolean(options.timedOut)
    this.aborted = Boolean(options.aborted)
    if (options.cause !== undefined) this.cause = options.cause
  }
}

/**
 * Resolve the route a plugin-owned phase should use. The route is captured
 * from the root Agent at call time, matching the native child inheritance rule.
 */
export function resolveModelRoute(agent) {
  try {
    const selection = agent?.model?.current?.()
    if (selection && typeof selection.provider === 'string' && typeof selection.model === 'string'
      && selection.provider && selection.model) {
      return {
        provider: selection.provider,
        model: selection.model,
        reasoningEffort: selection.reasoningEffort,
      }
    }
  } catch {
    // fall through
  }
  return null
}

/**
 * Stream one plain text completion and account its usage into `category`.
 * Throws a ModelCallError for provider, timeout, abort, or truncation failures.
 */
export async function callModelText({
  ctx,
  run,
  route,
  system,
  prompt,
  maxTokens,
  timeoutMs,
  signal,
  category,
  purpose,
}) {
  if (!route?.provider || !route?.model) {
    throw new ModelCallError('当前对话没有可用的模型路由', { code: 'MODEL_UNAVAILABLE' })
  }
  if (signal?.aborted) {
    throw new ModelCallError('调用已取消', { code: 'ABORTED', aborted: true, cause: signal.reason })
  }
  if (!ctx.llm || typeof ctx.llm.stream !== 'function') {
    throw new ModelCallError('LLM 服务不可用', { code: 'LLM_UNAVAILABLE' })
  }
  const deadline = createDeadlineSignal(signal, timeoutMs)
  let text = ''
  let finish
  try {
    const options = {
      provider: route.provider,
      model: route.model,
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      maxTokens: maxTokens || undefined,
      signal: deadline.signal,
      purpose: purpose || 'swarm-it',
    }
    if (route.reasoningEffort !== undefined) options.reasoningEffort = route.reasoningEffort
    const stream = ctx.llm.stream(options)
    for await (const chunk of stream) {
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
        text += chunk.text
      } else if (chunk.type === 'usage') {
        const usage = normalizeUsage(chunk.usage)
        if (usage) run.addTokens(category, usage)
      } else if (chunk.type === 'finish') {
        finish = chunk.reason
      }
    }
  } catch (error) {
    if (error instanceof ModelCallError) throw error
    const aborted = Boolean(signal?.aborted)
    const timedOut = deadline.didTimeout()
    throw new ModelCallError(
      timedOut ? '模型调用超时' : aborted ? '模型调用已取消' : errorMessage(error),
      {
        code: timedOut ? 'TIMEOUT' : aborted ? 'ABORTED' : (error && error.code) || 'MODEL_STREAM_FAILED',
        status: error && error.status,
        timedOut,
        aborted: aborted && !timedOut,
        cause: error,
      },
    )
  } finally {
    deadline.cleanup()
  }

  if (finish?.kind === 'error') {
    const failure = finish.failure || {}
    throw new ModelCallError(failure.message || '模型返回错误', {
      code: failure.code || 'MODEL_ERROR',
      status: failure.status,
    })
  }
  if (finish?.kind === 'aborted') {
    const failure = finish.failure || {}
    throw new ModelCallError(failure.message || '模型调用被中止', {
      code: 'ABORTED',
      status: failure.status,
      aborted: true,
    })
  }
  if (finish?.kind === 'max-tokens') {
    throw new ModelCallError('模型输出达到 token 上限', { code: 'MAX_TOKENS' })
  }
  if (finish === undefined && !text.trim()) {
    throw new ModelCallError('模型没有返回内容', { code: 'EMPTY_OUTPUT' })
  }
  return text
}
