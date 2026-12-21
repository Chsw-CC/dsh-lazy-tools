import { validPreset } from './presets.js'
import { randomUUID } from 'node:crypto'
import { kifuOptions } from './kifu-options.js'

// Cordis 4 inlines the FiberState const enum. The editor can return through
// the old request handler after the new instance has already taken ownership.
const ACTIVE = 2
const revisions = new WeakMap()
const instances = new WeakMap()
const backfillOwners = new WeakMap()
const busyRoots = new Set()

// Use the real owner, never the service proxy or the standalone global bridge.
export function bindKifuInstance(ctx, engine) {
  const fiber = ctx.fiber
  instances.set(fiber, engine)
  ctx.effect(() => () => {
    if (instances.get(fiber) === engine) instances.delete(fiber)
  }, 'lazy-tools: release kifu panel binding')
}

// The same directory can be mounted in several presets and retained revisions.
// Only the current owner schedules work, and a later revision waits for it.
export function acquireBackfill(engine) {
  const owner = backfillOwners.get(engine.ctx.fiber)
  const root = engine.chess.graphDir
  if (!owner || owner() !== engine || busyRoots.has(root)) return null
  busyRoots.add(root)
  return () => busyRoots.delete(root)
}

const BASIC = '@deepseek-ai/dsh-compaction-basic'
const ENGINE = '@chsw/dsh-lazy-tools/kifu-engine'
const PRESET = '@deepseek-ai/dsh-agent-preset'
const companions = new Set(['@deepseek-ai/dsh-command-compact', '@deepseek-ai/dsh-compaction-tool-result-pruner', '@deepseek-ai/dsh-compaction-image-offload'])

// Only replace a single, unambiguous provider in a private service realm.
// Preserve Loader expression objects and the user's complete original declaration.
export function withKifu(config) {
  const rows = config?.plugins
  if (!Array.isArray(rows)) return
  const groups = rows.filter(row => row?.id === 'compaction' || row?.isolate?.compaction)
  const [group] = groups
  if (groups.length !== 1 || group.name !== 'cordis:group' || group.group !== true || group.disabled ||
      group.isolate?.compaction !== true || !Array.isArray(group.config)) return
  const providers = group.config.filter(row => !companions.has(row?.name))
  const [basic] = providers
  if (providers.length !== 1 || basic?.name !== BASIC || basic.disabled || basic.group || basic.isolate?.compaction ||
      group.config.some(row => row?.name !== BASIC && (row?.group || row?.isolate?.compaction))) return
  const replacement = { ...group, config: group.config.map(row => row === basic ? { ...row, name: ENGINE } : row) }
  return { ...config, plugins: rows.map(row => row === group ? replacement : row) }
}

function usesKifu(config) {
  return config?.plugins?.some(row => row?.isolate?.compaction === true && Array.isArray(row.config) &&
    row.config.some(member => member?.name === ENGINE)) === true
}

function presetEntries(loader) {
  return Array.from(loader?.entries?.() ?? []).filter(entry => entry.options?.name === PRESET &&
    validPreset(entry.options.config?.id) && !entry.disabled)
}

function selection(list) {
  return Array.isArray(list) ? [...new Set(list.filter(validPreset))].sort() : []
}

function equal(a, b) {
  return a.length === b.length && a.every((value, i) => b[i] === value)
}

function service(ctx, key) {
  try { return ctx.get?.(key) } catch { return undefined }
}

// The panel edits retainRatio, but an inherited absolute retainTokens would
// take precedence in the engine and make that ratio a no-op.
export function mergeKifuMemberConfig(inherited, overrides) {
  const config = { ...inherited, ...overrides }
  if (Object.hasOwn(overrides, 'retainRatio') && !Object.hasOwn(overrides, 'retainTokens')) delete config.retainTokens
  return config
}

// Cordis resolves the declaration again when a preset restarts. Overlay only
// its running configuration, never commit an engine reference to a user preset.
// Existing agents keep their generation through DSH's normal retention rules.
export async function activateKifu(ctx, selected, overrides = {}, panelEngine) {
  const loader = service(ctx, 'loader')
  const registry = service(ctx, 'agentPresets')
  if (typeof registry?.inspectCompositions !== 'function') return
  try { await import('./kifu-engine.js') }
  catch { ctx.logger?.warn?.('lazy-tools: 棋谱依赖不可用，保留原压缩引擎'); return }
  const touched = new WeakSet()
  const rejected = new WeakSet()
  // Inventory includes old Agents. Bind each transient overlay to the actual
  // child fiber instead. Registry diagnostics here would wait on our own load.
  const mounts = new Map()
  let disposed = false
  ctx.on('internal/config', (fiber, next) => {
    const config = next()
    const entry = fiber.entry
    if (entry?.options?.name === ENGINE) {
      const mount = mounts.get(entry.options.lazyToolsRevision)
      if (mount) {
        mount.child = fiber
        backfillOwners.set(fiber, panelEngine)
        mounts.delete(mount.key)
      }
      return config
    }
    if (disposed || entry?.options?.name !== PRESET || !selected.includes(config?.id) ||
        rejected.has(entry) || !presetEntries(loader).includes(entry)) return config
    const patched = withKifu(config)
    if (!patched) return config
    const previous = revisions.get(entry)
    if (previous) mounts.delete(previous.key)
    const mount = { key: randomUUID() }
    const group = patched.plugins.find(row => row?.isolate?.compaction === true)
    const member = group.config.find(row => row.name === ENGINE)
    member.lazyToolsRevision = mount.key
    member.config = mergeKifuMemberConfig(member.config, overrides)
    mounts.set(mount.key, mount)
    revisions.set(entry, mount)
    touched.add(entry)
    return patched
  }, { global: true })
  ctx.effect(() => async () => {
    disposed = true
    mounts.clear()
    for (const entry of presetEntries(loader)) {
      if (!touched.has(entry)) continue
      const fiber = entry.fiber
      if (!fiber?.uid || entry.disabled || !usesKifu(fiber.effectiveConfig)) continue
      try { await fiber.restart() } catch { /* owner may already be unloading */ }
    }
  }, 'lazy-tools: restore original preset declarations')
  for (const entry of presetEntries(loader)) {
    const fiber = entry.fiber
    const config = entry.options.config
    if (disposed || !selected.includes(config.id) || !withKifu(config) || !fiber?.uid ||
        !fiber.effectiveConfig || usesKifu(fiber.effectiveConfig)) continue
    try {
      await fiber.restart()
      if (disposed || fiber !== entry.fiber || !usesKifu(fiber.effectiveConfig)) continue
      // A failed activation can still produce a registered, broken definition.
      if (revisions.get(entry)?.child?.state === ACTIVE) continue
    } catch { /* fall through to the original declaration */ }
    rejected.add(entry)
    if (!disposed && fiber === entry.fiber && fiber.uid && !entry.disabled) {
      try { await fiber.restart() } catch { ctx.logger?.warn?.('lazy-tools: 恢复压缩引擎失败，请检查预设'); continue }
    }
    ctx.logger?.warn?.('lazy-tools: 棋谱挂载失败，已请求恢复原压缩引擎')
  }
}

export function installKifu(ctx, ids, settings = {}) {
  const selected = selection(ids)
  let disposed = false
  ctx.effect?.(() => () => { disposed = true }, 'lazy-tools: release kifu owner')
  let options
  try { options = kifuOptions(settings) }
  catch { ctx.logger?.warn?.('lazy-tools: 棋谱参数或路径无效，已保留原压缩引擎') }
  let ready
  if (selected.length && options) {
    // Panel shows options.config (defaults + explicit kifuConfig). Use the same
    // complete values as the engine override so inherited member.config values
    // (for example maxTokens: 4096) cannot diverge from what the panel edits.
    const overrides = { ...options.config, graphDir: options.graphDir }
    if (service(ctx, 'agentPresets') && service(ctx, 'loader')) ready = activateKifu(ctx, selected, overrides, panelEngine)
    else ctx.inject?.(['loader', 'agentPresets'], child => activateKifu(child, selected, overrides, panelEngine))
  }
  const owner = ctx.fiber?.entry
  function snapshot() {
    try {
      const editor = service(ctx, 'configEditor')
      const registry = service(ctx, 'agentPresets')
      const supported = typeof registry?.inspectCompositions === 'function'
      const entries = presetEntries(service(ctx, 'loader'))
      const enabled = selection(owner ? owner.options?.config?.kifuPresets : selected)
      const all = new Map(enabled.map(id => [id, { id, name: id, enabled: true, available: false, active: false }]))
      for (const entry of entries) {
        const config = entry.options.config
        const id = config.id
        all.set(id, { id, name: config.name || id, enabled: enabled.includes(id),
          available: supported && typeof entry.fiber?.restart === 'function' && Boolean(withKifu(config)),
          active: enabled.includes(id) && usesKifu(entry.fiber?.effectiveConfig) &&
            revisions.get(entry)?.child?.state === ACTIVE })
      }
      return { panel: true, editable: Boolean(owner && editor?.edit && editor.entries?.().includes(owner)), presets: [...all.values()] }
    } catch { return { editable: false, presets: [], error: '无法读取模式。Preset list unavailable.' } }
  }
  async function save(body) {
    const state = snapshot()
    if (!state.editable || !Array.isArray(body?.presets) || !Array.isArray(body.previous) ||
        !body.presets.every(validPreset) || !body.previous.every(validPreset)) throw new Error('Invalid selection')
    const next = selection(body.presets)
    const before = selection(body.previous)
    if (!next.every(id => state.presets.some(row => row.id === id && (row.available || row.enabled)))) throw new Error('Unavailable preset')
    const editor = service(ctx, 'configEditor')
    await editor.edit(owner, current => {
      if (!equal(selection(current.kifuPresets), before)) throw new Error('Stale selection')
      return { ...current, kifuPresets: next }
    })
    return snapshot()
  }
  function panelEngine() {
    if (disposed) return
    for (const entry of presetEntries(service(ctx, 'loader'))) {
      const child = revisions.get(entry)?.child
      if (child?.state !== ACTIVE || !selected.includes(entry.options.config.id) || !usesKifu(entry.fiber?.effectiveConfig)) continue
      const engine = instances.get(child)
      if (engine && engine.chess.graphDir === options?.graphDir) return engine
    }
  }
  return { enabled: selected.length > 0, snapshot, save, ready, options, panelEngine }
}
