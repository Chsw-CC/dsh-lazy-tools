/**
 * Sidebar control panel: choose which tool groups stay eager.
 *
 * The Settings service only serves namespaces that declare a volatile field,
 * and a plugin's own page must register into a slot its host page declares.
 * Both are fragile for a plugin that ships its own surface, so this panel is
 * self-contained: a web route serves the page and a small JSON API, and the
 * page is one HTML document with no build step.
 *
 * The selection lives as JSON under the DSH home, not in the Cordis patch: the
 * patch is the deployment's composition, and rewriting it would reorder a
 * user's file. The plugin merges this file over the configured eager list when
 * it installs a view, so a change applies to the next session.
 */

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { estimateTokens, matchesPattern, parameterSignature } from './catalog.js'
import { maxHintTokens } from './discovery.js'
import { isChinese } from './translation.js'
import { deferralRisk, isNativeOnly } from './tool-policy.js'
import { validPreset } from './presets.js'
import { categoryOf } from './categories.js'

export { isNativeOnly }

export function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

/** Where the panel's selection lives. */
export function selectionPath() {
  return join(dshHome(), 'plugins-data', 'dsh-lazy-tools', 'eager.json')
}

/**
 * Read the saved selection.
 * Old selections with no preset overrides remain the global default.
 */
export function readSelection() {
  const empty = () => Object.create(null)
  try {
    const parsed = JSON.parse(readFileSync(selectionPath(), 'utf8'))
    const eager = Array.isArray(parsed?.eager)
      ? parsed.eager.filter(entry => typeof entry === 'string' && entry.length > 0)
      : undefined
    const readMap = (value, valid) => {
      const result = empty()
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [key, entry] of Object.entries(value)) {
          if (key.length > 0 && key.length < 200 && valid(entry)) result[key] = entry
        }
      }
      return result
    }
    const mode = value => value === 'eager' || value === 'lazy'
    const rules = row => ({ groups: readMap(row?.groups, mode), tools: readMap(row?.tools, mode),
      categories: readMap(row?.categories, mode) })
    const presets = empty()
    for (const [id, row] of Object.entries(parsed?.presets ?? {})) {
      if (validPreset(id) && row && typeof row === 'object' && !Array.isArray(row)) presets[id] = rules(row)
    }
    const noDefer = Array.isArray(parsed?.noDefer)
      ? parsed.noDefer.filter(value => typeof value === 'string' && value.length > 0) : undefined
    return { eager, ...rules(parsed), presets, projects: parsed?.projects, noDefer,
      compression: parsed?.compression,
      assignments: readMap(parsed?.assignments, value => typeof value === 'string' && value.length > 0 && value.length < 200) }
  } catch {
    return { eager: undefined, groups: empty(), categories: empty(), tools: empty(), presets: empty(), assignments: empty() }
  }
}

/**
 * Persist a selection.
 * @param {string[]} eager - tool names and star patterns kept eager.
 * @returns {void}
 */
export function writeSelection(eager, groups = {}, tools = {}, assignments = {}, compression, categories = {}, presets = {}, { projects, noDefer } = {}) {
  const path = selectionPath()
  mkdirSync(dirname(path), { recursive: true })
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, JSON.stringify({ eager, groups, tools, assignments, compression, categories, presets, projects, noDefer }, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    renameSync(temp, path)
  } catch (error) {
    try { unlinkSync(temp) } catch { /* Preserve the original write error. */ }
    throw error
  }
}

/**
 * Expand names and patterns against the live registry.
 * @param {string[]} patterns - names and star patterns.
 * @param {Map<string, any>} index - live tool index.
 * @returns {Set<string>} resolved tool names.
 */
export function expandPatterns(patterns, index) {
  const names = new Set()
  for (const pattern of patterns) {
    if (!pattern.includes('*')) {
      names.add(pattern)
      continue
    }
    for (const name of index.keys()) if (matchesPattern(name, pattern)) names.add(name)
  }
  return names
}

/**
 * The group a tool name belongs to in the panel.
 * @param {string} name - tool name.
 * @returns {string} group key.
 */
export function groupKey(name) {
  const at = name.indexOf('_')
  return at > 0 ? name.slice(0, at) : name
}

/** Apply per-group choices after configured and automatically protected tools. */
export function applyGroupChoices(index, allowed, choices, protectedNames, toolChoices = {}, categories = {}) {
  const names = new Set(allowed)
  const byCategory = Object.keys(categories).length > 0
  for (const name of index.keys()) {
    const mode = toolChoices[name] ?? choices[groupKey(name)]
      ?? (byCategory ? categories[categoryOf(name, index.get(name)?.description)] : undefined)
    if (mode === 'eager') names.add(name)
    if (mode === 'lazy' && !protectedNames.has(name)) names.delete(name)
  }
  return [...names]
}

// Use the same projection as the withheld-token total. Keep parameter names,
// descriptions and schemas out of the new API fields, even for public reads.
export function createPanelMeasure(index, toolName, project, suggest) {
  const rows = new Map()
  for (const [name, definition] of index) {
    if (name === toolName) continue
    try {
      const schema = project(definition)
      const tokens = estimateTokens(JSON.stringify(schema))
      const signature = suggest ? parameterSignature(schema.parameters) : ''
      if (tokens) rows.set(name, { name, signature, tokens })
    } catch { /* A missing measurement must not break access settings. */ }
  }

  // Measure the full scope of the button, independent of search or current mode.
  return tools => {
    const candidates = []
    let tokens = 0, schemaTokens = 0
    let complete = true
    for (const tool of tools) {
      if (tool.mode === 'unavailable') continue
      const row = rows.get(tool.name)
      if (!row) {
        if (!tool.protected) return {}
        complete = false
        continue
      }
      tokens += row.tokens
      if (suggest && !tool.protected) {
        candidates.push(row)
        schemaTokens += row.tokens
      }
    }
    const result = complete ? { tokens } : {}
    const hintTokens = maxHintTokens(toolName, candidates)
    if (schemaTokens) result.deferCost = { hintTokens, schemaTokens }
    return result
  }
}

/**
 * Group the live registry for the panel.
 * @param {Map<string, any>} index - live tool index.
 * @param {string[]} eagerPatterns - effective eager list.
 * @param {string} toolName - the toolbox itself, never offered.
 * @param {Array<object>} [catalog] - pluginCatalog rows, for attribution.
 * @param {Map<string, any>} [owners] - attribution by global tool name.
 * @param {Set<string>} [protectedNames] - tools that must remain direct.
 * @param {Map<string, any>} [model] - definitions offered before our own mask.
 * @param {Map<string, any>} [editable] - definitions in a scope with the toolbox.
 * @returns {Array<object>} rows, largest group first.
 */
export function buildGroups(index, eagerPatterns, toolName, catalog, owners = new Map(), protectedNames = new Set(),
  model = index, editable = model) {
  const eager = expandPatterns(eagerPatterns, index)
  const groups = new Map()
  for (const name of index.keys()) {
    if (name === toolName) continue
    const key = groupKey(name)
    let row = groups.get(key)
    if (row === undefined) {
      row = { key, count: 0, eager: [], lazy: [], unavailable: [] }
      groups.set(key, row)
    }
    row.count += 1
    if (!model.has(name)) row.unavailable.push(name)
    else if (eager.has(name) || !editable.has(name)) row.eager.push(name)
    else row.lazy.push(name)
  }
  const rows = []
  for (const row of groups.values()) {
    const mode = row.eager.length ? (row.lazy.length ? 'partial' : 'eager')
      : row.lazy.length ? 'lazy' : 'unavailable'
    const owner = catalog === undefined
      ? undefined
      : pluginForGroup(row.key, catalog)
    rows.push({
      key: row.key,
      count: row.count,
      mode,
      eager: row.eager.sort(),
      lazy: row.lazy.sort(),
      unavailable: row.unavailable.sort(),
      tools: row.eager.concat(row.lazy, row.unavailable).sort().map(name => {
        const raw = index.get(name)?.description
        const description = typeof raw === 'string' ? raw : ''
        const locked = protectedNames.has(name) || !editable.has(name)
        const sent = model.has(name)
        return {
          name,
          description,
          canTranslate: Boolean(description.trim()) && !isChinese(description),
          mode: !sent ? 'unavailable' : eager.has(name) || !editable.has(name) ? 'eager' : 'lazy',
          protected: locked,
          ...(sent && !eager.has(name) && editable.has(name) && index.get(name)?.deferLoading === true ? { hostDeferred: true } : {}),
          ...(!editable.has(name) ? { readOnly: true } : {}),
          risk: sent ? deferralRisk(name, description, locked) : undefined,
          category: categoryOf(name, description),
          ...(isNativeOnly(name) ? { nativeOnly: true } : {}),
          ...(name === 'propose_action' ? { globalSkill: index.has('skill') } : {}),
          owner: owners.get(name) ?? { kind: 'unknown' },
        }
      }),
      plugin: owner === undefined ? undefined : {
        id: owner.id,
        module: owner.module,
        title: owner.title,
        version: owner.version,
        description: owner.description,
        intro: owner.intro,
        repository: owner.repository,
        homepage: owner.homepage,
        author: owner.author,
        spec: owner.spec,
        origin: owner.origin,
      },
    })
  }
  return rows.sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1))
}

/**
 * What the panel stores for one toggled group.
 * @param {{key: string, count: number, eager: string[], lazy: string[]}} group - panel row.
 * @param {boolean} on - whether the group should be eager.
 * @returns {string[]} names, or one pattern for a large group.
 */
/** Words in almost every plugin name that identify nothing. */
const GENERIC_ROOTS = new Set([
  'dsh', 'cordis', 'plugin', 'client', 'host', 'api', 'core', 'base', 'shared', 'common',
  'tool', 'tools', 'server', 'app', 'bundle', 'provider', 'service', 'ui',
])

/**
 * The distinctive word roots a plugin module contributes to tool names.
 * @param {string} moduleName - Loader module specifier.
 * @returns {string[]} lower-case roots.
 */
export function rootsOf(moduleName) {
  let name = String(moduleName || '').toLowerCase()
  const slash = name.lastIndexOf('/')
  if (slash >= 0) name = name.slice(slash + 1)
  name = name.replace(/^(?:dsh|cordis)-(?:client-ui-|client-|host-|api-|tool-|plugin-)?/, '')
  return name.split(/[^a-z0-9]+/).filter(root => root.length >= 2 && !GENERIC_ROOTS.has(root))
}

/** Package facts, cached per module specifier. */
const PACKAGE_CACHE = new Map()

/**
 * Read a package's name and description without importing it.
 * @param {string} moduleName - module specifier from the Loader.
 * @returns {{title: string, description: string}} what its manifest declares.
 */
/**
 * Where a plugin was installed from, read off the profile's dependency spec.
 *
 * The spec is the honest answer: a version range means the registry, a `file:`
 * path means this machine, and a `github:` ref means a repository. Nothing here
 * guesses - a spec this function does not recognise is reported as unknown.
 * @param {string} [spec] - dependency specifier from the profile manifest.
 * @returns {{kind: string, label: string, detail: string, href?: string}} origin.
 */
export function originOfSpec(spec) {
  if (typeof spec !== 'string' || spec.length === 0) {
    return { kind: 'unknown', label: 'unknown', detail: '' }
  }
  const value = spec.trim()
  if (value.startsWith('file:') || value.startsWith('link:')) {
    return { kind: 'local', label: 'local', detail: value.replace(/^(?:file|link):/, '') }
  }
  const github = value.match(/github:([^#]+)/) || value.match(/github\.com[/:]([^#]+?)(?:\.git)?(?:#.*)?$/)
  if (github !== null) {
    const owner = github[1].replace(/^\/+/, '').replace(/\.git$/, '')
    return { kind: 'github', label: 'GitHub', detail: owner, href: 'https://github.com/' + owner }
  }
  if (value.startsWith('git+') || value.startsWith('git@') || value.startsWith('git:')) {
    const url = value.replace(/^git\+/, '').split('#')[0]
    return { kind: 'git', label: 'Git', detail: url, href: url.startsWith('http') ? url : undefined }
  }
  if (value.startsWith('workspace:')) {
    return { kind: 'workspace', label: 'workspace', detail: value.replace(/^workspace:/, '') }
  }
  if (/^(?:npm:|[~^*<>=0-9v]|latest$|next$)/i.test(value)) return { kind: 'npm', label: 'npm', detail: value }
  return { kind: 'unknown', label: 'unknown', detail: '' }
}

/**
 * The repository a package declares, normalised for a link.
 * @param {any} repository - manifest repository field.
 * @returns {string} an https URL, or an empty string.
 */
export function repositoryUrl(repository) {
  const raw = typeof repository === 'string'
    ? repository
    : (repository !== null && typeof repository === 'object' && typeof repository.url === 'string' ? repository.url : '')
  if (raw.length === 0) return ''
  const url = raw.replace(/^git\+/, '').replace(/^git@github\.com:/, 'https://github.com/')
  const cleaned = url.endsWith('.git') ? url.slice(0, -4) : url
  return /^https?:\/\//i.test(cleaned) ? cleaned : ''
}

/** Keep an opening README paragraph bounded without hiding ordinary descriptions. */
const INTRO_MAX = 8000

/** Extract a readable lead paragraph and omit README tables and media. */
export function readmeIntroduction(markdown) {
  const text = String(markdown || '')
    .replace(/\r\n/g, '\n')
    .replace(/^\uFEFF?---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/, '')
    .replace(/<!--[^]*?-->/g, '')
    .replace(/^[ \t]*(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*(?:\n|$)/gm, '\n\n')
  for (const block of text.split(/\n\s*\n/)) {
    const paragraph = block.trim().replace(/^(?:#{1,6}[ \t]+[^\n]*\n)+/, '')
    if (!paragraph || /^(?:#|\s*\||<table\b|\x60{3}|~{3})/i.test(paragraph)
      || /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*\|/m.test(paragraph)) continue
    if (/^>\s*(?:\*\*)?(?:仓库|repository|repo|github)(?=\s|[:：*]|$)/i.test(paragraph)) continue
    const plain = paragraph
      .replace(/^>\s?/gm, '')
      .replace(/!\[[^\]\n]*\]\([^\n)]*\)/g, '')
      .replace(/\[([^\]\n]*)\]\([^\n)]*\)/g, '$1')
      .replace(/<\/?(?:br|p|div)\b[^>]*>/gi, ' ')
      .replace(/<\/?[a-z][^<>]*>/gi, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\x60([^\x60]+)\x60/g, '$1')
      .replace(/&(?:nbsp|#160);/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (plain.length < 20 || !/\p{L}/u.test(plain)) continue
    return plain.length > INTRO_MAX ? plain.slice(0, INTRO_MAX - 1) + '…' : plain
  }
  return ''
}

function readmeIntro(dir, names) {
  for (const name of names) {
    try {
      const intro = readmeIntroduction(readFileSync(join(dir, name), 'utf8'))
      if (intro) return intro
    } catch { /* Try the next README. */ }
  }
  return ''
}

export function packageFacts(moduleName, profileDir) {
  const key = JSON.stringify([profileDir, moduleName])
  if (PACKAGE_CACHE.has(key)) return PACKAGE_CACHE.get(key)
  const facts = { title: String(moduleName || ''), version: '', description: '', intro: '', introZh: '', repository: '', homepage: '', author: '' }
  PACKAGE_CACHE.set(key, facts)
  try {
    const origins = profileDir ? [join(profileDir, 'package.json'), import.meta.url] : [import.meta.url]
    let manifestPath
    for (const origin of origins) {
      const require = createRequire(origin)
      try {
        manifestPath = require.resolve(moduleName + '/package.json')
      } catch {
        // Some bundles export their entry without exporting the manifest.
        try {
          let dir = dirname(require.resolve(moduleName))
          for (let i = 0; i < 6; i += 1) {
            const candidate = join(dir, 'package.json')
            if (existsSync(candidate) && JSON.parse(readFileSync(candidate, 'utf8')).name === moduleName) {
              manifestPath = candidate
              break
            }
            const parent = dirname(dir)
            if (parent === dir) break
            dir = parent
          }
        } catch { /* Try the other resolution origin. */ }
      }
      if (manifestPath !== undefined) break
    }
    if (manifestPath === undefined) return facts
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (typeof manifest.name === 'string') facts.title = manifest.name
    if (typeof manifest.description === 'string') facts.description = manifest.description
    if (typeof manifest.version === 'string') facts.version = manifest.version
    facts.repository = repositoryUrl(manifest.repository)
    if (typeof manifest.homepage === 'string') facts.homepage = manifest.homepage
    if (typeof manifest.author === 'string') facts.author = manifest.author
    else if (typeof manifest.author?.name === 'string') facts.author = manifest.author.name
    const dir = dirname(manifestPath)
    facts.intro = readmeIntro(dir, ['README.md', 'readme.md', 'README.en.md'])
    facts.introZh = readmeIntro(dir, ['README.zh-CN.md', 'README.zh.md', 'README_ZH.md', 'README.zh_CN.md', 'README_CN.md'])
  } catch {
    // Unreadable packages are listed by their module specifier alone.
  }
  return facts
}

/**
 * Every loaded plugin with the facts its manifest declares.
 * @param {Iterable<any>} entries - Loader entries.
 * @param {Record<string, string> | Map<string, string>} [specs] - module specifier to dependency spec.
 * @returns {Array<object>} catalog rows.
 */
export function pluginCatalog(entries, specs, profileDir) {
  const seen = new Set()
  const rows = []
  try {
    for (const entry of entries) {
      const options = entry === null || entry === undefined ? undefined : entry.options
      const moduleName = options === undefined ? undefined : options.name
      if (typeof moduleName !== 'string' || moduleName.length === 0) continue
      if (seen.has(moduleName)) continue
      seen.add(moduleName)
      const facts = packageFacts(moduleName, profileDir)
      const descriptions = [facts.description, facts.introZh, facts.intro].filter(Boolean)
      const summary = descriptions.find(isChinese) ?? descriptions[0] ?? ''
      const spec = specs instanceof Map
        ? specs.get(moduleName)
        : (specs !== null && typeof specs === 'object' ? specs[moduleName] : undefined)
      rows.push({
        id: typeof options.id === 'string' ? options.id : moduleName,
        module: moduleName,
        title: facts.title,
        version: facts.version,
        description: facts.description,
        intro: facts.intro,
        introZh: facts.introZh,
        summary,
        canTranslate: Boolean(summary) && !isChinese(summary),
        repository: facts.repository,
        homepage: facts.homepage,
        author: facts.author,
        spec: typeof spec === 'string' ? spec : '',
        origin: originOfSpec(spec),
        roots: rootsOf(moduleName),
      })
    }
  } catch {
    // A loader that cannot enumerate yields an empty catalog, never an error.
  }
  return rows
}

/**
 * The plugin a group most likely belongs to: the catalog row sharing the
 * longest word root, so a distinctive root wins over a generic one.
 * @param {string} key - group key.
 * @param {Array<object>} catalog - rows from pluginCatalog.
 * @returns {object | undefined} the matched plugin.
 */
/** Hosting scope whose packages ship infrastructure, not tool surfaces. */
const CORE_SCOPE = '@deepseek-ai/'

export function pluginForGroup(key, catalog) {
  const lowered = String(key).toLowerCase()
  let best
  let bestScore = 0
  for (const row of catalog) {
    // A hosting package that happens to contain the word is not the owner of a
    // tool prefix: `@deepseek-ai/dsh-api-remote-access` would otherwise take
    // `remote_*` from the plugin that actually defines those tools. Attribution
    // is a convenience, so an unnamed row is better than a wrong one.
    if (String(row.module).startsWith(CORE_SCOPE)) continue
    // The module name minus its packaging prefix: `dsh-free-search` becomes
    // `free-search`, which starts with the group it owns. That breaks ties
    // between two plugins that share a word, such as `free` in both
    // `dsh-free-search` and `dsh-our-free-model`.
    const stripped = String(row.module).toLowerCase().split('/').pop()
      .replace(/^(?:dsh|cordis)-(?:client-ui-|client-|host-|api-|tool-|plugin-)?/, '')
    const begins = stripped.startsWith(lowered)
    for (const root of row.roots) {
      // A group key is often a shortened form of the plugin word: `learn` for
      // `dsh-learning-mode`, `bazi` for `dsh-bazi-tools`. Matching both directions
      // catches those without letting an unrelated long root claim a short key.
      const exact = lowered === root
      const keyInRoot = root.startsWith(lowered) && lowered.length >= 4
      if (!exact && !lowered.includes(root) && !keyInRoot) continue
      let score = root.length + (keyInRoot && !lowered.includes(root) ? 5 : 0)
      if (lowered === root) score += 100
      else if (lowered.startsWith(root)) score += 40
      if (begins) score += 30
      if (score <= bestScore) continue
      best = row
      bestScore = score
    }
  }
  return best
}

/**
 * What the panel stores for one toggled group.
 * @param {{key: string, count: number, eager: string[], lazy: string[]}} group - panel row.
 * @param {boolean} on - whether the group should be eager.
 * @returns {string[]} names, or one pattern for a large group.
 */
export function tokensForGroup(group, on) {
  if (!on) return []
  if (group.count > 6) return [group.key + '_*']
  return group.eager.concat(group.lazy)
}
