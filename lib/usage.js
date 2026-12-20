// Bounded usage observations persisted across plugin reloads. Keep no prompt,
// argument or result data.
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { isNativeOnDemandLoader } from './tool-policy.js'

const MAX_SESSIONS = 100
const MAX_TURNS = 100
const USAGE_STORE_VERSION = 1
const MAX_USAGE_STORE_BYTES = 8 * 1024 * 1024

export function usageStorePath(home = process.env.DSH_HOME || join(homedir(), '.dsh')) {
  return join(home, 'plugins-data', 'dsh-lazy-tools', 'usage.json')
}

// Read only the display projections for observed sessions. Never replay a log,
// generate a title, or retain a live session to answer statistics requests.
function sessionLabel(ctx, row) {
  const keys = ['title', 'subagent']
  const name = value => typeof value === 'string' ? value.trim() : ''
  const labelOf = view => name(view?.values?.subagent?.label) || name(view?.values?.title)
  let session = row.session?.deref()
  try {
    // The same session may have been resumed since its last tool call.
    const live = ctx.get?.('sessions')?.get?.(row.id)
    if (live && (!row.header || row.header.createdAt === live.header?.createdAt)) session = live
  } catch { /* Use the observed session on hosts without a session store. */ }
  try {
    const service = ctx.get?.('sessionProjections')
    const view = session && (service?.getProjections ?? service?.snapshot)?.call(service, session, keys)
    const label = labelOf(view)
    if (label) return label
  } catch { /* A detached session may no longer have a live projection. */ }
  try {
    const title = session && name(ctx.get?.('sessionTitle')?.get?.(session)?.title)
    if (title) return title
  } catch { /* Optional service. */ }
  if (!row.header) return
  try {
    const projections = ctx.get?.('sessionProjections')
    const view = projections?.getProjectionsFromCache
      ? projections.getProjectionsFromCache(row.header, keys)
      : ctx.get?.('sessionProjectionCache')?.cachedSnapshot?.(row.header, keys)
    return labelOf(view) || undefined
  } catch { /* No checkpoint. The UI supplies an untitled label. */ }
}

export function createUsage(toolName, presetOf = () => '', options = {}) {
  const sessions = new Map()
  const active = new WeakMap()
  const seen = new WeakSet()
  const programs = new Set()
  const storePath = typeof options.storePath === 'string' && options.storePath ? options.storePath : ''
  const now = typeof options.now === 'function' ? options.now : Date.now
  const maxStoreBytes = Number.isSafeInteger(options.maxStoreBytes) && options.maxStoreBytes > 0
    ? options.maxStoreBytes : MAX_USAGE_STORE_BYTES
  let dirty = false
  let disposed = false
  let saveTimer

  function readCounts(value) {
    const counts = new Map()
    if (!Array.isArray(value)) return counts
    for (const pair of value) {
      if (!Array.isArray(pair) || typeof pair[0] !== 'string' || !pair[0] || pair[0].length > 200) continue
      if (!Number.isSafeInteger(pair[1]) || pair[1] <= 0) continue
      counts.set(pair[0], (counts.get(pair[0]) ?? 0) + pair[1])
    }
    return counts
  }

  // Restore the small counts-only projection. A missing or malformed file is
  // ignored, never surfaced to the model or used as an authority.
  if (storePath) {
    try {
      if (statSync(storePath).size <= maxStoreBytes) {
        const saved = JSON.parse(readFileSync(storePath, 'utf8'))
        if (saved?.version === USAGE_STORE_VERSION && Array.isArray(saved.sessions)) {
          const restored = []
          for (const item of saved.sessions) {
            if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id) continue
            if (typeof item.preset !== 'string' || !Number.isFinite(item.lastAt)) continue
            const turns = new Map()
            if (Array.isArray(item.turns)) {
              for (const entry of item.turns) {
                if (!Array.isArray(entry) || !Number.isSafeInteger(entry[0]) || entry[0] < 0) continue
                turns.set(entry[0], readCounts(entry[1]))
              }
            }
            const boundedTurns = new Map([...turns].sort((a, b) => a[0] - b[0]).slice(-MAX_TURNS))
            const row = { id: item.id, preset: item.preset, calls: readCounts(item.calls), turns: boundedTurns, lastAt: item.lastAt }
            if (Number.isFinite(item.createdAt)) row.header = { createdAt: item.createdAt }
            restored.push(row)
          }
          restored.sort((a, b) => a.lastAt - b.lastAt)
          for (const row of restored.slice(-MAX_SESSIONS)) sessions.set(JSON.stringify([row.preset, row.id, row.header?.createdAt ?? null]), row)
        }
      }
    } catch { /* Missing or corrupt usage history starts fresh. */ }
  }

  function usagePayload() {
    return {
      version: USAGE_STORE_VERSION,
      savedAt: now(),
      sessions: [...sessions.values()].map(row => ({
        id: row.id,
        preset: row.preset,
        lastAt: row.lastAt,
        ...(Number.isFinite(row.header?.createdAt) ? { createdAt: row.header.createdAt } : {}),
        calls: [...row.calls],
        turns: Array.from(row.turns, ([turn, counts]) => [turn, [...counts]]).sort((a, b) => a[0] - b[0]),
      })),
    }
  }

  function usageText() {
    const payload = usagePayload()
    let text = JSON.stringify(payload)
    if (Buffer.byteLength(text) <= maxStoreBytes) return text
    // The in-memory limits can still produce an oversized projection when many
    // distinct tools appear inside 100 turns. Drop oldest history until the
    // written file is guaranteed to fit the reader's same byte budget.
    while (payload.sessions.length > 1 && Buffer.byteLength(text) > maxStoreBytes) {
      payload.sessions.splice(0, Math.max(1, Math.floor(payload.sessions.length / 2)))
      text = JSON.stringify(payload)
    }
    while (Buffer.byteLength(text) > maxStoreBytes && payload.sessions.length > 0) {
      const row = payload.sessions[0]
      if (row.turns.length > 0) row.turns.splice(0, Math.max(1, Math.floor(row.turns.length / 2)))
      else if (row.calls.length > 0) row.calls.splice(0, Math.max(1, Math.floor(row.calls.length / 2)))
      else payload.sessions.shift()
      text = JSON.stringify(payload)
    }
    return text
  }

  function flush() {
    if (!storePath || !dirty) return false
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = undefined }
    dirty = false
    let temporary
    try {
      mkdirSync(dirname(storePath), { recursive: true })
      temporary = storePath + '.' + randomUUID() + '.tmp'
      writeFileSync(temporary, usageText(), { flag: 'wx', mode: 0o600 })
      renameSync(temporary, storePath)
      return true
    } catch {
      if (temporary) try { rmSync(temporary, { force: true }) } catch { /* best effort */ }
      dirty = true
      return false
    }
  }

  function markDirty() {
    if (!storePath || disposed) return
    dirty = true
    if (saveTimer) return
    saveTimer = setTimeout(() => { saveTimer = undefined; flush() }, 250)
    saveTimer.unref?.()
  }

  function dispose() {
    disposed = true
    if (!dirty) return true
    return flush()
  }

  function scope(agent) {
    const id = agent?.session?.id ?? agent?.id
    if (typeof id !== 'string' || !id) return
    const preset = presetOf(agent)
    const createdAt = agent?.session?.header?.createdAt
    return { id, preset, key: JSON.stringify([preset, id, Number.isFinite(createdAt) ? createdAt : null]), session: agent.session }
  }

  function touch({ key, id, preset, turn, session }) {
    const row = sessions.get(key) ?? { id, preset, calls: new Map(), turns: new Map() }
    if (session && typeof session === 'object' && row.session?.deref() !== session) {
      row.session = new WeakRef(session)
      row.header = session.header
    }
    row.lastAt = now()
    sessions.delete(key)
    sessions.set(key, row)
    if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value)
    if (turn !== undefined && !row.turns.has(turn)) {
      row.turns.set(turn, new Map())
      if (row.turns.size > MAX_TURNS) row.turns.delete(row.turns.keys().next().value)
    }
    markDirty()
    return row
  }

  // Several admitted steps can belong to a single turn. Empty turns count
  // toward coverage without creating a fake tool invocation.
  function beginTurn(agent, turn) {
    if (!Number.isSafeInteger(turn) || turn < 0) return
    const current = scope(agent)
    if (!current) return
    const last = active.get(agent)
    if (last?.turn === turn && last.key === current.key) return
    current.turn = turn
    active.set(agent, current)
    touch(current)
  }

  function record(current, name) {
    const row = touch(current)
    row.calls.set(name, (row.calls.get(name) ?? 0) + 1)
    const turn = row.turns.get(current.turn)
    if (turn) turn.set(name, (turn.get(name) ?? 0) + 1)
  }

  // The host enters this waterfall after validation, guards and approval. A
  // failed dispatch is still a call. A retry wrapper can re-enter with the same exec.
  async function track(exec, next) {
    if (seen.has(exec) || exec.signal?.aborted) return next()
    seen.add(exec)
    const { agent, name, parent, token } = exec
    const live = scope(agent)
    if (!live || !name) return next()
    const turn = active.get(agent)
    const current = turn?.key === live.key ? turn : live

    // Each nested SDK or toolbox target gets its own dispatch. Count standalone
    // programs too, but never charge an extra call for their forwarding layer.
    programs.delete(parent?.token ?? parent)
    if (name === toolName) return next()
    // DSH's MCP on-demand loader is another forwarding layer: only the tools
    // it loads are work calls. A static tool with this name has no guidance.
    if (isNativeOnDemandLoader(name) && exec.definition?.guidance !== undefined) return next()
    if (name === 'run_code' && token !== undefined) {
      programs.add(token)
      try { return await next() } finally {
        if (programs.delete(token)) record(current, name)
      }
    }
    record(current, name)
    return next()
  }

  // The roster includes historical presets even when their usage is filtered out.
  function presetRows() {
    const presets = new Set()
    for (const { preset } of [...sessions.values()].reverse()) presets.add(preset)
    return Array.from(presets, preset => ({ preset }))
  }

  function snapshot(ctx, preset = '') {
    const rows = []
    const labels = new Map()
    // Share labels across presets for one poll. A reused ID may identify a
    // different session, and a title can change between polls.
    function titleOf(row) {
      const identity = row.header?.createdAt ?? row.session?.deref() ?? row.header
      const cached = labels.get(row.id)
      if (cached && cached.identity === identity) return cached.title
      const title = sessionLabel(ctx, row)
      labels.set(row.id, { identity, title })
      return title
    }
    for (const row of [...sessions.values()].reverse()) {
      if (preset && row.preset !== preset) continue
      const title = ctx && titleOf(row)
      rows.push({
        id: row.id, ...(title ? { title } : {}), preset: row.preset, lastAt: row.lastAt, calls: [...row.calls],
        turns: Array.from(row.turns, ([turn, counts]) => [turn, [...counts]]),
      })
    }
    return rows
  }

  return { beginTurn, track, presetRows, snapshot, flush, dispose }
}
