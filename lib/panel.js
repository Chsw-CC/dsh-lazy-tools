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

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { matchesPattern } from './catalog.js'

/** Where the panel's selection lives. */
export function selectionPath() {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.length > 0
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  return join(home, 'plugins-data', 'dsh-lazy-tools', 'eager.json')
}

/**
 * Read the saved selection.
 * @returns {{eager: string[] | undefined}} stored names, or undefined when absent.
 */
export function readSelection() {
  try {
    const parsed = JSON.parse(readFileSync(selectionPath(), 'utf8'))
    const eager = parsed === null ? undefined : parsed.eager
    if (!Array.isArray(eager)) return { eager: undefined }
    return { eager: eager.filter(entry => typeof entry === 'string' && entry.length > 0) }
  } catch {
    return { eager: undefined }
  }
}

/**
 * Persist a selection.
 * @param {string[]} eager - tool names and star patterns kept eager.
 * @returns {void}
 */
export function writeSelection(eager) {
  const path = selectionPath()
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify({ eager }, null, 2) + '\n', 'utf8')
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

/**
 * Group the live registry for the panel.
 * @param {Map<string, any>} index - live tool index.
 * @param {string[]} eagerPatterns - effective eager list.
 * @param {string} toolName - the toolbox itself, never offered.
 * @returns {Array<object>} rows, largest group first.
 */
export function buildGroups(index, eagerPatterns, toolName) {
  const eager = expandPatterns(eagerPatterns, index)
  const groups = new Map()
  for (const entry of index.entries()) {
    const name = entry[0]
    const definition = entry[1]
    if (name === toolName) continue
    const key = groupKey(name)
    let row = groups.get(key)
    if (row === undefined) {
      row = { key, count: 0, eager: [], lazy: [], chars: 0 }
      groups.set(key, row)
    }
    row.count += 1
    if (eager.has(name)) row.eager.push(name)
    else row.lazy.push(name)
    row.chars += String(definition === undefined ? '' : definition.description === undefined ? '' : definition.description).length + name.length + 40
  }
  const rows = []
  for (const row of groups.values()) {
    const mode = row.eager.length === 0 ? 'lazy' : (row.lazy.length === 0 ? 'eager' : 'partial')
    rows.push({
      key: row.key,
      count: row.count,
      mode,
      eager: row.eager.sort(),
      lazy: row.lazy.sort(),
      tokens: Math.round(row.chars / 4),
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
export function tokensForGroup(group, on) {
  if (!on) return []
  if (group.count > 6) return [group.key + '_*']
  return group.eager.concat(group.lazy)
}
