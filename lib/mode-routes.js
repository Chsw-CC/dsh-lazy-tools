/**
 * HTTP routes used by the Session context menu to list modes and copy a
 * Session into another preset. They share the panel's authenticated,
 * loopback-only webServer path.
 *
 * @module dsh-lazy-tools/mode-routes
 */

import { errorMessage } from './compat.js'
import { copySessionToMode, listModes, serviceOf, validModeId } from './mode-copy.js'
import { requestAdmission } from './panel-routes.js'

const API = '/lazy-tools/api'
const MAX_BODY_BYTES = 4096

function reply(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

const ok = value => ({ ok: true, value })
const fail = (code, message) => ({ ok: false, error: { code, message } })

class RequestTooLarge extends Error {}

async function readBody(req) {
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buffer.length
    if (bytes > MAX_BODY_BYTES) throw new RequestTooLarge('请求体过大')
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks, bytes).toString('utf8')
  if (text.length === 0) return {}
  const parsed = JSON.parse(text)
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
}

/**
 * Register the two exact routes when webServer is available. Missing services
 * leave the command and panel untouched.
 */
export function registerModeRoutes(ctx, { config = {}, warn = () => {} } = {}) {
  if (typeof ctx?.inject !== 'function') return
  try {
    ctx.inject(['webServer'], child => {
      const server = serviceOf(child, 'webServer')
      if (server === undefined || typeof server.register !== 'function') return
      const admitted = requestAdmission(ctx, child)
      const route = (path, handler, label) => {
        try {
          const register = () => server.register({ kind: 'exact', path, handler })
          if (typeof child.effect === 'function') child.effect(register, 'lazy-tools: ' + label)
          else register()
        } catch (error) {
          warn('注册 ' + path + ' 失败：' + errorMessage(error))
        }
      }

      route(API + '/modes', async (req, res) => {
        if (req.method !== 'GET') return reply(res, 405, fail('method-not-allowed', '仅支持 GET。'))
        if (!admitted(req)) return reply(res, 403, fail('forbidden', '需要已登录的 DSH 页面。'))
        try {
          return reply(res, 200, ok({ items: await listModes(ctx) }))
        } catch (error) {
          return reply(res, 500, fail('modes-failed', errorMessage(error)))
        }
      }, 'mode list api')

      route(API + '/mode-copy', async (req, res) => {
        if (req.method !== 'POST') return reply(res, 405, fail('method-not-allowed', '仅支持 POST。'))
        if (!admitted(req)) return reply(res, 403, fail('forbidden', '需要已登录的 DSH 页面。'))
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] ?? '')) {
          return reply(res, 415, fail('json-required', '需要 application/json 请求体。'))
        }
        let body
        try {
          body = await readBody(req)
        } catch (error) {
          return reply(res, error instanceof RequestTooLarge ? 413 : 400, fail('invalid-json', '请求体不是有效的 JSON 对象。'))
        }
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
        const modeId = typeof body.mode === 'string' ? body.mode.trim() : ''
        if (sessionId.length === 0 || sessionId.length > 512) {
          return reply(res, 400, fail('invalid-session', '缺少或无效的会话 id。'))
        }
        if (!validModeId(modeId)) return reply(res, 400, fail('invalid-mode', '缺少或无效的目标模式。'))
        try {
          const result = await copySessionToMode(ctx, {
            sessionId,
            mode: modeId,
            archiveOld: config.archiveOld !== false,
          })
          if (result.ok !== true) return reply(res, 200, fail(result.code ?? 'copy-refused', result.reason ?? '复制失败。'))
          return reply(res, 200, ok({ ...result, openNew: config.openNew !== false }))
        } catch (error) {
          return reply(res, 500, fail('copy-failed', errorMessage(error)))
        }
      }, 'mode copy api')
    })
  } catch (error) {
    warn('等待 webServer 服务失败：' + errorMessage(error))
  }
}
