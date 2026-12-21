import { posix, win32 } from 'node:path'
import { expandPatterns } from './panel.js'

// Match host-provided absolute paths lexically. Never resolve relative paths
// against the DSH process or touch an agent's filesystem during a model step.
function directory(path) {
  if (typeof path !== 'string' || !path || path.includes('\0')) return
  if (/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(path)) {
    return win32.normalize(path).toLowerCase().replace(/[\\]+$/, '') + '\\'
  }
  if (posix.isAbsolute(path)) return posix.normalize(path).replace(/\/+$/, '') + '/'
}

function patterns(value) {
  return Array.isArray(value) ? value.filter(p => typeof p === 'string' && p.length > 0) : []
}

/** Normalised working directory for the current session; undefined for remote hosts. */
export function sessionDirectory(ctx, session) {
  try {
    const service = ctx.get?.('workingDirectory')
    if (service?.host?.(session)) return
    const cwd = service?.get ? service.get(session) : session?.header?.cwd
    return directory(cwd)
  } catch { return }
}

// Freeze these rules alongside the preset. A move below the same matching
// root keeps the same object and does not change the prompt surface.
export function workspacePolicy({ projects, noDefer }) {
  const rows = []
  if (projects && typeof projects === 'object' && !Array.isArray(projects)) {
    for (const [path, spec] of Object.entries(projects)) {
      const root = directory(path)
      if (!root || !spec || typeof spec !== 'object' || Array.isArray(spec)) continue
      rows.push({ root, eager: patterns(spec.eager), defer: patterns(spec.defer) })
    }
  }
  rows.sort((a, b) => b.root.length - a.root.length)
  const pins = patterns(noDefer)
  if (!rows.length && !pins.length) return
  return {
    match(ctx, session) {
      if (!rows.length || !session) return
      const path = sessionDirectory(ctx, session)
      return path && rows.find(row => path.startsWith(row.root))
    },
    apply(base, rule, index, protectedNames) {
      const direct = new Set(base)
      for (const name of expandPatterns(rule?.defer ?? [], index)) {
        if (!protectedNames.has(name)) direct.delete(name)
      }
      for (const name of expandPatterns([...(rule?.eager ?? []), ...pins], index)) direct.add(name)
      return [...direct].filter(name => index.has(name))
    },
  }
}
