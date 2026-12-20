import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import {
  GRAPH_VERSION, GRAPH_COMPAT_VERSION, applyDelta, countResolvedFailures, decodeDeltaFrames,
  isTruncatedFinish, normalizeHistoryBoundary, normalizeHistoryHandoffs, normalizeHistoryPending, sha,
} from '../compact/src/rooms/kifu-model.mjs'
import { safeSessionId, sessionPaths } from '../compact/src/rooms/kifu-persist.mjs'
import { estimateFoldCostUsd, FOLD_LIST_LIMIT, foldMarksForUi } from '../compact/src/ui.mjs'

// Scan one graph at a time. Do not use the engine's load() here: even a read can
// quarantine a baseline, truncate a journal or remove a recovery marker.
const MiB = 1024 * 1024
const MAX_SESSIONS = 4096
const MAX_FRAMES = 4096
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null
const stamp = value => count(value) !== null && value <= 8.64e15 ? value : null
const nodeId = id => typeof id === 'string' && /^n\d+$/.test(id)
const edgeId = id => typeof id === 'string' && /^e\d+$/.test(id)

function validId(id) {
  return id === safeSessionId(id) && !id.endsWith('.') && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(id)
}

async function checkDirectory(path) {
  const stat = await lstat(path)
  if (!stat.isDirectory() || stat.isSymbolicLink() || relative(path, await realpath(path))) throw new Error()
}

async function readFile(path, limit, budget, optional = false) {
  let before
  try {
    before = await lstat(path)
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null
    throw error
  }
  if (!before.isFile() || before.nlink !== 1 || before.size > Math.min(limit, budget.remaining)) throw new Error()
  const file = await open(path, flags)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.nlink !== 1 || stat.dev !== before.dev || stat.ino !== before.ino ||
        stat.size !== before.size || relative(path, await realpath(path))) throw new Error()
    budget.remaining -= stat.size
    // readFile() could allocate indefinitely if a live journal keeps growing.
    const bytes = Buffer.allocUnsafe(stat.size)
    for (let pos = 0; pos < bytes.length;) {
      const { bytesRead } = await file.read(bytes, pos, bytes.length - pos, pos)
      if (!bytesRead) throw new Error()
      pos += bytesRead
    }
    return { bytes, updatedAt: stat.mtimeMs }
  } finally {
    await file.close()
  }
}

function validTable(table, validKey) {
  return record(table) && Object.keys(table).every(key => validKey(key) && record(table[key]) &&
    (table[key].id === undefined || table[key].id === key))
}

function validScalars(data) {
  return record(data) && ['foldCount', 'checkpointSeq', 'lastFoldTotalTokens'].every(key =>
    data[key] == null || count(data[key]) !== null) &&
    (data.foldMarks === undefined || (Array.isArray(data.foldMarks) && data.foldMarks.every(record))) &&
    (data.historyPending == null || normalizeHistoryPending(data.historyPending) !== null) &&
    (data.historyBoundary == null || normalizeHistoryBoundary(data.historyBoundary) !== null) &&
    (data.historyHandoffs === undefined || (Array.isArray(data.historyHandoffs) &&
      normalizeHistoryHandoffs(data.historyHandoffs).length === data.historyHandoffs.length))
}

function baseline(text, id) {
  const g = JSON.parse(text)
  // Only the raw session id proves ownership. Two ids can have the same safeSessionId.
  if (g.sessionId !== id || (g.version !== GRAPH_VERSION &&
      !(g.version === GRAPH_COMPAT_VERSION && g.historyHandoffs?.length)) ||
      !validTable(g.nodes, nodeId) || !validTable(g.edges, edgeId) ||
      !Array.isArray(g.order) || !g.order.every(nodeId) || !validScalars(g)) throw new Error()
  return g
}

function* validFrames(bytes, baseHash, id) {
  let frames = 0
  let stale = false
  for (let start = 0; start < bytes.length;) {
    if (++frames > MAX_FRAMES) throw new Error()
    const end = bytes.indexOf(10, start)
    const line = bytes.subarray(start, end < 0 ? bytes.length : end)
    start += line.length + 1
    if (!line.length) continue
    const text = decoder.decode(line)
    if (!/^[a-f0-9]{16}\t-?\d+\t/.test(text)) throw new Error()
    const decoded = decodeDeltaFrames(text, baseHash)
    if (decoded.badTail) throw new Error()
    // A complete old journal may remain after the baseline was replaced.
    if (decoded.staleBase) { stale = true; continue }
    const [frame] = decoded.frames
    if (stale || frame?.v !== 1 || (frame.sessionId !== undefined && frame.sessionId !== id) ||
        (frame.scalars?.sessionId !== undefined && frame.scalars.sessionId !== id) ||
        (frame.nodes !== undefined && !validTable(frame.nodes, nodeId)) ||
        (frame.edges !== undefined && !validTable(frame.edges, edgeId)) ||
        (frame.scalars !== undefined && !validScalars(frame.scalars))) throw new Error()
    for (const key of ['delEdges', 'delNodes', 'orderDrop', 'orderAppend']) {
      const ids = frame[key]
      if (ids === undefined) continue
      if (!Array.isArray(ids) || !ids.every(key === 'delEdges' ? edgeId : nodeId)) throw new Error()
    }
    yield frame
  }
}

async function readGraph(root, id, budget) {
  const paths = sessionPaths(root, id)
  await checkDirectory(paths.dir)
  const file = await readFile(paths.graphFile, 16 * MiB, budget)
  const text = decoder.decode(file.bytes)
  const g = baseline(text, id)
  // Keep order separately. Rebuilding the model's derived state index for this
  // read-only view would cost O(nodes × frames). No state hashes are displayed.
  const order = new Set(g.order)
  let updatedAt = file.updatedAt
  let incomplete = order.size !== g.order.length
  g.order = []
  try {
    const journal = await readFile(paths.deltaFile, 8 * MiB, budget, true)
    if (journal?.bytes.length) {
      for (const frame of validFrames(journal.bytes, sha(text).slice(0, 16), id)) {
        // Validate the entire frame before mutating the last known good prefix.
        applyDelta(g, { ...frame, orderDrop: [], orderAppend: [] })
        for (const key of frame.orderDrop ?? []) order.delete(key)
        for (const key of frame.orderAppend ?? []) order.add(key)
        updatedAt = Math.max(updatedAt, journal.updatedAt)
      }
    }
    const marker = await readFile(paths.historyIncompleteFile, 4096, budget, true)
    if (marker) {
      const receipt = JSON.parse(decoder.decode(marker.bytes))
      incomplete ||= receipt?.pendingCleanup !== true || receipt.baseHash !== sha(text).slice(0, 16)
    }
  } catch {
    incomplete = true
  }
  const edges = Object.values(g.edges)
  const nodes = Object.keys(g.nodes)
  const missing = id => id != null && (!nodeId(id) || !Object.hasOwn(g.nodes, id))
  incomplete ||= g.historyPending != null || g.historyBoundary != null || (g.historyOrphans != null &&
    (!Array.isArray(g.historyOrphans) || g.historyOrphans.length > 0)) ||
    order.size !== nodes.length || nodes.some(key => !order.has(key)) || edges.some(e => missing(e.from) || missing(e.to))
  const row = {
    id, updatedAt, nodes: nodes.length, edges: edges.length, foldCount: g.foldCount ?? 0,
    failures: edges.filter(e => e.result === 'failure').length, resolvedFailures: countResolvedFailures(g), incomplete,
  }
  return { row, g }
}

const triggers = new Set(['auto', 'pressure', 'context-overflow', 'loop', 'archive', 'archive-offline', 'backfill',
  'disposed', 'host', 'manual', 'tier2'])
const finish = /^(?:stop|length|max[-_]?tokens|max\(assumed\)|tool[-_]?calls?|end[-_]?turn|content[-_]?filter|other|error|unknown)$/i

function timestamp(at) {
  if (typeof at === 'string' && /^\d{4}-\d\d-\d\dT[\d:.+-]+Z?$/.test(at)) return stamp(Date.parse(at))
  return stamp(at)
}

function safeUsage(usage) {
  if (!record(usage)) return null
  const route = value => typeof value === 'string' && /^[\w][\w.+-]{0,127}$/.test(value) ? value : null
  return {
    inputTokens: count(usage.inputTokens), outputTokens: count(usage.outputTokens), totalTokens: count(usage.totalTokens),
    cacheReadTokens: count(usage.cacheReadTokens), at: timestamp(usage.at),
    model: route(usage.model), provider: route(usage.provider),
  }
}

function displayMarks(g, session) {
  return foldMarksForUi(g.foldMarks).map(mark => ({
    ...mark, session, at: timestamp(mark.at),
    trigger: triggers.has(mark.trigger) ? mark.trigger : null,
    finishReason: typeof mark.finishReason === 'string' && finish.test(mark.finishReason) ? mark.finishReason : null,
  }))
}

function addToday(today, marks, start, end) {
  const before = today.folds
  for (const mark of marks ?? []) {
    const at = timestamp(mark.at)
    if (at === null || at < start || at >= end) continue
    today.folds++
    today.shadowed += count(mark.shadowedTokens) ?? 0
    if (mark.truncated === true || isTruncatedFinish(mark.finishReason)) today.truncated++
    if (mark.inputTruncated === true) today.inputTruncated++
    const usage = safeUsage(mark.usage)
    if (usage?.inputTokens == null) continue
    const cost = estimateFoldCostUsd(usage, typeof mark.usage.model === 'string' ? mark.usage.model : '', { at })
    if (cost !== null) {
      today.costUsd += cost
      today.costKnown++
    }
  }
  if (today.folds !== before) today.sessions++
}

/** Read-only library shared by built-in and original GOkifu sessions. */
export async function readKifuLibrary(root, sessionId = '') {
  if (typeof sessionId !== 'string' || (sessionId !== '' && !validId(sessionId))) throw new Error('未找到所选棋谱会话')
  const sessions = []
  const foldMarks = []
  const today = { folds: 0, sessions: 0, shadowed: 0, costUsd: 0, costKnown: 0, truncated: 0, inputTruncated: 0 }
  const date = new Date()
  const start = date.setHours(0, 0, 0, 0)
  const end = date.setDate(date.getDate() + 1)
  let latest = null
  let skipped = 0
  const budget = { remaining: 256 * MiB }
  try {
    if (typeof root !== 'string' || !root) throw new Error()
    root = resolve(root)
    await checkDirectory(root)
    const dir = join(root, 'sessions')
    await checkDirectory(dir)
    const entries = []
    for await (const entry of await opendir(dir)) entries.push(entry)
    const consume = async entry => {
      if (sessions.length + skipped >= MAX_SESSIONS || !budget.remaining || !entry.isDirectory() || !validId(entry.name)) {
        skipped++
        return
      }
      try {
        const { row, g } = await readGraph(root, entry.name, budget)
        sessions.push(row)
        if (sessionId !== '' && sessionId !== row.id) return
        const marks = displayMarks(g, row.id)
        addToday(today, g.foldMarks, start, end)
        foldMarks.push(...marks)
        foldMarks.sort((a, b) => (b.at ?? -1) - (a.at ?? -1))
        if (foldMarks.length > FOLD_LIST_LIMIT) foldMarks.length = FOLD_LIST_LIMIT
        if (latest === null || row.updatedAt > latest.updatedAt) {
          const { id, incomplete, ...counts } = row
          latest = {
            session: id, ...counts, totalAfter: g.lastFoldTotalTokens ?? 0, checkpointSeq: g.checkpointSeq ?? null,
            lastFold: marks[0] ?? null, lastUsage: safeUsage(g.lastFoldUsage),
          }
        }
      } catch {
        skipped++
      }
    }
    // A selected session gets the first share of the common 256 MiB budget.
    // Otherwise unrelated large baselines can exhaust it before the wanted
    // graph is even opened, which looks exactly like "session not found".
    if (sessionId !== '') {
      const index = entries.findIndex(entry => entry.isDirectory() && entry.name === sessionId)
      if (index >= 0) await consume(entries.splice(index, 1)[0])
    }
    for (const entry of entries) await consume(entry)
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('无法安全读取棋谱目录')
  }
  if (sessionId !== '' && !latest) throw new Error('未找到所选棋谱会话')
  sessions.sort((a, b) => b.updatedAt - a.updatedAt)
  return { sessions, skipped, selected: sessionId, latest, today, foldMarks }
}
