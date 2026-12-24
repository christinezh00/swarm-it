/**
 * Browser transport for Swarm IT.
 *
 * The routes use DSH's WebServer with `auth: 'required'`, so the Host's normal
 * authenticated-owner, Host/Origin and cookie policy applies. The plugin keeps
 * no transport state other than SSE subscriptions and never handles API keys.
 */

import { isValidSessionId } from './util.js'

// maxTaskChars allows 500k characters; a UTF-8 JSON payload of Chinese text
// plus escaping can exceed 1.5 MB. Keep headroom so valid configured tasks are
// not rejected as 413 before the Host's own length validation runs.
const MAX_ACTION_BODY_BYTES = 4 * 1024 * 1024
const HEARTBEAT_MS = 15000

function sendJson(res, status, value) {
  if (res.writableEnded) return
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

async function readBody(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_ACTION_BODY_BYTES) {
      const error = new Error('请求体过大')
      error.statusCode = 413
      throw error
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function streamHandler(manager) {
  return async (req, res) => {
    if (req.method !== 'GET') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8', Allow: 'GET' })
      res.end(JSON.stringify({ ok: false, error: '仅支持 GET' }))
      return
    }
    let sessionId
    try {
      sessionId = new URL(req.url || '/', 'http://localhost').searchParams.get('sessionId') || ''
    } catch {
      sessionId = ''
    }
    if (!isValidSessionId(sessionId)) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: '缺少有效的 sessionId' }))
      return
    }
    let unsubscribe
    let closed = false
    let heartbeat = null
    const cleanup = () => {
      if (closed) return
      closed = true
      if (heartbeat) clearInterval(heartbeat)
      heartbeat = null
      try {
        unsubscribe?.()
      } catch {
        // ignore
      }
    }
    const send = (event, data) => {
      if (closed || res.writableEnded || res.destroyed) return
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
      } catch {
        cleanup()
      }
    }
    let initialSnapshot
    try {
      unsubscribe = manager.subscribe(sessionId, (message) => {
        if (message.type === 'state') send('state', message.data)
        else if (message.type === 'stream') send('stream', message.data)
      })
      initialSnapshot = manager.snapshot(sessionId)
    } catch (error) {
      cleanup()
      sendJson(res, 400, { ok: false, error: error?.message || '无法订阅状态' })
      return
    }
    try {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      res.flushHeaders?.()
      res.write('retry: 3000\n\n')
      send('state', initialSnapshot)
    } catch (error) {
      cleanup()
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: error?.message || '无法发送状态流' })
      else {
        try {
          res.end()
        } catch {
          // ignore
        }
      }
      return
    }

    heartbeat = setInterval(() => {
      if (closed || res.writableEnded || res.destroyed) {
        cleanup()
        return
      }
      try {
        res.write(': ping\n\n')
      } catch {
        cleanup()
      }
    }, HEARTBEAT_MS)
    heartbeat.unref?.()
    req.on('close', cleanup)
    req.on('aborted', cleanup)
    res.on('close', cleanup)
    res.on('error', cleanup)
  }
}

function actionHandler(manager) {
  return async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8', Allow: 'POST' })
      res.end(JSON.stringify({ ok: false, error: '仅支持 POST' }))
      return
    }
    let payload
    try {
      const raw = await readBody(req)
      if (!raw.trim()) throw new Error('请求体为空')
      payload = JSON.parse(raw)
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('请求体必须是 JSON 对象')
      }
    } catch (error) {
      const status = error?.statusCode === 413 ? 413 : 400
      sendJson(res, status, { ok: false, error: error.message || '无效的请求体' })
      return
    }
    try {
      const value = await manager.executeAction(payload)
      sendJson(res, 200, { ok: true, value: value ?? null })
    } catch (error) {
      sendJson(res, 409, { ok: false, error: error?.message || '操作失败' })
    }
  }
}

/** Register both authenticated routes as plugin-owned effects. */
export function registerHttp(ctx, manager) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/swarm-it/stream',
    auth: 'required',
    handler: streamHandler(manager),
  }), 'swarm-it: SSE stream route')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/swarm-it/action',
    auth: 'required',
    handler: actionHandler(manager),
  }), 'swarm-it: action route')
}
