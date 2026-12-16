/**
 * Swarm IT — Cordis Host entry.
 *
 * Swarm IT is a scheduling layer over DSH's native subagent runtime. Workers
 * are started through `ctx.subagents.startActivation` with the agent's normal
 * permissions, sandbox composition, tools, and model. This plugin never stores
 * or exports credentials and never bypasses DSH's safety configuration.
 */

import { normalizeConfig } from './lib/config.js'
import { SwarmManager } from './lib/manager.js'
import { registerHttp } from './lib/http.js'
import { registerAgentSurface } from './lib/agent-surface.js'
import { errorInfo, errorMessage } from './lib/util.js'

export const name = 'swarm-it'

/** All services are required: the plugin is inactive in a profile without the Web UI. */
export const inject = ['agents', 'subagents', 'llm', 'tools', 'systemPrompt', 'webServer']

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {unknown} rawConfig
 */
export function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig)
  const manager = new SwarmManager(ctx, config)

  ctx.on('agent/created', ({ agent }) => {
    try {
      manager.trackAgent(agent)
    } catch (error) {
      manager.log('warning', `注册主代理失败：${errorMessage(error)}`, errorInfo(error))
    }
  })
  ctx.on('agent/disposed', ({ agent }) => {
    try {
      manager.untrackAgent(agent)
    } catch (error) {
      manager.log('warning', `注销主代理失败：${errorMessage(error)}`, errorInfo(error))
    }
  })
  ctx.on('session/event', (session, event) => {
    try {
      manager.onSessionEvent(session, event)
    } catch {
      // Passive observation.
    }
  })

  // Passive LLM stream tap: marker detection for root Agents, token accounting
  // and optional detail streaming for native child Sessions.
  ctx.on('llm/stream', (options, next) => manager.tapLLMStream(options, next))

  registerHttp(ctx, manager)
  registerAgentSurface(ctx, manager)

  // Cordis disposes effects in reverse registration order. Register teardown
  // last so the manager starts unloading before the routes and tool surface
  // are withdrawn; manager entry points also reject new work once disposing.
  ctx.effect(() => () => manager.dispose(), 'swarm-it: lifecycle')
}
