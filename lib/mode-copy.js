/**
 * Copy a Session with its history into another Agent preset.
 *
 * The important part is not serialising a Session by hand. DSH owns the fork
 * protocol: `SessionData.fork()` validates the boundary, writes the inherited
 * marker and closes an open turn with the host's own synthetic results. This
 * module only supplies a new Session id, the target preset and the workspace
 * transition. On hosts without that protocol it reports the limitation instead
 * of falling back to a guessed seed layout.
 *
 * @module dsh-lazy-tools/mode-copy
 */

import { randomUUID } from 'node:crypto'
import { errorMessage } from './compat.js'
import { confirmArchive } from './archive-confirm.js'

/** How long listing presets may wait before the menu falls back or reports empty. */
const LIST_TIMEOUT_MS = 1500
/** Attempts to observe the copied Session in durable storage after publication. */
const VERIFY_ATTEMPTS = 3
/** Delay between durable reads; some persistence backends materialise lazily. */
const VERIFY_DELAY_MS = 100

export function serviceOf(ctx, name) {
  if (!ctx) return undefined
  try {
    const value = typeof ctx.get === 'function' ? ctx.get(name) : undefined
    if (value !== undefined && value !== null) return value
  } catch {
    // A Cordis proxy throws for an unavailable property; try the direct read too.
  }
  try {
    const value = ctx[name]
    if (value !== undefined && value !== null) return value
  } catch {
    // The service is not available in this context.
  }
  return undefined
}

/** Whether a value can name an Agent preset on the wire. */
export function validModeId(id) {
  return typeof id === 'string' && id.length > 0 && id.length < 200
    && id.trim() === id && !/[\u0000-\u001f]/.test(id)
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function withTimeout(start, ms, label) {
  let timer
  try {
    return await Promise.race([
      Promise.resolve().then(start),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label + '超时')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

function modeRow(row) {
  if (row === null || typeof row !== 'object' || !validModeId(row.id)) return undefined
  return {
    id: row.id,
    name: typeof row.name === 'string' && row.name.trim().length > 0 ? row.name.trim() : row.id,
    description: typeof row.description === 'string' ? row.description : '',
    ...(typeof row.broken === 'string' && row.broken.length > 0 ? { broken: row.broken } : {}),
  }
}

/**
 * List the presets the host currently reports, including broken ones so the
 * caller can explain why they are disabled. A read failure must reach the menu
 * so it can offer a retry instead of caching an empty roster.
 */
export async function listModes(ctx, timeoutMs = LIST_TIMEOUT_MS) {
  const presets = serviceOf(ctx, 'agentPresets')
  if (typeof presets?.list !== 'function') throw new Error('当前宿主未提供模式列表。')
  const rows = await withTimeout(() => presets.list(), timeoutMs, '读取模式')
  if (!Array.isArray(rows)) throw new Error('模式列表格式无效。')
  return rows.map(modeRow).filter(Boolean)
}

/**
 * Read the child's own model route. This mirrors what the host's official
 * Session creation path passes: an omitted route lets the host choose.
 */
export function readAgentOptions(ctx) {
  try {
    const selection = serviceOf(ctx, 'agentDefaultModel')?.currentSelection?.()
    if (selection !== null && typeof selection === 'object'
      && typeof selection.provider === 'string' && typeof selection.model === 'string') {
      return {
        provider: selection.provider,
        model: selection.model,
        ...(typeof selection.reasoningEffort === 'string' ? { reasoningEffort: selection.reasoningEffort } : {}),
      }
    }
  } catch {
    // Fall back to the host's default route.
  }
  return {}
}

async function closeData(data) {
  try {
    if (data !== null && typeof data === 'object' && typeof data.close === 'function') await data.close()
  } catch {
    // Closing a read view must not hide the actionable copy result.
  }
}

/**
 * Open one source observation. DSH 0.3 exposes a live-preferred observation
 * that owns read-only data with `fork()`. Older 0.3 hosts expose the same fork
 * on `sessionData.open(id, { mode: 'read' })`, which is used only when the
 * observation service is unavailable.
 */
async function openSource(ctx, sessionId) {
  const query = serviceOf(ctx, 'sessionQuery')
  if (typeof query?.observeSession === 'function') {
    const observation = await query.observeSession(sessionId, { projectionMode: 'none' })
    const data = observation?.data
    if (data === undefined || data === null || typeof data.fork !== 'function') {
      await disposeObservation(observation)
      throw new Error('当前宿主不支持从只读会话数据复制历史，请升级 DSH。')
    }
    return { data, prepared: observation.source === 'prepared', persisted: observation.persistedEventCount,
      close: () => disposeObservation(observation) }
  }

  const dataService = serviceOf(ctx, 'sessionData')
  if (typeof dataService?.open !== 'function') {
    throw new Error('当前宿主没有 sessionQuery.observeSession 或 sessionData.open，无法读取会话历史。请升级 DSH。')
  }
  const data = await dataService.open(sessionId, { mode: 'read' })
  if (data === undefined || data === null || typeof data.fork !== 'function') {
    await closeData(data)
    throw new Error('当前宿主不支持从只读会话数据复制历史，请升级 DSH。')
  }
  return { data, prepared: true, close: () => closeData(data) }
}

async function disposeObservation(observation) {
  try {
    if (observation !== null && typeof observation === 'object') {
      if (typeof observation.dispose === 'function') await observation.dispose()
      else if (typeof observation[Symbol.dispose] === 'function') observation[Symbol.dispose]()
    }
  } catch {
    // The observation lease is only a read snapshot.
  }
}

async function readStoredSession(ctx, sessionId, cut) {
  const dataService = serviceOf(ctx, 'sessionData')
  if (typeof dataService?.open === 'function') {
    const data = await dataService.open(sessionId, { mode: 'read' })
    try {
      // Read views can contain synthetic turn closers beyond the durable log.
      // When the persisted length is available, only fetch the fork marker.
      const count = data?.persistedEventCount
      const bounded = Number.isSafeInteger(count) && count >= 0 && count <= data.seq
      if (count !== undefined && !bounded) throw new Error('无效的落盘事件计数。')
      const range = bounded ? [cut, cut + 1] : []
      const events = bounded && count <= cut ? [] : typeof data?.readEvents === 'function'
        ? await data.readEvents(...range)
        : (typeof data?.snapshotEvents === 'function' ? data.snapshotEvents(...range) : [])
      return {
        header: data?.header,
        inheritedEventCount: data?.inheritedEventCount,
        eventCount: count ?? events.length,
        marker: events[bounded ? 0 : cut],
      }
    } finally {
      await closeData(data)
    }
  }

  const persistence = serviceOf(ctx, 'sessionPersistence')
  if (typeof persistence?.open === 'function') {
    const handle = await persistence.open(sessionId, 'read')
    try {
      const chunk = await handle.read()
      const events = Array.isArray(chunk) ? chunk : (Array.isArray(chunk?.events) ? chunk.events : [])
      return {
        header: handle.header,
        inheritedEventCount: handle.inheritedEventCount,
        eventCount: events.length,
        marker: events[cut],
      }
    } finally {
      try { await handle.close() } catch { /* The read already produced the evidence. */ }
    }
  }
  throw new Error('运行时没有可读的会话存储，无法复核复制结果。')
}

async function verifyStoredHistory(ctx, sessionId, modeId, expectedEventCount, expectedInherited) {
  let eventCount = 0
  let reason = '尚未读到新会话事件。'
  for (let attempt = 0; attempt < VERIFY_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await sleep(VERIFY_DELAY_MS)
    try {
      const stored = await readStoredSession(ctx, sessionId, expectedInherited)
      if (stored.header?.id !== sessionId) {
        return { ok: false, eventCount: 0, reason: '落盘会话标识不匹配。' }
      }
      if (stored.header.agentPreset !== modeId && stored.eventCount > 0) {
        return { ok: false, eventCount: 0, reason: '落盘会话的模式与目标不匹配。' }
      }
      eventCount = stored.eventCount
      const marker = stored.marker
      const hasMarker = marker?.seq === expectedInherited && marker.type === 'session/end-seed' && marker.data?.inherited === true
      const inherited = Number(stored.inheritedEventCount)
      if (eventCount >= expectedEventCount && inherited === expectedInherited && hasMarker) {
        return { ok: true, eventCount }
      }
      if (eventCount < expectedEventCount) reason = `落盘 ${eventCount} 条，少于 seed 的 ${expectedEventCount} 条。`
      else if (!hasMarker) reason = '新会话的历史标记没有落盘。'
      else reason = `继承前缀为 ${String(inherited)}，期望 ${String(expectedInherited)} 条。`
    } catch (error) {
      eventCount = 0
      reason = errorMessage(error)
    }
  }
  return { ok: false, eventCount, reason }
}

async function attachToWorkspace(ctx, sessionId, sourceSessionId, cwd) {
  const registry = serviceOf(ctx, 'workspaceRegistry')
  if (registry === undefined) return { attached: false, reason: '运行时没有 workspaceRegistry，无法把复制体挂回原工作区。' }
  let workspace
  try {
    if (typeof registry.list === 'function') {
      const list = await registry.list()
      if (Array.isArray(list)) {
        workspace = list.find(row => Array.isArray(row?.sessionIds) && row.sessionIds.includes(sourceSessionId))
      }
    }
  } catch {
    // Fall back to resolving the recorded working directory.
  }
  if (workspace === undefined && typeof cwd === 'string' && cwd.length > 0 && typeof registry.resolveByPath === 'function') {
    try { workspace = await registry.resolveByPath(cwd) } catch { /* Report below when no workspace was found. */ }
  }
  if (workspace === undefined || typeof workspace.attachSession !== 'function') {
    return { attached: false, reason: '找不到原会话所属的工作区。' }
  }
  try {
    await workspace.attachSession(sessionId)
    return { attached: true }
  } catch (error) {
    return { attached: false, reason: errorMessage(error) }
  }
}

async function pinSession(ctx, sessionId) {
  const registry = serviceOf(ctx, 'workspaceRegistry')
  if (registry === undefined || typeof registry.pinSession !== 'function') return { pinned: false }
  try {
    await registry.pinSession(sessionId)
    return { pinned: true }
  } catch (error) {
    return { pinned: false, reason: errorMessage(error) }
  }
}

function sourceCount(source) {
  const { seq, persistedEventCount } = source.data
  const count = source.prepared ? (source.persisted ?? persistedEventCount ?? seq) : seq
  return Number.isSafeInteger(seq) && Number.isSafeInteger(count) && count >= 0 && count <= seq ? count : 0
}

async function matchesSource(ctx, sessionId, cut) {
  const source = await openSource(ctx, sessionId)
  try {
    return source.data.header?.id === sessionId && sourceCount(source) === cut
  } finally {
    await source.close()
  }
}

// Menu acknowledgements and direct copies can arrive through different scopes.
// Serialize the preflight, workspace write and final observation per source.
const archiveTails = new Map()

async function archiveSession(ctx, sessionId, cut) {
  const previous = archiveTails.get(sessionId) ?? Promise.resolve()
  const current = previous.then(() => archiveVerifiedSource(ctx, sessionId, cut))
  const tail = current.catch(() => {}) // A failed operation must not reject the next one.
  archiveTails.set(sessionId, tail)
  try {
    return await current
  } finally {
    if (archiveTails.get(sessionId) === tail) archiveTails.delete(sessionId)
  }
}

async function archiveVerifiedSource(ctx, sessionId, cut) {
  const registry = serviceOf(ctx, 'workspaceRegistry')
  if (typeof registry?.archiveSession !== 'function') {
    return { archived: false, reason: '宿主不支持归档，已保留原会话。' }
  }
  try {
    if (!await matchesSource(ctx, sessionId, cut)) return { archived: false, reason: '原会话已变化，已保留原会话。' }
    const ids = registry.archivedSessionIds
    if (!Array.isArray(ids)) return { archived: false, reason: '无法确认原会话归档状态，未修改。' }
    if (ids.includes(sessionId)) return { archived: false, reason: '原会话此前已归档，未修改。' }
    return await confirmArchive(sessionId, () => writeAndVerifyArchive(ctx, registry, sessionId, cut))
  } catch (error) {
    return { archived: false, reason: errorMessage(error) }
  }
}

async function writeAndVerifyArchive(ctx, registry, sessionId, cut) {
  // DSH checks activity inside its write queue. Never interrupt a live turn.
  try {
    await registry.archiveSession(sessionId, { stopActivity: false })
  } catch (error) {
    return { archived: false, committed: false, verified: false, reason: errorMessage(error) }
  }
  // The host call returned successfully. From here the archive may already be
  // committed even if the post-check cannot read the source again; report that
  // separately so the embedded engine can keep its closeout instead of losing it.
  let sourceMatches = false
  let reason = '原会话在归档期间有新记录，副本仅包含复制时的历史。'
  try {
    sourceMatches = await matchesSource(ctx, sessionId, cut)
  } catch (error) {
    reason = '无法复核归档后的原会话：' + errorMessage(error)
  }
  // A concurrent unarchive changes the workspace without appending history.
  // Never compensate an unreadable workspace by issuing another write.
  let archivedNow
  try {
    const ids = registry.archivedSessionIds
    if (Array.isArray(ids)) archivedNow = ids.includes(sessionId)
  } catch { /* The copy is valid, but its source's archive is unconfirmed. */ }
  if (sourceMatches) {
    if (archivedNow === true) return { archived: true, committed: true, verified: true }
    if (archivedNow === false) {
      return { archived: false, committed: false, verified: false, reason: '无法确认原会话的归档状态，请检查归档列表。' }
    }
    return { archived: false, committed: true, verified: false, reason: '无法确认原会话的归档状态，请检查归档列表。' }
  }
  if (archivedNow === false) {
    return { archived: false, committed: false, verified: false, reason: '请检查归档列表，原会话可能已归档。' + reason }
  }
  return { archived: false, committed: true, verified: false, reason: '请检查归档列表，原会话可能已归档。' + reason }
}

// The menu may open a copy long after its original verification. Use only
// server-side evidence and refuse to stop a source that has moved on.
export async function archiveOpenedCopy(ctx, sourceId, copy) {
  const cut = copy.inheritedEventCount
  const verified = await verifyStoredHistory(ctx, copy.sessionId, copy.mode, cut + copy.closeCount, cut)
  if (!verified.ok) return { archived: false, reason: verified.reason }
  return archiveSession(ctx, sourceId, cut)
}

/**
 * Copy `sessionId` into `mode` with the host's own fork implementation.
 *
 * The source Session is not modified before the copy exists and its durable
 * event count has been verified. Workspace attach, pin and archival are
 * reported separately: a failure in any of them never turns a created copy
 * into a failed copy, and archival is never attempted before creation and
 * verification succeed.
 *
 * @param {any} ctx - Host context carrying the DSH services.
 * @param {{ sessionId: string, mode: string, archiveOld?: boolean }} input
 * @returns {Promise<Record<string, any>>} A result with `ok` and details.
 */
export async function copySessionToMode(ctx, input) {
  const sessionId = typeof input?.sessionId === 'string' ? input.sessionId : ''
  const modeId = typeof input?.mode === 'string' ? input.mode : ''
  if (sessionId.length === 0) return { ok: false, code: 'invalid-session', reason: '缺少要复制的会话。' }
  if (!validModeId(modeId)) return { ok: false, code: 'invalid-mode', reason: '缺少或无效的目标模式。' }

  const agents = serviceOf(ctx, 'agents')
  const presets = serviceOf(ctx, 'agentPresets')
  if (agents === undefined || typeof agents.createFromData !== 'function') {
    return { ok: false, code: 'unsupported-host', reason: '当前宿主不提供 agents.createFromData，无法创建换模式的副本，请升级 DSH。' }
  }
  if (presets === undefined || typeof presets.mount !== 'function') {
    return { ok: false, code: 'unsupported-host', reason: '当前宿主不提供 agentPresets.mount，无法切换副本的模式，请升级 DSH。' }
  }

  let modes
  try { modes = await listModes(ctx) } catch (error) {
    return { ok: false, code: 'modes-failed', reason: `读取模式失败：${errorMessage(error)}` }
  }
  const mode = modes.find(row => row.id === modeId)
  if (mode === undefined) return { ok: false, code: 'unknown-mode', reason: `找不到模式「${modeId}」。` }
  if (mode.broken !== undefined) return { ok: false, code: 'mode-unavailable', reason: `模式「${mode.name}」当前不可用：${mode.broken}` }
  if (typeof presets.resolve === 'function') {
    try {
      const resolved = await presets.resolve(modeId)
      if (typeof resolved?.broken === 'string' && resolved.broken.length > 0) {
        return { ok: false, code: 'mode-unavailable', reason: `模式「${mode.name}」当前不可用：${resolved.broken}` }
      }
    } catch (error) {
      return { ok: false, code: 'mode-unavailable', reason: `目标模式当前不可用：${errorMessage(error)}` }
    }
  }

  let source
  try {
    source = await openSource(ctx, sessionId)
  } catch (error) {
    return { ok: false, code: 'source-unreadable', reason: `读取会话历史失败：${errorMessage(error)}` }
  }
  const sourceData = source.data
  const sourceHeader = sourceData?.header
  if (sourceHeader?.id !== sessionId) {
    await source.close()
    return { ok: false, code: 'source-unreadable', reason: '读取到的原会话标识不匹配。' }
  }
  // A cold read may append interrupted-turn closers in memory only. Fork the
  // persisted cut so the host's fork closers, not read-repair closers, become
  // the inherited suffix. A live observation has no persistedEventCount and
  // forks at its current tail.
  const boundary = sourceCount(source) - 1
  if (!Number.isSafeInteger(boundary) || boundary < 0) {
    await source.close()
    return { ok: false, code: 'empty-source', reason: '这条会话还没有可复制的历史事件。' }
  }
  const cwd = typeof sourceHeader?.cwd === 'string' && sourceHeader.cwd.length > 0 ? sourceHeader.cwd : undefined
  const childId = 'session-' + randomUUID()
  let childData
  let forkError
  try {
    childData = await sourceData.fork(childId, {
      at: boundary,
      meta: { agentPreset: mode.id, ...(cwd === undefined ? {} : { cwd }) },
    })
  } catch (error) {
    forkError = error
  } finally {
    await source.close()
  }
  if (childData === undefined || childData === null) {
    return { ok: false, code: 'fork-failed', reason: `构造历史副本失败：${forkError === undefined ? '宿主没有返回副本数据' : errorMessage(forkError)}` }
  }

  const expectedEventCount = Number(childData.seq)
  const expectedInherited = Number(childData.inheritedEventCount)
  if (!Number.isSafeInteger(expectedEventCount) || expectedEventCount <= expectedInherited
    || expectedInherited !== boundary + 1 || childData.header?.id !== childId || childData.header.agentPreset !== mode.id) {
    await closeData(childData)
    return { ok: false, code: 'fork-failed', reason: '宿主返回的历史副本数据不完整。' }
  }

  try {
    await agents.createFromData(childData, {
      mode: 'create',
      agentOptions: readAgentOptions(ctx),
      setup: async agentCtx => {
        await presets.mount(agentCtx, mode.id)
      },
    })
  } catch (error) {
    // createFromData rolls its own unpublished data back; this is only a
    // best-effort safety net for alternate host implementations.
    await closeData(childData)
    return { ok: false, code: 'create-failed', reason: `创建复制体会话失败：${errorMessage(error)}` }
  }

  const imported = await verifyStoredHistory(ctx, childId, mode.id, expectedEventCount, expectedInherited)
  if (!imported.ok) {
    return {
      ok: false,
      code: 'verify-failed',
      partial: true,
      sessionId: childId,
      mode: mode.id,
      modeName: mode.name,
      reason: `复制体会话已建（${childId}），但历史落盘复核未通过：${imported.reason}`,
    }
  }

  const workspace = await attachToWorkspace(ctx, childId, sessionId, cwd)
  const pin = workspace.attached ? await pinSession(ctx, childId) : { pinned: false }
  const archiveSkipped = input.archiveOld !== true || !workspace.attached
  const archived = archiveSkipped ? { archived: false } : await archiveSession(ctx, sessionId, expectedInherited)

  return {
    ok: true,
    sessionId: childId,
    mode: mode.id,
    modeName: mode.name,
    cwd: cwd ?? null,
    copiedEventCount: boundary + 1,
    inheritedEventCount: expectedInherited,
    importedEventCount: imported.eventCount,
    closeCount: Math.max(0, expectedEventCount - expectedInherited),
    verified: true,
    attached: workspace.attached,
    pinned: pin.pinned,
    archived: archived.archived,
    ...(archived.committed === true && archived.archived !== true ? { archiveCommitted: true } : {}),
    ...(workspace.reason === undefined ? {} : { attachReason: workspace.reason }),
    ...(pin.reason === undefined ? {} : { pinReason: pin.reason }),
    ...(archived.reason === undefined ? {} : { archiveReason: archived.reason }),
    ...(archiveSkipped ? { archiveSkipped: true } : {}),
  }
}

function describeResult(result) {
  const parts = [
    `已复制到「${result.modeName}」（${result.sessionId}）`,
    `带过 ${result.inheritedEventCount} 条历史事件`,
  ]
  if (result.archived) parts.push('原会话已归档')
  else if (result.archiveCommitted) parts.push('原会话可能已归档（宿主已提交，复核未通过）')
  else if (result.archiveSkipped) parts.push('原会话保留')
  if (typeof result.archiveReason === 'string') parts.push('归档未完成：' + result.archiveReason)
  if (result.attached === false && typeof result.attachReason === 'string') {
    parts.push('未能挂回原工作区：' + result.attachReason)
  }
  if (result.pinned === false && typeof result.pinReason === 'string') {
    parts.push('未能置顶：' + result.pinReason)
  }
  return parts.join('；')
}

/**
 * Register the `/mode-copy <mode> [--keep-old]` fallback. Registration is
 * optional: a host without the commands service keeps the menu route working.
 */
export function registerModeCopyCommand(ctx, config, warn = message => console.warn('[dsh-lazy-tools] ' + message)) {
  const install = scope => {
    const commands = serviceOf(scope, 'commands')
    if (commands === undefined || typeof commands.register !== 'function') return
    const definition = {
      name: 'mode-copy',
      description: '把当前会话连同历史复制到另一个模式。可用 --keep-old 保留原会话。',
      input: { hint: '<模式 id> [--keep-old]' },
      handler: async invocation => {
        const sessionId = typeof invocation?.agent?.id === 'string' ? invocation.agent.id : ''
        if (sessionId.length === 0) return { kind: 'error', text: '当前没有会话上下文，无法复制。' }
        if (invocation?.signal?.aborted === true) return { kind: 'error', text: '已取消。' }
        const raw = String(invocation?.rawInput ?? '').trim()
        const keepOld = /(?:^|\s)--keep-old(?=\s|$)/.test(raw)
        const modeId = raw.replace(/(?:^|\s)--keep-old(?=\s|$)/g, ' ').trim()
        if (modeId.length === 0) {
          let modes
          try { modes = await listModes(ctx) } catch (error) {
            return { kind: 'error', text: '读取模式失败：' + errorMessage(error) }
          }
          if (modes.length === 0) return { kind: 'error', text: '缺少目标模式，当前没有可用模式。' }
          const available = modes.map(row => row.id + '(' + row.name + (row.broken === undefined ? '' : '，不可用') + ')').join('、')
          return { kind: 'error', text: '缺少目标模式。可用：' + available }
        }
        const result = await copySessionToMode(ctx, {
          sessionId,
          mode: modeId,
          archiveOld: !keepOld && config.archiveOld === true,
        })
        if (result.ok !== true) return { kind: 'error', text: '复制失败：' + (result.reason ?? '未知错误') }
        return { kind: 'success', text: describeResult(result) }
      },
    }
    try {
      const register = () => {
        try {
          return commands.register(definition)
        } catch (error) {
          warn('注册 /mode-copy 失败：' + errorMessage(error))
          return () => {}
        }
      }
      if (typeof scope.effect === 'function') scope.effect(register, 'lazy-tools: mode-copy command')
      else register()
    } catch (error) {
      warn('注册 /mode-copy 失败：' + errorMessage(error))
    }
  }

  if (typeof ctx?.inject === 'function') {
    try { ctx.inject(['commands'], install) } catch (error) { warn('等待 commands 服务失败：' + errorMessage(error)) }
  } else {
    install(ctx)
  }
}
