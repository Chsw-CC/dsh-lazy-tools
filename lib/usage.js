// Bounded, in-memory observations. Keep no prompt, argument or result data.
import { isNativeOnDemandLoader } from './tool-policy.js'

const MAX_SESSIONS = 100
const MAX_TURNS = 100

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

export function createUsage(toolName, presetOf = () => '') {
  const sessions = new Map()
  const active = new WeakMap()
  const seen = new WeakSet()
  const programs = new Set()

  function scope(agent) {
    const id = agent?.session?.id ?? agent?.id
    if (typeof id !== 'string' || !id) return
    const preset = presetOf(agent)
    return { id, preset, key: JSON.stringify([preset, id]), session: agent.session }
  }

  function touch({ key, id, preset, turn, session }) {
    const row = sessions.get(key) ?? { id, preset, calls: new Map(), turns: new Map() }
    if (session && typeof session === 'object' && row.session?.deref() !== session) {
      row.session = new WeakRef(session)
      row.header = session.header
    }
    row.lastAt = Date.now()
    sessions.delete(key)
    sessions.set(key, row)
    if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value)
    if (turn !== undefined && !row.turns.has(turn)) {
      row.turns.set(turn, new Map())
      if (row.turns.size > MAX_TURNS) row.turns.delete(row.turns.keys().next().value)
    }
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

  return { beginTurn, track, presetRows, snapshot }
}
