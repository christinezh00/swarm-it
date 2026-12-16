/**
 * Root-agent detection hook.
 *
 * Only human-facing root Agents are observed. Child subagents (origin
 * "subagent") and plugin-owned direct calls are never scanned. The marker is
 * detected from streaming TEXT deltas only; reasoning chunks and tool results
 * cannot trigger a chooser.
 */

import { SWARM_MARKER } from './constants.js'

export function isSubagentSession(session) {
  return session?.header?.origin === 'subagent'
}

export class DetectionHook {
  constructor(manager) {
    this.manager = manager
    this.rootSessions = new Set()
  }

  /** Called from `agent/created`. */
  trackAgent(agent) {
    if (!agent || typeof agent.id !== 'string') return
    if (isSubagentSession(agent.session)) return
    this.rootSessions.add(agent.id)
  }

  /** Called from `agent/disposed`. */
  untrackAgent(agent) {
    if (agent && typeof agent.id === 'string') this.rootSessions.delete(agent.id)
  }

  isRootSession(sessionId) {
    return this.rootSessions.has(sessionId)
  }

  /** Start marker scanning for one root-agent LLM call, when allowed. */
  beginCall(sessionId) {
    if (typeof sessionId !== 'string' || !this.rootSessions.has(sessionId)) return null
    if (!this.manager.shouldScanForMarker(sessionId)) return null
    return { sessionId, tail: '', triggered: false }
  }

  /** Feed one text-delta chunk into a per-call sliding buffer. */
  observeText(scan, text) {
    if (!scan || scan.triggered || typeof text !== 'string' || text.length === 0) return
    const keep = SWARM_MARKER.length * 2 + 64
    scan.tail = (scan.tail + text).slice(-keep)
    if (scan.tail.includes(SWARM_MARKER)) {
      scan.triggered = true
      this.manager.onMarkerDetected(scan.sessionId)
    }
  }

  canTrackAgent(agent) {
    return Boolean(agent) && !isSubagentSession(agent.session)
  }

  /** Forget all tracked root sessions during plugin disposal. */
  clear() {
    this.rootSessions.clear()
  }
}
