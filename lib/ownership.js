/** Best-effort ownership evidence without changing the tool registry. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Extract literal first-field names from defineTool({ name: '...' }) calls. */
export function declaredToolNames(source) {
  const found = new Set()
  const tokens = /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|[A-Za-z_$][A-Za-z0-9_$]*|[^\s]/g
  let match, state = 0
  while (source.length <= 4_000_000 && (match = tokens.exec(source)) !== null) {
    const raw = match[0]
    if (raw.startsWith('//') || raw.startsWith('/*')) continue
    const quote = raw[0], quoted = quote === '"' || quote === "'"
    const literal = quoted && !raw.includes('\\') ? raw.slice(1, -1) : ''
    const word = /^[A-Za-z_$]/.test(raw)
    const begin = word && /^defineTool(?:[$]?[0-9]+)?$/.test(raw)
    if (state === 0) state = begin ? 1 : 0
    else if (state === 1) state = raw === '(' ? 2 : (begin ? 1 : 0)
    else if (state === 2) state = raw === '{' ? 3 : (begin ? 1 : 0)
    else if (state === 3) state = raw === 'name' || literal === 'name' ? 4 : (begin ? 1 : 0)
    else if (state === 4) state = raw === ':' ? 5 : (begin ? 1 : 0)
    else { if (/^[A-Za-z][A-Za-z0-9_]{0,199}$/.test(literal)) found.add(literal); state = begin ? 1 : 0 }
  }
  // These literal declarations are evidence, not proof of runtime registration.
  const comments = [...source.matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/g)].map(match => [match.index, match.index + match[0].length])
  const outsideComment = (index, cursor) => {
    while (cursor.i < comments.length && comments[cursor.i][1] <= index) cursor.i += 1
    return cursor.i >= comments.length || comments[cursor.i][0] > index
  }
  const direct = /\bdefineTool(?:[$]?[0-9]+)?\s*\(\s*\{\s*name\s*:\s*(['"])([A-Za-z][A-Za-z0-9_]{0,199})\1/g
  let hit, cursor = { i: 0 }
  while ((hit = direct.exec(source)) !== null) if (outsideComment(hit.index, cursor)) found.add(hit[2])
  const registered = new Set()
  const registrations = /\b[A-Za-z_$][\w$]*\.tools\.register\s*\(\s*([A-Za-z_$][\w$]*)\s*(?=[,)])/g
  cursor = { i: 0 }
  while ((hit = registrations.exec(source)) !== null) if (outsideComment(hit.index, cursor)) registered.add(hit[1])
  const objects = /\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*\{\s*name\s*:\s*(['"])([A-Za-z][A-Za-z0-9_]{0,199})\2/g
  cursor = { i: 0 }
  while ((hit = objects.exec(source)) !== null) if (registered.has(hit[1]) && outsideComment(hit.index, cursor)) found.add(hit[3])
  return found
}
const declarationCache = new Map()
export function clearOwnershipCache() { declarationCache.clear() }
const MAX_FILES = 45, MAX_FILE_BYTES = 8_000_000, MAX_TOTAL_BYTES = 10_000_000

/** Read only package entry/source directories; never execute plugin code. */
export function packageDeclarations(profileDir, moduleName) {
  if (!profileDir || typeof moduleName !== 'string' || !/^(?:@[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+$/.test(moduleName) || moduleName.includes('..')) return new Set()
  const root = join(profileDir, 'node_modules', moduleName), key = root
  if (declarationCache.has(key)) return declarationCache.get(key)
  const found = new Set()
  if (!existsSync(root)) return found
  declarationCache.set(key, found)
  let files = 0, bytes = 0
  const seenFiles = new Set()
  const scanFile = path => {
    if (seenFiles.has(path)) return
    seenFiles.add(path)
    if (files >= MAX_FILES || bytes >= MAX_TOTAL_BYTES || !/\.(?:js|mjs|cjs)$/.test(path)) return
    try {
      const size = statSync(path).size
      if (size > MAX_FILE_BYTES || bytes + size > MAX_TOTAL_BYTES) return
      files += 1; bytes += size
      for (const name of declaredToolNames(readFileSync(path, 'utf8'))) found.add(name)
    } catch { /* unreadable source is not evidence of ownership */ }
  }
  const visit = (dir, depth) => {
    if (depth > 3 || files >= MAX_FILES || bytes >= MAX_TOTAL_BYTES) return
    let entries; try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || /^(?:node_modules|assets|vendor|test|tests|__tests__|examples)$/.test(entry.name)) continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) visit(path, depth + 1)
      else if (entry.isFile() && !/^(?:client|browser)(?:[.-]|$)/i.test(entry.name)) scanFile(path)
    }
  }
  for (const entry of ['index.js', 'index.mjs', 'index.cjs', 'lib/index.js', 'lib/index.mjs', 'dist/index.js']) if (existsSync(join(root, entry))) scanFile(join(root, entry))
  for (const dir of ['lib', 'dist', 'src/server']) visit(join(root, dir), 0)
  return found
}

/** Map live tool names to user-confirmed, uniquely declared, MCP, or unknown sources. */
export function resolveToolOwners(index, plugins, profileDir, assignments = {}) {
  const byModule = new Map(plugins.map(plugin => [plugin.module, plugin]))
  const claims = new Map()
  for (const plugin of plugins) {
    if (plugin.module.startsWith('@deepseek-ai/')) continue
    for (const name of packageDeclarations(profileDir, plugin.module)) {
      if (!index.has(name)) continue
      const list = claims.get(name) || []
      list.push(plugin.module); claims.set(name, list)
    }
  }
  const owners = new Map()
  for (const name of index.keys()) {
    const assigned = assignments[name], plugin = byModule.get(assigned)
    if (plugin) { owners.set(name, { kind: 'plugin', module: plugin.module, title: plugin.title, evidence: 'manual' }); continue }
    const mcp = /^mcp__([^_]+)__/.exec(name)
    if (mcp) { owners.set(name, { kind: 'mcp', server: mcp[1] }); continue }
    const candidates = claims.get(name) || []
    if (candidates.length === 1) {
      const owner = byModule.get(candidates[0])
      owners.set(name, { kind: 'plugin', module: owner.module, title: owner.title, evidence: 'source' })
    } else if (candidates.length > 1) owners.set(name, { kind: 'ambiguous', candidates })
    else owners.set(name, { kind: 'unknown' })
  }
  return owners
}
