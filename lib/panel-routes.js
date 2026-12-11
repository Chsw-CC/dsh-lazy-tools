import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { toolErrorMessage } from '@deepseek-ai/dsh-tools/pipeline'
import { buildGroups, dshHome, groupKey, pluginCatalog, readSelection, selectionPath, writeSelection } from './panel.js'
import { renderPanel } from './panel-page.js'
import { resolveToolOwners } from './ownership.js'
import { createChineseTranslator } from './translation.js'

const PANEL = '/lazy-tools'
const API = PANEL + '/api'
const MAX_SELECTION_BYTES = 1024 * 1024
const MAX_TRANSLATION_BYTES = 4096

function reply(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

class RequestTooLarge extends Error {}

async function readJson(req, maxBytes) {
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buffer.length
    if (bytes > maxBytes) throw new RequestTooLarge('Request body is too large')
    chunks.push(buffer)
  }
  return bytes ? JSON.parse(Buffer.concat(chunks, bytes).toString('utf8')) : {}
}

function installedProfile() {
  for (let dir = dirname(fileURLToPath(import.meta.url)); ;) {
    const parent = dirname(dir)
    if (basename(parent) === 'profiles' && existsSync(join(dir, 'package.json'))) return dir
    if (parent === dir) break
    dir = parent
  }
}

function resolveProfile(ctx, installed) {
  try {
    const dir = ctx.get?.('profileContext')?.dir
    if (typeof dir === 'string' && dir) return dir
  } catch { /* Older hosts may omit profileContext. */ }
  if (installed) return installed
  const root = join(dshHome(), 'profiles')
  try {
    const profiles = readdirSync(root).filter(name => existsSync(join(root, name, 'package.json')))
    if (profiles.length === 1) return join(root, profiles[0])
  } catch { /* No profile could be identified. */ }
}

function readCatalog(ctx, profileDir) {
  let specs = {}
  if (profileDir) {
    try {
      const manifest = JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'))
      if (manifest?.dependencies && typeof manifest.dependencies === 'object' && !Array.isArray(manifest.dependencies)) {
        specs = manifest.dependencies
      }
      const bundles = manifest?.dsh?.profile?.bundles
      const names = new Set([...(Array.isArray(bundles) ? bundles : []), ...Object.keys(specs)])
      if (names.size) return pluginCatalog([...names].map(name => ({ options: { name, id: name } })), specs, profileDir)
    } catch { /* Fall back to the active Loader entries. */ }
  }
  try {
    const entries = ctx.get?.('loader')?.entries?.()
    return entries ? pluginCatalog(entries, specs, profileDir) : []
  } catch { return [] }
}

function assignmentKey(assignments) {
  if (assignments === null || typeof assignments !== 'object') return ''
  return JSON.stringify(Object.keys(assignments).sort().map(name => [name, assignments[name]]))
}

/** Cache inventory work until the live registry or selected profile changes. */
function createInventoryReader(ctx, installed, toolIndex, protectedToolNames) {
  let cachedIndex
  let cachedDir
  let cachedPlugins = []
  let cachedProtected = new Set()
  let cachedOwnerKey
  let cachedOwners
  return () => {
    const index = toolIndex()
    const dir = resolveProfile(ctx, installed)
    if (index !== cachedIndex || dir !== cachedDir) {
      cachedIndex = index
      cachedDir = dir
      cachedPlugins = readCatalog(ctx, dir)
      cachedProtected = protectedToolNames(index)
      cachedOwnerKey = undefined
      cachedOwners = undefined
    }
    return {
      index,
      plugins: cachedPlugins,
      protectedNames: cachedProtected,
      owners(assignments) {
        const key = assignmentKey(assignments)
        if (key !== cachedOwnerKey) {
          cachedOwnerKey = key
          cachedOwners = resolveToolOwners(index, cachedPlugins, dir, assignments)
        }
        return cachedOwners
      },
    }
  }
}

function pluginRows(plugins, groups) {
  const byModule = new Map(plugins.map(plugin => [plugin.module, []]))
  for (const group of groups) {
    for (const tool of group.tools) {
      if (tool.owner.kind === 'plugin') byModule.get(tool.owner.module)?.push(tool)
    }
  }
  return plugins.map(plugin => {
    const tools = byModule.get(plugin.module)
    let protectedCount = 0, eager = 0, eagerProtected = 0
    const suggestedTools = []
    for (const tool of tools) {
      if (tool.owner.evidence === 'source') suggestedTools.push(tool.name)
      if (tool.protected) {
        protectedCount++
        if (tool.mode === 'eager') eagerProtected++
      } else if (tool.mode === 'eager') eager++
    }
    const adjustableCount = tools.length - protectedCount
    const measured = adjustableCount || protectedCount
    const allowed = adjustableCount ? eager : eagerProtected
    const mode = !measured ? 'unknown' : allowed === 0 ? 'lazy' : allowed === measured ? 'eager' : 'partial'
    return { ...plugin, mode, tools, toolCount: tools.length, adjustableCount, protectedCount, suggestedTools: suggestedTools.sort() }
  })
}

function changeSelection(selection, action, inventory, toolbox) {
  if (!action || typeof action !== 'object' || Array.isArray(action)) throw new Error('Invalid panel selection')
  const { index, protectedNames, plugins, owners } = inventory
  const known = name => typeof name === 'string' && name !== toolbox && index.has(name)
  const toolsInGroup = group => [...index.keys()].filter(name => name !== toolbox && groupKey(name) === group)
  const plugin = module => {
    if (!plugins.some(plugin => plugin.module === module)) throw new Error('Unknown plugin')
  }
  const pluginTools = module => {
    plugin(module)
    return [...owners(selection.assignments)].filter(([name, owner]) => name !== toolbox && owner.module === module)
  }
  const mode = action.mode
  const validMode = mode === 'eager' || mode === 'lazy'

  if (action.all === 'lazy') {
    for (const name of index.keys()) if (name !== toolbox) selection.groups[groupKey(name)] = 'lazy'
    selection.tools = Object.create(null)
  } else if (typeof action.group === 'string' && validMode) {
    const tools = toolsInGroup(action.group)
    if (!tools.length) throw new Error('Unknown tool group')
    selection.groups[action.group] = mode
    for (const name of tools) delete selection.tools[name]
  } else if (typeof action.tool === 'string' && validMode) {
    if (!known(action.tool)) throw new Error('Unknown tool')
    if (mode === 'lazy' && protectedNames.has(action.tool)) throw new Error('This tool is protected and must stay available')
    selection.tools[action.tool] = mode
  } else if (typeof action.plugin === 'string' && validMode) {
    const tools = pluginTools(action.plugin)
    if (!tools.length) throw new Error('No tools associated with this plugin')
    for (const [name] of tools) {
      if (mode === 'eager' || !protectedNames.has(name)) selection.tools[name] = mode
    }
  } else if (typeof action.acceptPlugin === 'string') {
    const tools = pluginTools(action.acceptPlugin).filter(([, owner]) => owner.evidence === 'source')
    if (!tools.length) throw new Error('No suggested tools for this plugin')
    selection.assignments = Object.assign(Object.create(null), selection.assignments)
    for (const [name] of tools) selection.assignments[name] = action.acceptPlugin
  } else if (typeof action.assignTool === 'string' || typeof action.assignGroup === 'string') {
    const names = typeof action.assignTool === 'string'
      ? (known(action.assignTool) ? [action.assignTool] : [])
      : toolsInGroup(action.assignGroup)
    if (!names.length) throw new Error('Unknown tool or group')
    if (action.plugin !== null) plugin(action.plugin)
    for (const name of names) {
      if (action.plugin === null) delete selection.assignments[name]
      else selection.assignments[name] = action.plugin
    }
  } else if (Array.isArray(action.eager)) {
    selection.eager = action.eager.filter(entry => typeof entry === 'string' && entry.length > 0 && entry.length < 200)
    selection.groups = Object.create(null)
    selection.tools = Object.create(null)
  } else throw new Error('Invalid panel selection')
}

function translationAdmission(ctx, child) {
  let current = ctx
  child.inject?.(['connection', 'connection.authentication'], auth => {
    auth.effect(() => {
      current = auth
      return () => { current = ctx }
    }, 'lazy-tools: translation authentication')
  })
  return req => {
    try {
      const connection = current.get?.('connection')
      if (typeof connection?.requestRejection === 'function') return connection.requestRejection(req) === undefined
      if (typeof connection?.admit !== 'function') return false
      const { headers, method, socket } = req
      const scheme = socket?.encrypted ? 'https:' : 'http:'
      const url = new URL(req.url ?? '/', scheme + '//' + (headers?.host ?? 'localhost')).href
      const result = connection.admit({ headers, method, socket, url })
      return result !== null && typeof result === 'object' && !('rejection' in result)
    } catch { return false }
  }
}

export function registerPanel(ctx, { toolName, toolIndex, currentAllow, protectedToolNames }) {
  ctx.inject?.(['webServer'], child => {
    const installed = installedProfile()
    const translate = createChineseTranslator(ctx)
    const admitTranslation = translationAdmission(ctx, child)
    const inventory = createInventoryReader(ctx, installed, toolIndex, protectedToolNames)
    const route = (path, handler, label) => child.effect(
      () => child.webServer.register({ kind: 'exact', path, handler }), 'lazy-tools: ' + label,
    )

    route(API + '/translate', async (req, res) => {
      if (!admitTranslation(req)) return reply(res, 403, { ok: false, code: 'translationForbidden' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, code: 'translationFailed' })
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] ?? '')) {
        return reply(res, 415, { ok: false, code: 'translationFailed' })
      }
      let target
      try { target = await readJson(req, MAX_TRANSLATION_BYTES) }
      catch (error) { return reply(res, error instanceof RequestTooLarge ? 413 : 400, { ok: false, code: 'translationFailed' }) }
      const inv = inventory()
      const description = typeof target?.plugin === 'string'
        ? inv.plugins.find(plugin => plugin.module === target.plugin)?.summary
        : typeof target?.tool === 'string' ? inv.index.get(target.tool)?.description : undefined
      const result = await translate(description)
      if (result.text) return reply(res, 200, { ok: true, ...result })
      const status = { noDescription: 404, translationUnavailable: 503, translationBusy: 429 }[result.code] ?? 502
      return reply(res, status, { ok: false, code: result.code })
    }, 'translate descriptions')

    route(PANEL, (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(renderPanel(API))
    }, 'panel page')

    route(API, async (req, res) => {
      const method = req.method ?? 'GET'
      if (!['GET', 'HEAD', 'POST', 'DELETE'].includes(method)) {
        return reply(res, 405, { ok: false, message: 'Method not allowed' })
      }
      try {
        // Read the entire input before opening the synchronous preference transaction.
        const action = method === 'POST' ? await readJson(req, MAX_SELECTION_BYTES) : null
        const inv = inventory()
        const selection = readSelection()
        if (method === 'POST') changeSelection(selection, action, inv, toolName)
        if (method === 'DELETE') {
          selection.eager = []
          selection.groups = Object.create(null)
          selection.tools = Object.create(null)
        }
        const { index, plugins, protectedNames } = inv
        const allow = currentAllow(selection, index, protectedNames)
        const groups = buildGroups(index, allow, toolName, plugins, inv.owners(selection.assignments), protectedNames)
        const response = { ok: true, eager: selection.eager ?? [], groups, plugins: pluginRows(plugins, groups), storage: selectionPath() }
        if (method === 'POST' || method === 'DELETE') {
          writeSelection(response.eager, selection.groups, selection.tools, selection.assignments)
        }
        reply(res, 200, response)
      } catch (error) {
        reply(res, error instanceof RequestTooLarge ? 413 : 400, { ok: false, message: toolErrorMessage(error) })
      }
    }, 'panel api')
  })
}
