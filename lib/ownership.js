import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parse } from 'acorn'
import { parseDocument } from 'yaml'

const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_:.\-]{0,199}$/
const PACKAGE_NAME = /^(?:@[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+$/
const JS_FILE = /\.(?:[cm]?js)$/i
const MAX_FILES = 192
const MAX_FILE_BYTES = 8_000_000
const MAX_PACKAGE_BYTES = 16_000_000
const MAX_MANIFEST_BYTES = 256 * 1024
const FILE_CACHE_LIMIT = 1024
const SKIP_DIR = /^(?:node_modules|assets|vendor|tests?|__tests__|examples?|docs?|fixtures?)$/i
const SKIP_FILE = /^(?:client|browser)(?:[.-]|$)|\.test\.|\.spec\./i
const DEFINE_TOOL = /^defineTool(?:\$?[0-9]+)?$/
const MCP_CLIENT = '@deepseek-ai/dsh-mcp-client'
const fileCache = new Map()

export function clearOwnershipCache() {
  fileCache.clear()
}

function keyOf(node) {
  if (!node) return undefined
  if (node.type === 'Identifier') return node.name
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
}

function memberKey(node) {
  if (node?.type !== 'MemberExpression') return undefined
  if (node.computed && node.property.type !== 'Literal') return undefined
  return keyOf(node.property)
}

function fieldsOf(node) {
  const fields = new Map()
  for (const prop of node.properties) {
    if (prop.type !== 'Property' || prop.kind !== 'init' || (prop.computed && prop.key.type !== 'Literal')) continue
    fields.set(keyOf(prop.key), prop)
  }
  return fields
}

function nameOf(fields, constants) {
  const node = fields.get('name')?.value
  const name = node?.type === 'Identifier' ? constants.get(node.name) : node?.value
  if (typeof name === 'string' && TOOL_NAME.test(name)) return name
}

function fingerprint(fn) {
  if (typeof fn !== 'function') return undefined
  const text = Function.prototype.toString.call(fn).trim()
  return text.length >= 32 && text.length <= 16_384 && !text.includes('[native code]') ? text : undefined
}

function callbackSource(prop, source) {
  const value = prop?.value
  if (value?.type !== 'FunctionExpression' && value?.type !== 'ArrowFunctionExpression') return undefined
  const start = prop.method ? prop.start : value.start
  const text = source.slice(start, value.end).trim()
  if (text.length >= 32 && text.length <= 16_384) return text
}

function registryVariable(node) {
  return node?.type === 'CallExpression' && memberKey(node.callee) === 'get'
    && node.arguments[0]?.type === 'Literal' && node.arguments[0].value === 'tools'
}

/** Parse package JS as data. Function bodies are compared by source and never invoked. */
function sourceEvidence(source) {
  const names = new Set(), callbacks = new Map(), descriptions = new Map()
  if (!/\b(?:execute|defineTool\w*|register)\b/.test(source)) return { names, callbacks, descriptions }
  let tree
  try {
    tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowReturnOutsideFunction: true })
  } catch { return { names, callbacks, descriptions } }

  const definitions = new Set()
  const registryVars = new Set()
  const direct = []
  const descriptors = []
  const calls = []
  const bindings = new Map(), functionNames = new Map(), constants = new Map()
  const pending = [{ node: tree, fn: null, immutable: false }]
  while (pending.length) {
    const { node, fn: outerFunction, immutable } = pending.pop()
    const fn = /Function(?:Expression|Declaration)$/.test(node.type) ? node : outerFunction
    if (node.type === 'ImportSpecifier' && keyOf(node.imported) === 'defineTool') definitions.add(node.local.name)
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
      const name = node.id.name
      if (registryVariable(node.init) || memberKey(node.init) === 'tools') registryVars.add(name)
      if (/FunctionExpression$/.test(node.init?.type ?? '')) functionNames.set(node.init, name)
      const literal = immutable && node.init?.type === 'Literal' && typeof node.init.value === 'string'
      constants.set(name, !constants.has(name) && literal ? node.init.value : null)
      if (node.init?.type === 'ObjectExpression') {
        bindings.set(name, bindings.has(name) ? null : node.init)
      }
    }
    if (node.type === 'CallExpression' && node.arguments.length) calls.push({ call: node, fn })
    if (node.type === 'Property' && (!node.computed || node.key.type === 'Literal') && node.value.type === 'ObjectExpression') {
      const name = keyOf(node.key)
      if (name && TOOL_NAME.test(name)) {
        const fields = fieldsOf(node.value)
        const description = fields.get('description')?.value
        if (fields.has('parameters') && description?.type === 'Literal' && typeof description.value === 'string'
          && description.value.length >= 24) appendClaim(descriptions, name, description.value.trim())
      }
    }
    if (node.type === 'ObjectExpression') {
      const fields = fieldsOf(node)
      if (fields.has('name') && fields.has('execute') && (fields.has('parameters') || fields.has('output'))
        && (fields.has('description') || fields.has('output'))) direct.push(fields)
      if (fields.has('name') && fields.has('parameters') && fields.has('description')) descriptors.push(fields)
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child) {
          if (typeof item?.type === 'string') pending.push({ node: item, fn, immutable: node.type === 'VariableDeclaration' && node.kind === 'const' })
        }
      } else if (typeof child?.type === 'string') pending.push({ node: child, fn })
    }
  }
  const isRegistration = callee => memberKey(callee) === 'register' && (memberKey(callee.object) === 'tools'
    || registryVars.has(callee.object?.name) || registryVariable(callee.object))
  const forwarders = new Set()
  for (const { call, fn } of calls) {
    if (!fn || !isRegistration(call.callee)) continue
    const name = fn.id?.name ?? functionNames.get(fn)
    const arg = call.arguments[0]
    if (name && arg.type === 'Identifier' && fn.params.some(param => param.type === 'Identifier' && param.name === arg.name)) {
      forwarders.add(name)
    }
  }
  for (const { call } of calls) {
    const callee = call.callee
    const named = callee.type === 'Identifier' ? callee.name : memberKey(callee)
    const isDefinition = typeof named === 'string' && (DEFINE_TOOL.test(named) || definitions.has(named))
    const forwarded = callee.type === 'Identifier' && forwarders.has(named)
    if (!isDefinition && !forwarded && !isRegistration(callee)) continue
    let arg = call.arguments[0]
    if (!isDefinition) {
      for (let depth = 0; depth < 3 && arg?.type === 'CallExpression'; depth++) arg = arg.arguments[0]
    }
    const object = arg?.type === 'Identifier' ? bindings.get(arg.name) : arg
    if (object?.type !== 'ObjectExpression') continue
    const fields = fieldsOf(object)
    if (arg === call.arguments[0] || fields.has('parameters') || fields.has('output')) direct.push(fields)
  }
  for (const fields of descriptors) {
    const name = nameOf(fields, constants)
    const description = fields.get('description')?.value
    if (name && description?.type === 'Literal' && typeof description.value === 'string'
      && description.value.length >= 24) appendClaim(descriptions, name, description.value.trim())
  }
  for (const fields of direct) {
    const name = nameOf(fields, constants)
    if (!name) continue
    names.add(name)
    // Bundled defineTool implementations all wrap callbacks the same way.
    // A callback with a computed tool name cannot claim an unrelated live tool.
    const callback = callbackSource(fields.get('execute'), source)
    if (callback) appendClaim(callbacks, callback, name)
  }
  return { names, callbacks, descriptions }
}

export function declaredToolNames(source) {
  return sourceEvidence(source).names
}

function within(root, file) {
  const rel = relative(root, file)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

function packageDirectory(profileDir, moduleName) {
  if (typeof moduleName !== 'string' || !PACKAGE_NAME.test(moduleName) || moduleName.includes('..') || moduleName === '.') return
  if (profileDir) {
    const candidate = join(profileDir, 'node_modules', moduleName)
    try { return realpathSync(candidate) } catch { /* Try the module resolver. */ }
  }
  const origins = profileDir ? [join(profileDir, 'package.json'), import.meta.url] : [import.meta.url]
  for (const origin of origins) {
    const require = createRequire(origin)
    try { return realpathSync(dirname(require.resolve(moduleName + '/package.json'))) }
    catch { /* Some packages export just the entry point. */ }
    try {
      let dir = dirname(require.resolve(moduleName))
      for (let n = 0; n < 8; n++) {
        if (readManifest(dir)?.name === moduleName) return realpathSync(dir)
        const parent = dirname(dir)
        if (parent === dir) break
        dir = parent
      }
    } catch { /* Try the next resolution origin. */ }
  }
}

function readManifest(dir) {
  const file = join(dir, 'package.json')
  try {
    if (statSync(file).size <= MAX_MANIFEST_BYTES) return JSON.parse(readFileSync(file, 'utf8'))
  } catch { /* Local development packages can omit the manifest. */ }
}

function cachedEvidence(file, stat) {
  const key = [stat.mtimeMs, stat.ctimeMs, stat.size, stat.ino].join('/')
  const cached = fileCache.get(file)
  if (cached?.key === key) return cached.evidence
  const evidence = sourceEvidence(readFileSync(file, 'utf8'))
  fileCache.delete(file)
  if (fileCache.size >= FILE_CACHE_LIMIT) fileCache.delete(fileCache.keys().next().value)
  fileCache.set(file, { key, evidence })
  return evidence
}

function scanPackage(root, manifest) {
  const names = new Set(), callbacks = new Map(), descriptions = new Map(), seen = new Set()
  let bytes = 0, files = 0
  const exhausted = () => files >= MAX_FILES || bytes >= MAX_PACKAGE_BYTES
  function scanFile(candidate) {
    if (exhausted() || !JS_FILE.test(candidate)) return
    try {
      const file = realpathSync(candidate)
      if (!within(root, file) || seen.has(file)) return
      seen.add(file)
      const stat = statSync(file)
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES || bytes + stat.size > MAX_PACKAGE_BYTES) return
      files++
      bytes += stat.size
      const evidence = cachedEvidence(file, stat)
      for (const name of evidence.names) names.add(name)
      for (const [callback, toolNames] of evidence.callbacks) {
        for (const name of toolNames) appendClaim(callbacks, callback, name)
      }
      for (const [name, values] of evidence.descriptions) {
        for (const description of values) appendClaim(descriptions, name, description)
      }
    } catch { /* Unreadable files carry no evidence. */ }
  }
  const entryDirs = new Set()
  const entries = [manifest?.main, manifest?.module, 'index.js', 'index.mjs', 'index.cjs', 'lib/index.js', 'dist/index.js']
  for (const entry of entries) {
    if (typeof entry !== 'string' || !entry || !within(root, resolve(root, entry))) continue
    const path = resolve(root, entry)
    scanFile(path)
    if (dirname(path) !== root) entryDirs.add(dirname(path))
  }
  function visit(dir, depth) {
    if (exhausted() || depth > 4) return
    let children
    try {
      if (!within(root, realpathSync(dir))) return
      children = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    } catch { return }
    for (const child of children) {
      if (exhausted()) break
      if (child.name.startsWith('.') || SKIP_DIR.test(child.name)) continue
      const path = join(dir, child.name)
      if (child.isDirectory()) visit(path, depth + 1)
      else if (child.isFile() && !SKIP_FILE.test(child.name)) scanFile(path)
    }
  }
  for (const path of ['lib', 'dist', 'src/server']) entryDirs.add(join(root, path))
  for (const dir of entryDirs) visit(dir, 0)
  // Single-file and root-level ESM packages need the same coverage as lib/ and dist/.
  if (!exhausted()) {
    try {
      for (const file of readdirSync(root, { withFileTypes: true })) {
        if (file.isFile() && !SKIP_FILE.test(file.name)) scanFile(join(root, file.name))
      }
    } catch { /* Use the declarations already found. */ }
  }
  return { names, callbacks, descriptions }
}

export function packageDeclarations(profileDir, moduleName) {
  const root = packageDirectory(profileDir, moduleName)
  return root ? scanPackage(root, readManifest(root)).names : new Set()
}

/** Read only literal server declarations from the bundle's patch. */
function bundleServers(root, manifest, liveMcp) {
  const paths = manifest?.dsh?.bundle?.patch
  const servers = new Set()
  for (const path of Array.isArray(paths) ? paths : [paths]) {
    if (typeof path !== 'string') continue
    try {
      const file = realpathSync(resolve(root, path))
      if (!within(root, file) || statSync(file).size > MAX_MANIFEST_BYTES) continue
      const doc = parseDocument(readFileSync(file, 'utf8'), { logLevel: 'silent' })
      if (doc.errors.length) continue
      const patches = doc.toJS({ maxAliasCount: 0 })
      for (const patch of Array.isArray(patches) ? patches : [patches]) {
        if (!Array.isArray(patch?.insert)) continue
        for (const row of patch.insert) {
          if (row?.name !== MCP_CLIENT || row.disabled) continue
          const server = liveMcp.has(row.id) ? liveMcp.get(row.id) : row.config?.serverName
          if (typeof server === 'string' && server) servers.add(server)
        }
      }
    } catch { /* Invalid bundle metadata carries no evidence. */ }
  }
  return servers
}

function appendClaim(claims, key, value) {
  let list = claims.get(key)
  if (!list) claims.set(key, list = new Set())
  list.add(value)
}

/** Match the current registry to installed declarations, callbacks and MCP bundles. */
export function scanToolOwnership(index, plugins, profileDir, liveMcp = new Map(), resolvePackage) {
  const byModule = new Map(plugins.map(plugin => [plugin.module, plugin]))
  const source = new Map(), runtime = new Map(), mcp = new Map()
  const callbacks = new Map()
  for (const [name, definition] of index) {
    if (name.startsWith('mcp__')) continue
    const text = fingerprint(definition?.execute)
    if (text) appendClaim(callbacks, text, name)
  }
  for (const plugin of byModule.values()) {
    if (plugin.configured === false) continue
    let resolved
    try { resolved = resolvePackage?.(plugin.module) } catch { /* Older hosts may omit package resolution. */ }
    let root
    if (typeof resolved?.manifestPath === 'string' && resolved.manifest?.name === plugin.module) {
      try { root = realpathSync(dirname(resolved.manifestPath)) } catch { /* Try Node resolution. */ }
    }
    root ??= packageDirectory(profileDir, plugin.module)
    if (!root) continue
    const manifest = resolved?.manifest?.name === plugin.module ? resolved.manifest : readManifest(root)
    const evidence = scanPackage(root, manifest)
    for (const name of evidence.names) if (index.has(name)) appendClaim(source, name, plugin.module)
    for (const [callback, toolNames] of evidence.callbacks) {
      for (const name of callbacks.get(callback) ?? []) {
        if (toolNames.has(name)) appendClaim(runtime, name, plugin.module)
      }
    }
    for (const [name, descriptions] of evidence.descriptions) {
      const description = index.get(name)?.description
      if (typeof description === 'string' && descriptions.has(description.trim())) appendClaim(runtime, name, plugin.module)
    }
    for (const server of bundleServers(root, manifest, liveMcp)) appendClaim(mcp, server, plugin.module)
  }

  function owner(module, evidence) {
    const plugin = byModule.get(module)
    return { kind: 'plugin', module, title: plugin.title, evidence, ...(plugin.firstParty ? { firstParty: true } : {}) }
  }
  const discovered = new Map()
  for (const name of index.keys()) {
    const match = /^mcp__(.+?)__/.exec(name)
    if (match) {
      const server = match[1]
      const candidates = [...mcp.get(server) ?? []].sort()
      const linked = candidates.length === 1 ? owner(candidates[0], 'bundle') : undefined
      discovered.set(name, { ...linked, kind: 'mcp', server, ...(candidates.length > 1 ? { candidates } : {}) })
      continue
    }
    const live = runtime.get(name)
    const candidates = [...(live ?? source.get(name) ?? [])].sort()
    const result = candidates.length === 1 ? owner(candidates[0], live ? 'runtime' : 'source')
      : candidates.length > 1 ? { kind: 'ambiguous', candidates } : { kind: 'unknown' }
    discovered.set(name, result)
  }
  return (assignments = {}) => {
    if (!Object.keys(assignments).length) return discovered
    const owners = new Map(discovered)
    for (const [name, module] of Object.entries(assignments)) {
      if (owners.has(name) && byModule.has(module)) owners.set(name, owner(module, 'manual'))
    }
    return owners
  }
}

export function resolveToolOwners(index, plugins, profileDir, assignments = {}) {
  return scanToolOwnership(index, plugins, profileDir)(assignments)
}
