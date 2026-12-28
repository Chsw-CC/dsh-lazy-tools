/**
 * Opt-in adaptive resident tuning from local session traces.
 *
 * The plugin only keeps its ordinary live usage counters in memory. This
 * module reads recent session logs on demand (never from a model step) and
 * learns, per working directory, which tools were genuinely used. A hot tool
 * can be promoted to the eager set for the next session; a promotion that
 * goes idle is withdrawn. Results live in a separate, disposable overlay file
 * under the plugin data directory, so manual rules and protection still win.
 *
 * @module dsh-lazy-tools/adaptive
 */

import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, posix, win32 } from 'node:path'
import { promisify } from 'node:util'
import { zstdDecompress } from 'node:zlib'
import { matchesPattern } from './catalog.js'

const DAY_MS = 86_400_000
const ZSTD_MAGIC = 0xFD2FB528
const zstdDecompressAsync = promisify(zstdDecompress)
export const ADAPTIVE_VERSION = 1

export const ADAPTIVE_DEFAULTS = Object.freeze({
  enabled: false,
  dryRun: true,
  autoScan: false,
  windows: [7, 30],
  minSamples: 200,
  promoteMinCalls: 3,
  demoteIdleDays: 30,
  minSessions: 2,
  promoteMinSessions: 2,
  maxPromoted: 20,
  neverPromote: [],
})

/**
 * Keep only sane settings. A malformed nested object falls back to safe,
 * disabled defaults; it never makes the plugin fail to start.
 */
export function normalizeAdaptiveConfig(raw) {
  const fallback = () => ({
    ...ADAPTIVE_DEFAULTS,
    windows: [...ADAPTIVE_DEFAULTS.windows],
    neverPromote: [],
  })
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback()
  const whole = (value, fallbackValue, min = 0) =>
    Number.isSafeInteger(value) && value >= min ? value : fallbackValue
  const w = raw.windows
  const windows = Array.isArray(w) && w.length === 2 && w.every(n => Number.isSafeInteger(n) && n > 0) && w[0] < w[1]
    ? [w[0], w[1]] : [...ADAPTIVE_DEFAULTS.windows]
  const neverPromote = Array.isArray(raw.neverPromote)
    ? raw.neverPromote.filter(value => typeof value === 'string' && value.length > 0)
    : []
  return {
    enabled: raw.enabled === true,
    dryRun: raw.dryRun !== false,
    autoScan: raw.autoScan === true,
    windows,
    minSamples: whole(raw.minSamples, ADAPTIVE_DEFAULTS.minSamples),
    promoteMinCalls: whole(raw.promoteMinCalls, ADAPTIVE_DEFAULTS.promoteMinCalls, 1),
    demoteIdleDays: whole(raw.demoteIdleDays, ADAPTIVE_DEFAULTS.demoteIdleDays, 1),
    minSessions: whole(raw.minSessions, ADAPTIVE_DEFAULTS.minSessions),
    promoteMinSessions: whole(raw.promoteMinSessions, ADAPTIVE_DEFAULTS.promoteMinSessions, 1),
    maxPromoted: whole(raw.maxPromoted, ADAPTIVE_DEFAULTS.maxPromoted, 1),
    neverPromote,
  }
}

export function adaptiveHome(home) {
  return typeof home === 'string' && home.length > 0 ? home : (process.env.DSH_HOME || join(homedir(), '.dsh'))
}

export function adaptiveStorePath(home) {
  return join(adaptiveHome(home), 'plugins-data', 'dsh-lazy-tools', 'adaptive.json')
}

/** Lexical project key, identical to the workspace rule path normalisation. */
export function adaptiveProjectKey(path) {
  if (typeof path !== 'string' || !path || path.includes('\u0000')) return
  if (/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(path)) {
    return win32.normalize(path).toLowerCase().replace(/[\\]+$/, '') + '\\'
  }
  if (posix.isAbsolute(path)) return posix.normalize(path).replace(/\/+$/, '') + '/'
}

/**
 * Locate complete Zstandard frames without decompressing their blocks.
 * Mirrors the host session store's structural scan; a torn final frame is
 * reported by start offset instead of throwing.
 */
export function scanZstdFrames(buffer) {
  const frames = []
  let offset = 0
  while (offset < buffer.length) {
    const start = offset
    if (buffer.length - offset < 4) return { frames, tornStart: start }
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) return { frames, error: 'invalid zstd frame magic', errorAt: start }
    offset += 4
    if (offset === buffer.length) return { frames, tornStart: start }
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    if ((descriptor & 0x18) !== 0) return { frames, error: 'invalid zstd frame descriptor', errorAt: start }
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 0x20) !== 0
    const checksum = (descriptor & 0x04) !== 0
    const dictionaryFlag = descriptor & 0x03
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    if (buffer.length - offset < remainingHeaderBytes) return { frames, tornStart: start }
    offset += remainingHeaderBytes
    for (;;) {
      if (buffer.length - offset < 3) return { frames, tornStart: start }
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 0x03
      const blockSize = blockHeader >>> 3
      if (blockType === 0x03) return { frames, error: 'invalid zstd block', errorAt: start }
      const payloadBytes = blockType === 0x01 ? 1 : blockSize
      if (buffer.length - offset < payloadBytes) return { frames, tornStart: start }
      offset += payloadBytes
      if (lastBlock) break
    }
    if (checksum) {
      if (buffer.length - offset < 4) return { frames, tornStart: start }
      offset += 4
    }
    frames.push({ start, end: offset })
  }
  return { frames }
}

/** Decode every structurally complete frame, tolerating a corrupt or torn frame. */
export async function decodeSessionLog(buffer, options = {}) {
  const maxOutputBytes = Number.isSafeInteger(options.maxOutputBytes) ? options.maxOutputBytes : Infinity
  const scan = scanZstdFrames(buffer)
  const parts = []
  let badFrames = scan.error ? 1 : 0
  let total = 0
  let oversized = false
  for (const frame of scan.frames) {
    if (total >= maxOutputBytes) { badFrames += 1; oversized = true; break }
    try {
      const output = maxOutputBytes === Infinity
        ? await zstdDecompressAsync(buffer.subarray(frame.start, frame.end))
        : await zstdDecompressAsync(buffer.subarray(frame.start, frame.end), { maxOutputLength: Math.max(1, maxOutputBytes - total) })
      total += output.length
      parts.push(output)
    } catch (error) {
      badFrames += 1
      if (maxOutputBytes !== Infinity && /maxOutputLength|too large|larger than/i.test(String(error?.message ?? error))) { oversized = true; break }
    }
  }
  return { text: Buffer.concat(parts).toString('utf8'), badFrames, oversized, torn: scan.tornStart !== undefined }
}

function argumentObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  if (typeof value !== 'string' || value.length > 400_000) return null
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch { return null }
}

const LOADER_NAMES = new Set(['defer_execute_tool', 'tool_search'])
const LOADER_ARG_KEYS = ['name', 'tool', 'toolName', 'tool_name']

/** Resolve a legacy defer_execute_tool target from its recorded arguments. */
function legacyLoaderTarget(args) {
  for (const key of LOADER_ARG_KEYS) {
    const value = args?.[key]
    if (typeof value === 'string' && value.length > 0 && value.length <= 200 && !/\s/.test(value)) return value
  }
  return undefined
}

function isLoaderName(name) {
  return typeof name === 'string' && /^mcp__.+__load_tools$/.test(name)
}

/**
 * Scan recent local session logs. This is read-only and bounded: files,
 * per-file bytes and per-line work all have caps. Every bad frame or line is
 * counted and skipped, never thrown.
 *
 * Counted calls: ordinary `tool/call` work calls, the target of a
 * `toolbox` action:"call" wrapper, legacy defer_execute_tool targets, and
 * PTC nested dispatches deduplicated by subCallId across start/settle events.
 * Entry tools (toolbox, run_code, MCP loaders) are never work tools.
 */
export async function scanAdaptiveHistory(options = {}) {
  const home = adaptiveHome(options.home)
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const configured = normalizeAdaptiveConfig(options.settings ?? options)
  const [recentDays, historyDays] = configured.windows
  const cutoffRecent = now - recentDays * DAY_MS
  const cutoffHistory = now - historyDays * DAY_MS
  // A long demoteIdleDays may need a last-call timestamp older than the count
  // window. Keep it as a lookback-only field without adding to window counts.
  const cutoffLookback = now - Math.max(historyDays, configured.demoteIdleDays) * DAY_MS
  const toolName = typeof options.toolName === 'string' && options.toolName ? options.toolName : 'toolbox'
  const maxFiles = Number.isSafeInteger(options.maxFiles) ? options.maxFiles : 2000
  const maxFileBytes = Number.isSafeInteger(options.maxFileBytes) ? options.maxFileBytes : 64 * 1024 * 1024
  const maxTotalBytes = Number.isSafeInteger(options.maxTotalBytes) ? options.maxTotalBytes : 512 * 1024 * 1024
  const maxOutputBytes = Number.isSafeInteger(options.maxOutputBytes) ? options.maxOutputBytes : 64 * 1024 * 1024
  const result = {
    at: now, windows: [recentDays, historyDays],
    files: 0, skippedFiles: 0, bytes: 0, badFrames: 0, badLines: 0, oversized: 0, torn: 0, readErrors: 0, aborted: false,
    projects: {},
  }
  const root = join(home, 'sessions')
  const paths = []
  async function walk(dir, depth) {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { result.readErrors += 1; return }
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) { if (depth < 4) await walk(path, depth + 1) }
      else if (entry.isFile() && /^session\.v4\.jsonl(?:\.zstd)?$/.test(entry.name)) paths.push(path)
    }
  }
  await walk(root, 0)
  const candidates = []
  for (const path of paths) {
    let info
    try { info = await stat(path) } catch { result.skippedFiles += 1; continue }
    if (info.mtimeMs < cutoffLookback) continue
    candidates.push({ path, info })
  }
  candidates.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs || a.path.localeCompare(b.path))
  const dropped = candidates.length - Math.min(candidates.length, maxFiles)
  result.skippedFiles += Math.max(0, dropped)
  const projects = new Map()

  for (const { path, info } of candidates.slice(0, maxFiles)) {
    if (typeof options.shouldStop === 'function' && options.shouldStop()) { result.aborted = true; break }
    if (info.size > maxFileBytes) { result.skippedFiles += 1; continue }
    if (result.bytes + info.size > maxTotalBytes) { result.skippedFiles += 1; continue }
    let buffer
    try { buffer = await readFile(path) } catch { result.skippedFiles += 1; continue }
    result.files += 1
    result.bytes += buffer.length
    let text
    if (path.endsWith('.zstd')) {
      const decoded = await decodeSessionLog(buffer, { maxOutputBytes })
      text = decoded.text
      result.badFrames += decoded.badFrames
      if (decoded.oversized) result.oversized += 1
      if (decoded.torn) result.torn += 1
      if (!text) { result.skippedFiles += 1; continue }
    } else text = buffer.toString('utf8')
    const local = new Map()
    const add = (name, time) => {
      if (typeof name !== 'string' || !name || name.length > 200) return
      const previous = local.get(name) ?? { recent: 0, history: 0, lastAt: 0 }
      if (time >= cutoffHistory) previous.history += 1
      if (time >= cutoffRecent) previous.recent += 1
      previous.lastAt = Math.max(previous.lastAt, time)
      local.set(name, previous)
    }
    const skipped = new Set([toolName, 'run_code'])
    const nested = new Map()
    // One pass finds the first `session` header and counts every call. A file
    // without a usable header keeps the previous semantics: its own unparseable
    // lines are not reported as badLines, only as one skipped file.
    let header
    const badLinesBefore = result.badLines
    const lines = text.split('\n')
    let sinceYield = 0
    for (const line of lines) {
      if (!line) continue
      // Long stretches of JSON.parse are synchronous. Hand the event loop back
      // regularly so the host stays responsive during a large manual scan.
      if (++sinceYield >= 4096) { sinceYield = 0; await new Promise(resolve => setImmediate(resolve)) }
      let record
      try { record = JSON.parse(line) } catch { result.badLines += 1; continue }
      if (record?.type === 'session') { if (header === undefined) header = record; continue }
      const type = record?.type
      const data = record?.data
      if (type !== 'tool/call' && type !== 'tool/ptc-dispatch-start' && type !== 'tool/ptc-dispatch') continue
      const time = Number(record?.time)
      if (!Number.isFinite(time) || time < cutoffLookback) continue
      if (type !== 'tool/call') {
        // start and settle carry the same subCallId; count each sub-call once.
        const sub = typeof data?.subCallId === 'string' ? data.subCallId : ''
        const name = typeof data?.name === 'string' ? data.name : ''
        let target = name
        if (name === toolName) {
          const args = argumentObject(data?.arguments)
          target = args?.action === 'call' && typeof args.tool === 'string' ? args.tool : ''
        } else if (LOADER_NAMES.has(name)) {
          target = legacyLoaderTarget(argumentObject(data?.arguments)) ?? ''
        }
        if (sub && target && !skipped.has(target) && !isLoaderName(target)) nested.set(sub, { name: target, time })
        continue
      }
      const name = typeof data?.name === 'string' ? data.name : ''
      if (!name) continue
      if (name === toolName) {
        const args = argumentObject(data?.arguments)
        if (args?.action === 'call' && typeof args.tool === 'string') add(args.tool, time)
        continue
      }
      if (LOADER_NAMES.has(name)) {
        const target = legacyLoaderTarget(argumentObject(data?.arguments))
        if (target && target !== 'run_code' && target !== toolName) add(target, time)
        continue
      }
      if (skipped.has(name) || isLoaderName(name)) continue
      add(name, time)
    }
    if (header === undefined || typeof header.cwd !== 'string') {
      result.badLines = badLinesBefore
      result.skippedFiles += 1
      continue
    }
    const key = adaptiveProjectKey(header.cwd)
    if (!key) {
      result.badLines = badLinesBefore
      result.skippedFiles += 1
      continue
    }
    const id = typeof header.id === 'string' && header.id ? header.id : basename(dirname(path))
    let project = projects.get(key)
    if (project === undefined) {
      project = { key, cwd: header.cwd, ids: new Set(), tools: new Map() }
      projects.set(key, project)
    }
    for (const { name, time } of nested.values()) add(name, time)
    if (local.size === 0) continue
    project.ids.add(id)
    for (const [name, counts] of local) {
      const previous = project.tools.get(name) ?? { recent: 0, history: 0, lastAt: 0, recentSessions: new Set(), historySessions: new Set() }
      previous.recent += counts.recent
      previous.history += counts.history
      previous.lastAt = Math.max(previous.lastAt, counts.lastAt)
      if (counts.history > 0) previous.historySessions.add(id)
      if (counts.recent > 0) previous.recentSessions.add(id)
      project.tools.set(name, previous)
    }
  }

  result.complete = result.skippedFiles === 0 && result.badFrames === 0 && result.badLines === 0 && result.oversized === 0 && result.torn === 0 && result.readErrors === 0
  for (const project of projects.values()) {
    const tools = {}
    let recentCalls = 0
    let historyCalls = 0
    const recentIds = new Set()
    const historyIds = new Set()
    for (const [name, counts] of [...project.tools].sort(([a], [b]) => a.localeCompare(b))) {
      tools[name] = {
        recent: counts.recent, history: counts.history, lastAt: counts.lastAt,
        recentSessions: counts.recentSessions.size, historySessions: counts.historySessions.size,
      }
      recentCalls += counts.recent
      historyCalls += counts.history
      for (const id of counts.recentSessions) recentIds.add(id)
      for (const id of counts.historySessions) historyIds.add(id)
    }
    const names = Object.keys(tools).sort().join('\n')
    result.projects[project.key] = {
      key: project.key, cwd: project.cwd, updatedAt: now,
      window: { from: cutoffHistory, to: now, recentFrom: cutoffRecent },
      sessions: { recent: recentIds.size, history: historyIds.size },
      calls: { recent: recentCalls, history: historyCalls },
      tools,
      toolHash: createHash('sha256').update(names).digest('hex').slice(0, 16),
      complete: result.complete,
    }
  }
  return result
}

function isNeverPromote(name, patterns) {
  return patterns.some(pattern => pattern === name || (pattern.includes('*') && matchesPattern(name, pattern)))
}

/**
 * Decide the next automatic overlay for one project.
 * Manual rules are outside this module: only the previous automatic overlay
 * can ever be demoted, and callers still filter protected/deferred names.
 */
export function evaluateAdaptiveProject(stats, settings, now = Date.now()) {
  const candidates = []
  const previous = new Set(Array.isArray(stats?.promoted) ? stats.promoted : [])
  const tools = stats?.tools && typeof stats.tools === 'object' ? stats.tools : {}
  const eligible = (stats?.calls?.history ?? 0) >= settings.minSamples &&
    (stats?.sessions?.history ?? 0) >= settings.minSessions
  const next = []
  for (const name of [...new Set([...Object.keys(tools), ...previous])].sort()) {
    const tool = tools[name] ?? { recent: 0, history: 0, lastAt: 0, recentSessions: 0, historySessions: 0 }
    if (isNeverPromote(name, settings.neverPromote)) {
      if (previous.has(name)) candidates.push({ tool: name, action: 'demote', reason: 'never-promote', recent: tool.recent, recentSessions: tool.recentSessions, history: tool.history, historySessions: tool.historySessions })
      continue
    }
    if (previous.has(name)) {
      if (!eligible || stats?.complete === false) {
        next.push(name)
        candidates.push({ tool: name, action: 'keep', reason: stats?.complete === false ? 'incomplete-scan' : 'insufficient-samples', recent: tool.recent, recentSessions: tool.recentSessions, history: tool.history, historySessions: tool.historySessions })
        continue
      }
      const idleDays = tool.lastAt ? (now - tool.lastAt) / DAY_MS : Infinity
      if (idleDays >= settings.demoteIdleDays) candidates.push({ tool: name, action: 'demote', reason: 'idle', recent: tool.recent, recentSessions: tool.recentSessions, history: tool.history, historySessions: tool.historySessions })
      else { next.push(name); candidates.push({ tool: name, action: 'keep', reason: 'active', recent: tool.recent, recentSessions: tool.recentSessions, history: tool.history, historySessions: tool.historySessions }) }
      continue
    }
    if (!eligible) continue
    if (tool.recent >= settings.promoteMinCalls && tool.recentSessions >= settings.promoteMinSessions) {
      candidates.push({ tool: name, action: 'promote', reason: 'recent-hot', recent: tool.recent, recentSessions: tool.recentSessions, history: tool.history, historySessions: tool.historySessions })
      next.push(name)
    }
  }
  const kept = next.filter(name => previous.has(name))
    .sort((a, b) => (tools[b]?.recent ?? 0) - (tools[a]?.recent ?? 0) || a.localeCompare(b))
    .slice(0, settings.maxPromoted)
  const keptSet = new Set(kept)
  const fresh = next.filter(name => !previous.has(name))
    .sort((a, b) => (tools[b]?.recent ?? 0) - (tools[a]?.recent ?? 0) || a.localeCompare(b))
  const chosen = fresh.slice(0, Math.max(0, settings.maxPromoted - kept.length))
  const dropped = new Set(fresh.slice(chosen.length))
  for (let i = candidates.length - 1; i >= 0; i--) {
    if (candidates[i].action === 'promote' && dropped.has(candidates[i].tool)) candidates.splice(i, 1)
  }
  // A kept promotion that did not fit the cap is no longer applied; report it
  // as withdrawn rather than showing a misleading keep in the panel.
  for (const candidate of candidates) {
    if (candidate.action === 'keep' && previous.has(candidate.tool) && !keptSet.has(candidate.tool)) {
      candidate.action = 'demote'
      candidate.reason = 'cap-exceeded'
    }
  }
  return { promoted: [...kept, ...chosen].sort(), decisions: candidates, eligible }
}

function emptyStore() {
  return { version: ADAPTIVE_VERSION, updatedAt: 0, scan: null, projects: {} }
}

function sanitizeStoredProject(key, p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return
  if (p.key !== undefined && p.key !== key) return
  const promoted = p.promoted === undefined ? [] : p.promoted
  if (!Array.isArray(promoted) || !promoted.every(name => typeof name === 'string' && name.length > 0)) return
  const decisions = p.decisions === undefined ? [] : p.decisions
  if (!Array.isArray(decisions)) return
  for (const d of decisions) if (!d || typeof d !== 'object' || Array.isArray(d)) return
  return {
    ...p, key, cwd: typeof p.cwd === 'string' ? p.cwd : '',
    sessions: p.sessions && typeof p.sessions === 'object' && !Array.isArray(p.sessions) ? p.sessions : {},
    calls: p.calls && typeof p.calls === 'object' && !Array.isArray(p.calls) ? p.calls : {},
    promoted: [...promoted], decisions,
  }
}

export function readAdaptiveStore(path) {
  try {
    const text = readFileSync(path, 'utf8')
    const value = JSON.parse(text)
    if (!value || typeof value !== 'object' || value.version !== ADAPTIVE_VERSION ||
        typeof value.projects !== 'object' || value.projects === null) {
      return { store: emptyStore(), error: 'invalid adaptive profile' }
    }
    const projects = {}
    for (const [key, project] of Object.entries(value.projects)) {
      const clean = sanitizeStoredProject(key, project)
      if (clean === undefined) return { store: emptyStore(), error: 'invalid adaptive profile' }
      projects[key] = clean
    }
    return { store: { ...value, projects } }
  } catch (error) {
    if (error?.code === 'ENOENT') return { store: emptyStore() }
    return { store: emptyStore(), error: 'unreadable adaptive profile' }
  }
}

export function writeAdaptiveStore(path, store) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temporary, JSON.stringify(store, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    renameSync(temporary, path)
  } catch (error) {
    try { unlinkSync(temporary) } catch { /* Preserve the original write error. */ }
    throw error
  }
}

/**
 * Stateful service used by apply()/panel. The cached store is loaded
 * synchronously; a refresh runs asynchronously. Only a non-dry, enabled
 * profile can produce an overlay map for visibility.
 */
export function createAdaptiveTuning(rawSettings = {}, deps = {}) {
  const settings = normalizeAdaptiveConfig(rawSettings)
  const now = typeof deps.now === 'function' ? deps.now : () => Date.now()
  const path = adaptiveStorePath(deps.home)
  let loaded = readAdaptiveStore(path)
  let store = loaded.store
  let error = loaded.error ?? ''
  let inflight
  let disposed = false
  let epoch = 0
  const logger = deps.logger

  function projectsView() {
    return Object.values(store.projects ?? {}).map(p => ({
      key: p.key, cwd: p.cwd, updatedAt: p.updatedAt, window: p.window,
      sessions: p.sessions, calls: p.calls, toolHash: p.toolHash ?? '', decisions: p.decisions ?? [],
      promoted: p.promoted ?? [], eligible: p.eligible === true,
    })).slice(0, 32)
  }

  function snapshot() {
    const disk = readAdaptiveStore(path)
    if (!disk.error) store = disk.store
    return {
      mode: settings.enabled ? (settings.dryRun ? 'dry' : 'on') : 'off',
      enabled: settings.enabled, dryRun: settings.dryRun, windows: settings.windows,
      autoScan: settings.autoScan,
      thresholds: {
        minSamples: settings.minSamples, promoteMinCalls: settings.promoteMinCalls,
        demoteIdleDays: settings.demoteIdleDays, minSessions: settings.minSessions,
        promoteMinSessions: settings.promoteMinSessions, maxPromoted: settings.maxPromoted,
      },
      updatedAt: store.updatedAt || 0, scan: store.scan ?? null,
      error: error || undefined, projects: projectsView(),
    }
  }

  function overlayMap() {
    if (!settings.enabled || settings.dryRun) return undefined
    const disk = readAdaptiveStore(path)
    if (!disk.error) store = disk.store
    const map = {}
    for (const [key, project] of Object.entries(store.projects ?? {})) {
      const promoted = Array.isArray(project.promoted)
        ? project.promoted.filter(name => !isNeverPromote(name, settings.neverPromote)).slice(0, settings.maxPromoted)
        : []
      if (promoted.length > 0) map[key] = { promote: promoted }
    }
    return Object.keys(map).length ? map : undefined
  }

  async function refresh() {
    if (disposed) return snapshot()
    if (inflight) return inflight
    // Check the shared profile before creating a task: a read error returns
    // synchronously and must not leave a finished promise in inflight.
    const disk = readAdaptiveStore(path)
    if (disk.error) { error = disk.error; return snapshot() }
    const baseProjects = disk.store.projects ?? {}
    const startEpoch = epoch
    let run
    run = (async () => {
      try {
        const scan = await scanAdaptiveHistory({ home: adaptiveHome(deps.home), now: now(), settings, toolName: deps.toolName,
          shouldStop: () => disposed || epoch !== startEpoch })
        if (disposed) return snapshot()
        if (epoch !== startEpoch) return { ...snapshot(), error: 'adaptive refresh superseded' }
        const projects = {}
        for (const [key, stats] of Object.entries(scan.projects)) {
          const previous = baseProjects[key]?.promoted ?? []
          const decision = evaluateAdaptiveProject({ ...stats, promoted: previous }, settings, now())
          projects[key] = {
            ...stats,
            decisions: decision.decisions,
            eligible: decision.eligible,
            // A dry run never changes what is applied. When switching back to on,
            // the previous applied overlay is recomputed from scratch as usual.
            promoted: settings.dryRun ? [...previous] : decision.promoted,
          }
        }
        // A project absent from this scan has no fresh evidence (unreadable,
        // skipped, over budget). Never treat that as an idle demotion: keep
        // its previous overlay until a later scan can judge it.
        for (const [key, previousProject] of Object.entries(baseProjects)) {
          if (!Object.hasOwn(projects, key)) projects[key] = previousProject
        }
        const next = {
          version: ADAPTIVE_VERSION,
          updatedAt: now(),
          scan: { files: scan.files, skippedFiles: scan.skippedFiles, bytes: scan.bytes,
            badFrames: scan.badFrames, badLines: scan.badLines, readErrors: scan.readErrors,
            oversized: scan.oversized, torn: scan.torn, aborted: scan.aborted, at: scan.at },
          projects,
        }
        try {
          writeAdaptiveStore(path, next)
          store = next
          error = ''
        } catch (writeError) {
          error = 'adaptive profile save failed'
          logger?.warn?.('lazy-tools: adaptive profile save failed: ' + String(writeError?.message ?? writeError))
        }
      } catch (refreshError) {
        error = String(refreshError?.message ?? refreshError)
        logger?.warn?.('lazy-tools: adaptive scan failed: ' + error)
      } finally { if (inflight === run) inflight = undefined }
      return snapshot()
    })()
    inflight = run
    return run
  }

  function clear() {
    epoch += 1
    inflight = undefined
    const next = emptyStore()
    next.updatedAt = now()
    try { writeAdaptiveStore(path, next); store = next; error = '' } catch { error = 'adaptive profile save failed' }
    return snapshot()
  }

  function dispose() { disposed = true }

  return { settings, snapshot, refresh, clear, overlayMap, dispose, path }
}
