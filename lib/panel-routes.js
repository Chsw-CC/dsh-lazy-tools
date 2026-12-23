import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildGroups, createPanelMeasure, dshHome, expandPatterns, groupKey, pluginCatalog, readSelection, selectionPath, writeSelection } from './panel.js'
import { renderPanel } from './panel-page.js'
import { agentPreset, availablePresets, knownPresets, validPreset } from './presets.js'
import { categoryOf, categoryRows } from './categories.js'
import { compressionSettings } from './compression.js'
import { scanToolOwnership } from './ownership.js'
import { createChineseTranslator } from './translation.js'
import { errorMessage } from './compat.js'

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

function loaderInventory(ctx) {
  const modules = new Set(), mcp = new Map()
  try {
    for (const entry of ctx.get?.('loader')?.entries?.() ?? []) {
      const options = entry?.options
      if (typeof options?.name !== 'string') continue
      const disabled = entry.disabled || options.disabled
      if (!disabled) modules.add(options.name)
      const id = options.id ?? entry.id
      const server = options.config?.serverName
      if (options.name === '@deepseek-ai/dsh-mcp-client' && typeof id === 'string') {
        if (disabled) mcp.set(id, null)
        else if (typeof server === 'string') mcp.set(id, server)
      }
    }
  } catch { /* The profile describes configured bundles on older hosts. */ }
  return { modules, mcp }
}

function readCatalog(ctx, profileDir) {
  const loader = loaderInventory(ctx)
  let dependencies = {}, bundles
  if (profileDir) {
    try {
      const manifest = JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'))
      if (manifest?.dependencies && typeof manifest.dependencies === 'object' && !Array.isArray(manifest.dependencies)) {
        dependencies = manifest.dependencies
      }
      if (Array.isArray(manifest?.dsh?.profile?.bundles)) bundles = new Set(manifest.dsh.profile.bundles)
    } catch { /* Fall back to the active Loader entries. */ }
  }
  const names = new Set([...(bundles ?? []), ...Object.keys(dependencies)])
  const firstParty = name => name.startsWith('@deepseek-ai/')
  const configured = names.size ? names : loader.modules
  const extra = [...loader.modules].filter(name => firstParty(name) && !configured.has(name))
  const entries = [...configured, ...extra].map(name => ({ options: { name, id: name } }))
  const plugins = pluginCatalog(entries, dependencies, profileDir).map(plugin => ({
    ...plugin, configured: bundles ? bundles.has(plugin.module) || loader.modules.has(plugin.module) : undefined,
    firstParty: firstParty(plugin.module), hostComponent: !configured.has(plugin.module),
  }))
  let resolvePackage
  try {
    const packages = ctx.get?.('pluginPackages')
    const baseUrl = ctx.baseUrl ?? (profileDir ? pathToFileURL(join(profileDir, 'package.json')).href : undefined)
    if (baseUrl && typeof packages?.packageOf === 'function') resolvePackage = name => packages.packageOf(name, baseUrl)
  } catch { /* Older hosts use the regular Node package resolver. */ }
  return { plugins, mcp: loader.mcp, resolvePackage }
}

function sameIndex(a, b) {
  if (a === b) return true
  if (!a || a.size !== b.size) return false
  for (const [name, definition] of a) if (b.get(name) !== definition) return false
  return true
}

// A registered name can be absent from the model, or available to an Agent
// whose toolbox is disabled. Neither permits deferral in that scope.
function sessionToolIndex(ctx, global, readScope, preset) {
  const tools = new Map(), conflicts = new Set()
  const model = new Map(), editable = new Map()
  let agents
  try { agents = ctx.get?.('agents')?.list?.() ?? [] }
  catch { return { index: editable, model, sessionTools: tools } }
  const scoped = [...agents].filter(agent => !preset || agentPreset(ctx, agent) === preset)
  for (const agent of scoped.length ? scoped : [undefined]) {
    try {
      const view = readScope(agent)
      for (const definition of view.tools) {
        const name = definition.name
        if (global.has(name)) {
          if (global.get(name) === definition) {
            model.set(name, definition)
            if (view.canDefer) editable.set(name, definition)
          }
          continue
        }
        if (!agent || conflicts.has(name)) continue
        const previous = tools.get(name)
        if (!previous) tools.set(name, definition)
        else if (previous !== definition && (previous.description !== definition.description
          || Function.prototype.toString.call(previous.execute) !== Function.prototype.toString.call(definition.execute))) {
          conflicts.add(name)
          tools.delete(name)
        }
      }
    } catch { /* An agent can disappear while its tool view is being read. */ }
  }
  const index = editable.size === global.size ? global : editable
  return { index, model: model.size === index.size ? index : model, sessionTools: tools }
}

/** Cache source matching across polls while reading the current tool definitions. */
function createInventoryReader(ctx, installed, toolIndex, protectedToolNames, readScope) {
  let current
  const variants = new Map()
  return ({ includeSessionTools = false, refresh = false, preset = '' } = {}) => {
    const global = toolIndex()
    const dir = resolveProfile(ctx, installed)
    if (refresh || !current || dir !== current.dir || Date.now() >= current.expires) {
      current = { dir, ...readCatalog(ctx, dir), expires: Date.now() + 20_000 }
    }
    if (current.index !== global) {
      current.index = global
      current.protectedNames = protectedToolNames(global)
      variants.clear()
    }
    const { index, model, sessionTools } = includeSessionTools ? sessionToolIndex(ctx, global, readScope, preset)
      : { index: global, model: global, sessionTools: new Map() }
    const scoped = sessionTools.size > 0
    let cached = variants.get(scoped)
    if (!cached || !sameIndex(cached.index, index) || !sameIndex(cached.model, model)
      || !sameIndex(cached.sessionTools, sessionTools)) {
      const visible = scoped ? new Map([...global, ...sessionTools]) : global
      const { plugins, mcp, resolvePackage } = current
      let owners
      cached = {
        global, model, index, limited: index !== global,
        sessionTools,
        owners(assignments) {
          owners ??= scanToolOwnership(visible, plugins, dir, mcp, resolvePackage)
          return owners(assignments)
        },
      }
      variants.set(scoped, cached)
    }
    return { plugins: current.plugins, protectedNames: current.protectedNames, ...cached }
  }
}

function pluginRows(plugins, groups, sessionTools, owners, toolbox) {
  const byModule = new Map(plugins.map(plugin => [plugin.module, []]))
  const sessionCounts = new Map()
  for (const name of sessionTools.keys()) {
    const module = owners.get(name)?.module
    if (module) sessionCounts.set(module, (sessionCounts.get(module) ?? 0) + 1)
  }
  for (const group of groups) {
    for (const tool of group.tools) {
      byModule.get(tool.owner.module)?.push(tool)
    }
  }
  return plugins.flatMap(plugin => {
    const tools = byModule.get(plugin.module)
    const sessionToolCount = sessionCounts.get(plugin.module) ?? 0
    if (plugin.hostComponent && !tools.length && !sessionToolCount) return []
    let protectedCount = 0, unavailableCount = 0, eager = 0, eagerProtected = 0
    const suggestedTools = []
    for (const tool of tools) {
      if (tool.mode === 'unavailable') {
        unavailableCount++
        continue
      }
      if (!tool.readOnly && tool.owner.evidence === 'source') suggestedTools.push(tool.name)
      if (tool.protected) {
        protectedCount++
        if (tool.mode === 'eager') eagerProtected++
      } else if (tool.mode === 'eager') eager++
    }
    const adjustableCount = tools.length - protectedCount - unavailableCount
    const measured = adjustableCount || protectedCount
    const allowed = adjustableCount ? eager : eagerProtected
    const mode = !measured ? (unavailableCount ? 'unavailable' : 'unknown')
      : allowed === 0 ? 'lazy' : allowed === measured ? 'eager' : 'partial'
    return [{ ...plugin, mode, tools, toolCount: tools.length, adjustableCount, protectedCount,
      unavailableCount, sessionToolCount, suggestedTools: suggestedTools.sort(),
      ...(toolbox && plugin.module === '@chsw/dsh-lazy-tools' ? { toolbox } : {}) }]
  })
}

// Unauthenticated reads keep plugin labels but omit install specs and source
// details (local paths, repository URLs) reserved for the admitted view.
function publicPluginRows(rows) {
  return rows.map(({ spec, origin, ...plugin }) => {
    if (origin === undefined) return plugin
    const safeOrigin = { ...origin }
    delete safeOrigin.detail
    delete safeOrigin.href
    return { ...plugin, origin: safeOrigin }
  })
}

export function changeSelection(global, action, inventory, toolbox, preset) {
  const scoped = preset && (action?.mode === 'eager' || action?.mode === 'lazy' || action?.all === 'lazy' ||
    action?.quickTidy !== undefined)
  const selection = scoped ? global.presets[preset] : global
  if (!action || typeof action !== 'object' || Array.isArray(action)) throw new Error('Invalid panel selection')
  const { index, protectedNames, plugins, owners } = inventory
  const known = name => typeof name === 'string' && name !== toolbox && index.has(name)
  const toolsInGroup = group => [...index.keys()].filter(name => name !== toolbox && groupKey(name) === group)
  const plugin = module => {
    if (!plugins.some(plugin => plugin.module === module)) throw new Error('Unknown plugin')
  }
  const pluginTools = module => {
    plugin(module)
    return [...owners(global.assignments)].filter(([name, owner]) => known(name) && owner.module === module)
  }
  const mode = action.mode
  const validMode = mode === 'eager' || mode === 'lazy'
  // Broad rules would also change tools that were absent from this view.
  function setTools(names, value) {
    for (const name of names) {
      if (!known(name) || (value === 'lazy' && protectedNames.has(name))) continue
      selection.tools[name] = value
    }
  }

  if (action.quickTidy !== undefined) {
    const plan = action.quickTidy
    if (!plan || typeof plan !== 'object' || Array.isArray(plan) || !Array.isArray(plan.eager) || !Array.isArray(plan.lazy)
      || plan.eager.length > 5000 || plan.lazy.length > 5000) throw new Error('Invalid quick tidy request')
    const names = new Set([...plan.eager, ...plan.lazy])
    if (names.size !== plan.eager.length + plan.lazy.length || [...names].some(name => typeof name !== 'string' || !known(name))) {
      throw new Error('Invalid quick tidy tools')
    }
    setTools(plan.eager, 'eager')
    setTools(plan.lazy, 'lazy')
  } else if (action.all === 'lazy') {
    if (inventory.limited && ![...index.keys()].some(name => known(name) && !protectedNames.has(name))) {
      throw new Error('No eligible tools in this scope')
    }
    if (inventory.limited) return setTools(index.keys(), 'lazy')
    selection.categories = Object.create(null)
    for (const name of index.keys()) if (name !== toolbox) selection.groups[groupKey(name)] = 'lazy'
    selection.tools = Object.create(null)
  } else if (typeof action.category === 'string' && validMode) {
    const entries = [...index].filter(([name, def]) => known(name) && categoryOf(name, def.description) === action.category)
    if (!entries.length) throw new Error('Unknown function category')
    if (inventory.limited) return setTools(entries.map(([name]) => name), mode)
    selection.categories[action.category] = mode
    for (const [name] of entries) {
      if (mode === 'lazy' && protectedNames.has(name)) continue
      // A saved prefix can straddle categories. Override only its matching members.
      if (selection.groups[groupKey(name)]) selection.tools[name] = mode
      else delete selection.tools[name]
    }
  } else if (typeof action.group === 'string' && validMode) {
    const tools = toolsInGroup(action.group)
    if (!tools.length) throw new Error('Unknown tool group')
    if (inventory.limited) return setTools(tools, mode)
    selection.groups[action.group] = mode
    for (const name of tools) delete selection.tools[name]
  } else if (typeof action.tool === 'string' && validMode) {
    if (inventory.global.has(action.tool) && !known(action.tool)) throw new Error('Tool unavailable for deferral in this scope')
    if (!known(action.tool)) throw new Error('Unknown tool')
    if (index.get(action.tool)?.deferLoading === true) throw new Error('This tool is managed by DSH')
    if (mode === 'lazy' && protectedNames.has(action.tool)) throw new Error('This tool is protected and must stay available')
    selection.tools[action.tool] = mode
  } else if (typeof action.plugin === 'string' && validMode) {
    const tools = pluginTools(action.plugin)
    if (!tools.length) throw new Error('No tools associated with this plugin')
    setTools(tools.map(([name]) => name), mode)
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
  } else if (!preset && Array.isArray(action.eager)) {
    if (inventory.limited) throw new Error('Cannot replace the entire selection from a filtered tool list')
    selection.categories = Object.create(null)
    selection.eager = action.eager.filter(entry => typeof entry === 'string' && entry.length > 0 && entry.length < 200)
    selection.groups = Object.create(null)
    selection.tools = Object.create(null)
  } else throw new Error('Invalid panel selection')
}

export function requestAdmission(ctx, child) {
  let current = ctx
  // ★ DSH 0.4.0（升级指南 cordis-associate-colon）：关联服务键名从 `.` 改为 `:`——
  //   `connection.authentication` → `connection:authentication`。0.4.0 运行时对旧 `.` 键名做
  //   静默规范化（过渡兼容层，后续破坏性发布才移除），0.3.x 只认 `.`。为让插件在 0.3.x 与
  //   0.4.x 上都可加载，此处保留 `.` 写法；待宿主最低支持版本越过 0.4 过渡期后改用 `:`。
  child.inject?.(['connection', 'connection.authentication'], auth => {
    auth.effect(() => {
      current = auth
      return () => { current = ctx }
    }, 'lazy-tools: panel authentication')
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

export function registerPanel(ctx, {
  toolName, toolIndex, currentAllow, protectedToolNames, compression, projectedSchema, suggest, usage, readScope, kifuBackend, ptcSlim, adaptive,
}) {
  ctx.inject?.(['webServer'], child => {
    const installed = installedProfile()
    const translate = createChineseTranslator(ctx)
    const admitRequest = requestAdmission(ctx, child)
    const inventory = createInventoryReader(ctx, installed, toolIndex, protectedToolNames, readScope)
    const measures = new WeakMap()
    const route = (path, handler, label) => child.effect(
      () => child.webServer.register({ kind: 'exact', path, handler }), 'lazy-tools: ' + label,
    )

    const kifuRoute = (suffix, execute) => route(API + '/kifu' + suffix, async (req, res) => {
      if (!admitRequest(req)) return reply(res, 403, { error: 'Access denied' })
      if (req.method !== 'POST') return reply(res, 405, { error: 'Method not allowed' })
      const site = req.headers?.['sec-fetch-site']
      if (site && site !== 'same-origin' && site !== 'none') return reply(res, 403, { error: 'Access denied' })
      if (req.headers?.origin) {
        const protocol = req.socket?.encrypted ? 'https:' : 'http:'
        if (req.headers.origin !== `${protocol}//${req.headers.host}`) return reply(res, 403, { error: 'Access denied' })
      }
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] ?? '')) {
        return reply(res, 415, { error: 'Expected JSON' })
      }
      let body
      try { body = await readJson(req, 32768) }
      catch (error) { return reply(res, error instanceof RequestTooLarge ? 413 : 400, { error: 'Invalid JSON' }) }
      try { return reply(res, 200, await execute(body)) }
      catch { return reply(res, 409, { error: '棋谱配置未能确认，请刷新后重试。Refresh and retry.' }) }
    }, 'built-in kifu' + suffix)
    if (kifuBackend) {
      kifuRoute('', async body => ({ ok: true, kifu: await kifuBackend.save(body) }))
      kifuRoute('/panel', async body => {
        const { runKifuPanel } = await import('./kifu-panel.js')
        return runKifuPanel(ctx, kifuBackend, body)
      })
    }

    if (adaptive) route(API + '/adaptive', async (req, res) => {
      if (!admitRequest(req)) return reply(res, 403, { ok: false, error: 'Access denied' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: 'Method not allowed' })
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] ?? '')) {
        return reply(res, 415, { ok: false, error: 'Expected JSON' })
      }
      let body
      try { body = await readJson(req, MAX_TRANSLATION_BYTES) }
      catch (error) { return reply(res, error instanceof RequestTooLarge ? 413 : 400, { ok: false, error: 'Invalid JSON' }) }
      try {
        let state
        if (body?.action === 'refresh') state = await adaptive.refresh()
        else if (body?.action === 'clear') state = adaptive.clear()
        else return reply(res, 400, { ok: false, error: 'Unknown adaptive action' })
        if (state.error) return reply(res, 500, { ok: false, error: state.error })
        return reply(res, 200, { ok: true, adaptive: state })
      } catch { return reply(res, 500, { ok: false, error: 'Adaptive tuning failed' }) }
    }, 'adaptive tuning')

    route(API + '/translate', async (req, res) => {
      if (!admitRequest(req)) return reply(res, 403, { ok: false, code: 'translationForbidden' })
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

    // The About page and the repository README show the same QQ group card.
    let qrImage
    const readQr = () => {
      if (qrImage === undefined) {
        try { qrImage = readFileSync(new URL('../assets/qq-group.webp', import.meta.url)) }
        catch { qrImage = null }
      }
      return qrImage
    }
    route(PANEL + '/assets/qq-group.webp', (req, res) => {
      const image = readQr()
      if (!image) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('Not found')
        return
      }
      res.writeHead(200, {
        'content-type': 'image/webp',
        'content-length': image.length,
        'cache-control': 'public, max-age=86400',
      })
      res.end(req.method === 'HEAD' ? undefined : image)
    }, 'QQ group QR image')

    route(API, async (req, res) => {
      const method = req.method ?? 'GET'
      if (!['GET', 'HEAD', 'POST', 'DELETE'].includes(method)) {
        return reply(res, 405, { ok: false, message: 'Method not allowed' })
      }
      try {
        const admitted = admitRequest(req)
        const writing = method === 'POST' || method === 'DELETE'
        const query = new URL(req.url ?? '/', 'http://localhost').searchParams
        const picker = query.has('presets')
        if ((writing || query.has('preset') || picker) && !admitted) {
          return reply(res, 403, { ok: false, code: 'accessDenied', message: 'Access denied' })
        }
        if (picker && (query.get('presets') !== 'available' || method !== 'GET' || query.has('preset'))) {
          throw new Error('Invalid preset listing')
        }
        let preset = query.get('preset') ?? ''
        if (query.has('preset') && (!validPreset(preset) || query.getAll('preset').length !== 1)) throw new Error('Invalid preset')
        // Revalidate before the synchronous transaction. Presets can disappear or be
        // configured in another panel between opening the picker and saving.
        const action = method === 'POST' ? await readJson(req, MAX_SELECTION_BYTES) : null
        const creating = action && Object.hasOwn(action, 'createPreset')
        if (creating && (!preset || action.createPreset !== true || Object.keys(action).length !== 1)) {
          throw new Error('Invalid preset creation')
        }
        const available = admitted ? await availablePresets(ctx) : undefined
        const selection = readSelection()
        const custom = id => Object.hasOwn(selection.presets, id)
        if ((picker || creating) && !available) {
          return reply(res, 503, { ok: false, code: 'rosterUnavailable', message: 'Agent preset list unavailable' })
        }
        if (picker) {
          const choices = Array.from(available, ([id, name]) => ({ id, name })).filter(row => !custom(row.id))
          return reply(res, 200, { ok: true, choices })
        }
        if (creating) {
          if (!available.has(preset) || custom(preset)) {
            return reply(res, 409, { ok: false, code: 'presetChanged', message: 'Preset choices changed' })
          }
          // New schemes inherit all defaults until individual rules are overridden.
          selection.presets[preset] = { groups: Object.create(null), tools: Object.create(null), categories: Object.create(null) }
        } else if (preset && writing && !custom(preset)) {
          return reply(res, 400, { ok: false, code: 'unknownPreset', message: 'No saved preset scheme' })
        }
        if (method === 'DELETE' && preset) {
          delete selection.presets[preset]
          preset = ''
        } else if (method === 'DELETE') {
          selection.categories = Object.create(null)
          selection.eager = []
          selection.groups = Object.create(null)
          selection.tools = Object.create(null)
        }
        const roster = admitted ? knownPresets(ctx, available, selection.presets, usage.presetRows()) : undefined
        if (preset && !roster.has(preset)) {
          return reply(res, 400, { ok: false, code: 'unknownPreset', message: 'Unknown agent preset' })
        }
        const refresh = admitted && method === 'GET' && query.get('refresh') === '1'
        const inv = inventory({ includeSessionTools: admitted, refresh, preset })
        const pins = expandPatterns(selection.noDefer ?? [], inv.index)
        if (pins.size) inv.protectedNames = new Set([...inv.protectedNames, ...pins])
        const updatingCompression = method === 'POST' && action && Object.hasOwn(action, 'compression')
        if (updatingCompression) {
          if (compression.snapshot().locked) return reply(res, 403, { ok: false, message: 'Compression disabled by deployment' })
          selection.compression = action.compression === null ? undefined : compressionSettings(action.compression)
        } else if (method === 'POST' && !creating) changeSelection(selection, action, inv, toolName, preset)
        const { global, index, model, plugins, protectedNames } = inv
        const allow = currentAllow(selection, index, protectedNames, preset)
        const owners = inv.owners(selection.assignments)
        const groups = buildGroups(global, allow, toolName, plugins, owners, protectedNames, model, index)
        const pluginInventory = pluginRows(plugins, groups, inv.sessionTools, owners, index.has(toolName) ? toolName : undefined)
        const response = { ok: true, eager: selection.eager ?? [], groups,
          plugins: admitted ? pluginInventory : publicPluginRows(pluginInventory),
          ...(admitted ? { storage: selectionPath() } : {}) }
        // A tools/change event replaces the index. Selection and owner edits only
        // change the sets to aggregate, so do not reproject tools on every poll.
        response.hintsEnabled = suggest && index.has(toolName)
        if (!measures.has(model)) {
          measures.set(model, createPanelMeasure(model, toolName, projectedSchema, response.hintsEnabled))
        }
        const measure = measures.get(model)
        for (const group of groups) {
          for (const tool of group.tools) Object.assign(tool, measure([tool]))
          Object.assign(group, measure(group.tools))
        }
        for (const plugin of response.plugins) Object.assign(plugin, measure(plugin.tools))
        response.categories = categoryRows(groups, measure)
        if (writing) {
          writeSelection(response.eager, selection.groups, selection.tools, selection.assignments, selection.compression,
            selection.categories, selection.presets, selection)
          if (updatingCompression) compression.configure(selection.compression)
        }
        if (admitted) {
          if (kifuBackend) response.kifu = kifuBackend.snapshot()
          response.compression = compression.snapshot()
          response.preset = preset
          response.presets = Array.from(roster, ([id, name]) => ({ id, name, custom: custom(id) }))
          response.usage = usage.snapshot(ctx, preset)
          if (ptcSlim !== undefined) response.ptcSlim = ptcSlim.snapshot()
          if (adaptive !== undefined) response.adaptive = adaptive.snapshot()
        }
        reply(res, 200, response)
      } catch (error) {
        reply(res, error instanceof RequestTooLarge ? 413 : 400, { ok: false, message: errorMessage(error) })
      }
    }, 'panel api')
  })
}
