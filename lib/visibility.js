import { applyGroupChoices, expandPatterns, rootsOf } from './panel.js'
import { DEFAULT_CORE_TOOLS, hostDeferred, protectedEntries } from './tool-policy.js'
import { workspacePolicy } from './workspaces.js'

// Loader selections are volatile. A new session sees the latest choices, while
// registry updates in an existing session reuse the original plugin roots.
function pluginRoots(ctx, config) {
  const roots = new Set()
  try {
    const source = config?.includePlugins
    const ids = typeof source?.get === 'function' ? source.get() : source
    if (!Array.isArray(ids) || !ids.length) return roots
    const selected = new Set(ids.filter(id => typeof id === 'string' && id))
    for (const entry of ctx.get?.('loader')?.entries?.() ?? []) {
      const module = entry?.options?.name
      if (typeof module !== 'string' || (!selected.has(entry?.id) && !selected.has(module))) continue
      for (const root of rootsOf(module)) roots.add(root)
    }
  } catch { /* Loader metadata is optional while a plugin is restarting. */ }
  return roots
}

function matchesPlugin(name, roots) {
  for (const word of name.toLowerCase().split(/[^a-z0-9]+/)) {
    if (roots.has(word) || roots.has(word + 's') || (word.endsWith('s') && roots.has(word.slice(0, -1)))) return true
  }
  return false
}

function hasRules(row) {
  return row && [row.tools, row.groups, row.categories].some(map => map && Object.keys(map).length)
}

/** Registry-wide defaults are immutable within a generation. Only the final
 * intersection with DSH's live scope determines what an agent can access. */
export function createVisibility(ctx, registry, { toolName, eager, autoEager, hideOthers }, config, adaptive) {
  const policies = new WeakMap()
  function structuralPolicy(index) {
    const cached = policies.get(index)
    if (cached) return cached
    const conditional = registry.conditionalNames(index)
    const direct = new Set(protectedEntries(index, conditional, autoEager))
    const locked = new Set([toolName, ...DEFAULT_CORE_TOOLS, ...direct])
    const deferred = new Set()
    for (const [name, tool] of index) {
      if (name !== toolName && hostDeferred(tool) && !direct.has(name)) {
        deferred.add(name)
        locked.add(name)
      }
    }
    const defaults = expandPatterns([toolName, ...eager], index)
    for (const name of direct) defaults.add(name)
    for (const name of deferred) defaults.delete(name)
    const policy = { conditional, locked, defaults, deferred }
    policies.set(index, policy)
    return policy
  }

  // Retain just this preset's rules. Do not pin the entire settings file or
  // any registry definitions in long-lived agent state.
  function snapshot(selection, preset) {
    const { tools, groups, categories, eager: saved } = selection
    const rules = [{ tools, groups, categories }, selection.presets?.[preset]].filter(hasRules)
    const adaptiveOverlays = adaptive?.overlayMap?.()
    return {
      rules, saved, roots: pluginRoots(ctx, config), workspace: workspacePolicy(selection),
      ...(adaptiveOverlays ? { adaptiveOverlays } : {}),
    }
  }

  function resolve(choices, index, project, protectedNames, projectKey) {
    if (!hideOthers) return new Set(index.keys())
    const { defaults, deferred, locked } = structuralPolicy(index)
    const { rules, saved, roots, workspace } = choices
    const overlay = projectKey ? choices.adaptiveOverlays?.[projectKey] : undefined
    // The default Set is read-only to callers. Avoid per-agent scans for an
    // empty configuration after every tools/change notification.
    if (!saved?.length && !roots.size && !rules.length && !workspace && !overlay) return defaults
    const protectedSet = protectedNames ?? locked
    let names = new Set(defaults)
    // Adaptive promotions come from a frozen snapshot of the last chosen
    // profile. Apply them before manual rules so a saved lazy choice, group
    // or workspace defer keeps its higher priority.
    if (overlay) {
      for (const name of overlay.promote ?? []) {
        if (index.has(name) && !deferred.has(name)) names.add(name)
      }
    }
    if (saved?.length) for (const name of expandPatterns(saved, index)) names.add(name)
    if (roots.size) for (const name of index.keys()) if (matchesPlugin(name, roots)) names.add(name)
    for (const row of rules) {
      names = new Set(applyGroupChoices(index, names, row.groups, protectedSet, row.tools, row.categories))
    }
    if (workspace) names = new Set(workspace.apply(names, project, index, protectedSet))
    // Pins and workspace rules cannot restore a provider-hidden schema.
    for (const name of deferred) names.delete(name)
    return names
  }

  return {
    structuralPolicy, snapshot, resolve,
    protectedToolNames: index => structuralPolicy(index).locked,
    currentAllow: (selection, index, locked, preset) => resolve(snapshot(selection, preset), index, undefined, locked),
  }
}
