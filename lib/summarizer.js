/**
 * Final aggregation. Strict mode must never invent failed content; compensating
 * mode may fill gaps only when clearly labelled. A provider failure falls back
 * to a deterministic local summary, so a run still finishes with a truthful
 * report and its failures visible.
 */

import { callModelText, resolveModelRoute } from './llm.js'
import {
  SUMMARY_SYSTEM_PROMPT,
  buildSummaryUserPrompt,
} from './prompts.js'
import { clip, clipEnd, errorMessage, prefersChinese } from './util.js'

function brief(text, max = 280) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim()
  return flat.length > max ? clip(flat, max) : flat
}

/**
 * Deterministic, provider-free summary used when the aggregation model fails,
 * when strict mode has no completed results at all, or when the run is forced
 * to stop on its global timeout.
 */
export function localSummary(run, { reason = '', fallbackNote = '' } = {}) {
  const zh = prefersChinese(run.state.taskText)
  const tasks = run.state.tasks
  const completed = tasks.filter((task) => task.status === 'completed')
  const failed = tasks.filter((task) => task.status === 'failed')
  const lines = []
  if (zh) {
    lines.push(`# Swarm IT 汇总${reason ? `（${reason}）` : ''}`)
    lines.push('')
    lines.push(`总体任务：${clip(run.state.taskText.replace(/\s+/g, ' ').trim(), 400)}`)
    lines.push(`完成 ${completed.length} 项，失败/未完成 ${failed.length} 项，共 ${tasks.length} 项。`)
    if (fallbackNote) lines.push(`说明：${fallbackNote}`)
    lines.push('')
    lines.push('## 已完成子任务')
    if (completed.length === 0) lines.push('- 无')
    for (const task of completed) {
      lines.push(`### ${task.title}`)
      lines.push(brief(task.result, 700) || '（无文本结果）')
      lines.push('')
    }
    lines.push('## 未完成或失败项')
    if (failed.length === 0) lines.push('- 无')
    for (const task of failed) {
      lines.push(`- ${task.title}：${clip(task.error || (task.canceled ? '已取消' : '未知原因'), 400)}`)
    }
  } else {
    lines.push(`# Swarm IT summary${reason ? ` (${reason})` : ''}`)
    lines.push('')
    lines.push(`Overall task: ${clip(run.state.taskText.replace(/\s+/g, ' ').trim(), 400)}`)
    lines.push(`${completed.length} completed, ${failed.length} failed/incomplete, ${tasks.length} total.`)
    if (fallbackNote) lines.push(`Note: ${fallbackNote}`)
    lines.push('')
    lines.push('## Completed subtasks')
    if (completed.length === 0) lines.push('- None')
    for (const task of completed) {
      lines.push(`### ${task.title}`)
      lines.push(clipEnd(task.result, 700) || '(no text result)')
      lines.push('')
    }
    lines.push('## Failed or incomplete subtasks')
    if (failed.length === 0) lines.push('- None')
    for (const task of failed) {
      lines.push(`- ${task.title}: ${clip(task.error || (task.canceled ? 'cancelled' : 'unknown error'), 400)}`)
    }
  }
  return lines.join('\n')
}

/**
 * Produce the final summary. Throws only on caller/run abort; all other
 * failures return a local fallback with `fallback: true`.
 */
export async function summarizeRun({ ctx, run, config, signal }) {
  const state = run.state
  const mode = state.summaryMode
  const route = resolveModelRoute(run.rootAgent)
  const completedCount = state.tasks.filter((task) => task.status === 'completed').length

  // Strict aggregation with nothing to aggregate should not invite a model to
  // invent content. Compensation mode may still attempt explicit gap filling.
  if (completedCount === 0 && mode !== 'compensating') {
    return {
      text: localSummary(run, {
        reason: state.budgetHalted ? '预算闸触发，严格模式未补写失败项' : '严格模式：没有已完成的子任务',
        fallbackNote: '当前没有可汇总的已完成结果，因此未调用汇总模型。',
      }),
      fallback: true,
      error: null,
    }
  }

  try {
    if (!route) throw new Error('当前对话没有可用的模型路由')
    const entries = state.tasks.map((task) => ({
      title: task.title,
      description: clip(task.description, 400),
      status: task.status === 'completed' ? 'completed' : 'failed',
      result: task.result || '',
      error: task.error || (task.canceled ? '已取消' : ''),
      validation: task.validation || null,
    }))
    const text = await callModelText({
      ctx,
      run,
      route,
      system: SUMMARY_SYSTEM_PROMPT,
      prompt: buildSummaryUserPrompt({
        task: state.taskText,
        mode,
        tasks: entries,
        maxInputChars: config.maxSummaryInputChars,
        maxResultChars: config.maxResultChars,
      }),
      maxTokens: config.summaryMaxTokens,
      timeoutMs: config.summaryTimeoutMs,
      signal,
      category: 'summary',
      purpose: 'swarm-it:summary',
    })
    const finalText = clip(text.trim(), 80000)
    if (!finalText) throw new Error('汇总返回空内容')
    return { text: finalText, fallback: false, error: null }
  } catch (error) {
    if (signal?.aborted) throw error
    return {
      text: localSummary(run, {
        reason: '汇总模型调用失败，已使用本地汇总',
        fallbackNote: `汇总模型调用失败（${clip(errorMessage(error), 300)}），以下为按原始结果生成的本地汇总。`,
      }),
      fallback: true,
      error: errorMessage(error),
    }
  }
}
