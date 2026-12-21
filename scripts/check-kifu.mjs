// Real Cordis Loader, DSH registry, preset lifecycle and both compaction services.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { zstdCompressSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Loader, { Group } from '@deepseek-ai/cordis-plugin-loader'
import { AgentPresetRegistry } from '@deepseek-ai/dsh-agent-preset-registry'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { ToolsService } from '@deepseek-ai/dsh-tools'
import { createScope } from '@deepseek-ai/dsh-scope'
const { withKifu } = await import(new URL('./kifu.js', import.meta.resolve('@chsw/dsh-lazy-tools')))

// Resolve symlinked temp aliases first: readKifuLibrary refuses paths that differ from realpath.
const home = mkdtempSync(join(realpathSync(tmpdir()), 'lazy-kifu-'))
process.env.DSH_HOME = home
process.env.DSH_GOKIFU_NO_HEAL = '1'
const root = new Context()
const base = '@deepseek-ai/dsh-compaction-basic'
const bundled = '@chsw/dsh-lazy-tools/kifu-engine'
const routes = new Map()
const preset = id => ({ id: 'preset-' + id, name: '@deepseek-ai/dsh-agent-preset', config: { id, plugins: [
  { id: 'compaction', name: 'cordis:group', group: true, isolate: { compaction: true }, config: [
    { id: 'compaction-basic', name: base },
  ] },
] } })
try {
  for (const key of ['sessions', 'tokenMeter', 'llm']) root.provide(key, {})
  root.provide('webServer', { register(route) { routes.set(route.path, route.handler); return () => routes.delete(route.path) } })
  root.provide('agents', { list: () => [], roots: () => [{ session: { id: 'parent' } }] })
  const calls = []
  root.provide('subagents', { providers: new Map([['spawn', {}]]), async startActivation(spec) {
    calls.push(spec)
    return { childId: 'fixture-child', result: Promise.resolve({ stopReason: 'completed',
      structured: { text: '## 目标\n- 验证旧棋谱\n\n## 已建立事实\n- ' + '模拟摘要。'.repeat(120) } }) }
  } })
  root.provide('connection', { requestRejection() {} })
  root.provide('workingDirectory', { get: () => home, ensure: async () => home })
  root.provide('sessionProjections', { register: async definition => ({ stateOf: () => definition.init() }) })
  await root.plugin(Loader, { baseUrl: import.meta.url }).await()
  const loader = root.get('loader')
  loader.builtins.group = Group
  await root.plugin(AgentPresetRegistry, { default: 'standard' }).await()
  await root.plugin(SystemPrompt).await()
  await root.plugin(ToolsService).await()
  const registry = root.get('agentPresets')
  root.provide('configEditor', {
    entries: () => [...loader.entries()],
    async edit(entry, change) {
      assert.equal(entry.options.id, 'lazy')
      await loader.update('lazy', { config: change(entry.options.config ?? {}) })
      await loader.await()
    },
  })
  const standard = preset('standard')
  const original = JSON.stringify(standard)
  const group = standard.config.plugins[0]
  const member = group.config[0]
  const applyGroup = overrides => withKifu({ plugins: [{ ...group, ...overrides }] })
  for (const overrides of [
    { disabled: true }, { isolate: {} }, { config: [{ ...member, disabled: true }] },
    { config: [{ ...member, name: 'dsh-gokifu-compact/engine' }] },
    { config: [member, { name: 'third-party' }] }, { config: [member, member] },
  ]) assert.equal(applyGroup(overrides), undefined)
  const companions = [{ name: '@deepseek-ai/dsh-command-compact' },
    { name: '@deepseek-ai/dsh-compaction-tool-result-pruner', config: { thresholdChars: 8192 } }]
  const configured = { ...member, config: { threshold: 0.81 } }
  assert.deepEqual(applyGroup({ config: [configured, ...companions] }).plugins[0].config,
    [{ ...configured, name: bundled }, ...companions])
  const lazy = { id: 'lazy', name: '@chsw/dsh-lazy-tools', config: { archiveOld: false, purgePreset: false } }
  await loader.root.update([standard, preset('ptc'), lazy])
  await loader.await()
  async function check(expected, ptc = base) {
    await loader.await()
    const current = await registry.list()
    assert.deepEqual(current.filter(item => item.broken), [])
    for (const id of ['standard', 'ptc']) {
      const revisions = registry.inspectCompositions().filter(item => item.id === id)
      assert.equal(revisions.length, 1, JSON.stringify(current))
      assert.deepEqual(revisions[0].leakedServices, [])
      assert.deepEqual(revisions[0].modules.map(row => row.moduleName).filter(name => name !== 'cordis:group'), [id === 'standard' ? expected : ptc])
    }
    assert.equal(JSON.stringify(standard), original)
  }
  async function save(presets, previous, expected = 200) {
    const handler = routes.get('/lazy-tools/api/kifu')
    assert.ok(handler)
    const req = { method: 'POST', headers: { 'content-type': 'application/json' }, async *[Symbol.asyncIterator]() { yield JSON.stringify({ presets, previous }) } }
    let status, result
    await handler(req, { writeHead(code) { status = code }, end(text) { result = JSON.parse(text) } })
    assert.equal(status, expected, JSON.stringify(result))
    if (expected !== 200) return
    assert.deepEqual(result.kifu.presets.filter(p => p.active).map(p => p.id).sort(), [...presets].sort())
    assert.deepEqual(result.kifu.presets.filter(p => p.enabled).map(p => p.id).sort(), [...presets].sort())
    assert.equal(loader.resolve('lazy').options.config.archiveOld, false)
  }
  await check(base)
  const panel = async (body = { action: 'state' }, headers = {}, expected = 200) => {
    const handler = routes.get('/lazy-tools/api/kifu/panel')
    assert.ok(handler)
    let status, result
    await handler({ method: 'POST', headers: { 'content-type': 'application/json', ...headers },
      async *[Symbol.asyncIterator]() { yield JSON.stringify(body) } }, {
      writeHead(code) { status = code }, end(text) { result = JSON.parse(text) },
    })
    assert.equal(status, expected, JSON.stringify(result))
    return result
  }
  await panel({}, { 'sec-fetch-site': 'cross-site' }, 403)
  await panel({}, { origin: 'https://elsewhere.invalid', host: 'localhost' }, 403)
  const off = await panel()
  assert.equal(off.ok, true, JSON.stringify(off))
  assert.equal(off.canBackfill, false)
  assert.equal(off.config.autoArchiveBackfill, false)
  assert.equal(off.fields.some(field => ['graphDir', 'autoBackfill', 'foreignPresets'].includes(field.key)), false)
  await save(['missing'], [], 409)
  await save(['standard'], [])
  await check(bundled)
  await save(['ptc'], [], 409)
  const retained = createScope(root, {})
  await registry.mount(retained.ctx, 'standard')
  // DSH exposes the isolated service through a Cordis proxy.
  const engine = registry.serviceFor(retained, 'compaction')
  assert.deepEqual(await engine.closeoutNow(null), { ok: false, error: 'no session' })
  await save([], ['standard'])
  const fresh = createScope(root, {})
  await registry.mount(fresh.ctx, 'standard')
  assert.ok(registry.inspectCompositions(retained.ctx)[0].modules.some(mod => mod.moduleName === bundled))
  assert.ok(registry.inspectCompositions(fresh.ctx)[0].modules.some(mod => mod.moduleName === base))
  await fresh.dispose()
  // The previously retained revision disappears while restart is in flight.
  // Both before and after the restart there is exactly one active Kifu.
  const standardFiber = loader.resolve('preset-standard').fiber
  const restart = standardFiber.restart.bind(standardFiber)
  let released = false
  standardFiber.restart = async () => {
    await restart()
    if (!released) {
      released = true
      await retained.dispose()
    }
  }
  await save(['standard', 'ptc'], [])
  delete standardFiber.restart
  assert.equal(released, true)
  await check(bundled, bundled)
  const on = await panel()
  assert.deepEqual(on.activePresets.sort(), ['ptc', 'standard'])
  assert.equal(on.canBackfill, true)
  for (const patch of [{ graphDir: home }, { foreignPresets: true }, { retainRatio: 0.7 }, { maxTokens: 1 },
    { summarizationModel: 'missing-provider' }, { autoArchiveBackfill: 'yes' }]) {
    assert.equal((await panel({ action: 'save', revision: on.revision, patch })).ok, false)
  }
  assert.equal((await panel({ action: 'backfill-subagent', revision: on.revision })).ok, false)
  const once = { action: 'backfill-subagent', revision: on.revision, confirm: true, summarizationProvider: 'fixture', summarizationModel: 'test' }
  const empty = await panel(once)
  assert.equal(empty.ok, true, JSON.stringify(empty))
  assert.equal(empty.report.dispatched, false)
  assert.equal(empty.report.due, 0)
  assert.equal(calls.length, 0)
  const childKey = {}
  const child = createScope(root, childKey)
  await registry.mount(child.ctx, 'lazy-tools-kifu-offline-summary')
  for (const name of ['structured_output', 'other_child_tool']) {
    child.ctx.get('tools').register({ name, description: name, parameters: {}, execute: async () => '',
      output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] } })
  }
  assert.deepEqual(child.ctx.get('tools').getAll(childKey).map(tool => tool.name), ['structured_output'])
  assert.equal(child.ctx.get('tools').get('other_child_tool', childKey), undefined)
  await child.dispose()
  const change = { action: 'save', revision: on.revision, patch: { summaryMode: 'rules', firstFoldRatio: 0.37 } }
  assert.deepEqual(await panel(change), { ok: true })
  await check(bundled, bundled)
  assert.equal((await panel(change)).ok, false)
  assert.equal((await panel(once)).ok, false)
  assert.equal((await panel()).config.firstFoldRatio, 0.37)
  assert.equal(loader.resolve('lazy').options.config.archiveOld, false)
  const saved = createScope(root, {})
  await registry.mount(saved.ctx, 'ptc')
  assert.equal(registry.serviceFor(saved, 'compaction').chess.summaryMode, 'rules')
  await saved.dispose()
  await save(['ptc'], ['standard', 'ptc'])
  await check(base, bundled)
  await loader.update('lazy', { disabled: true })
  await check(base)
  assert.equal(registry.inspectCompositions().some(row => row.id === 'lazy-tools-kifu-offline-summary'), false, 'unload should retire offline preset')
  await loader.update('lazy', { disabled: false })
  await check(base, bundled)
  await loader.root.update([])
  await loader.await()
  await loader.root.update([{ ...lazy, config: { kifuPresets: ['standard'], purgePreset: false } }, preset('standard'), preset('ptc')])
  await check(bundled)
  assert.equal(globalThis[Symbol.for('dsh-gokifu.engine')], undefined)
  const custom = join(home, 'prior-kifu')
  const prior = join(custom, 'sessions', 'older')
  mkdirSync(prior, { recursive: true })
  const path = join(prior, 'graph.json')
  const data = JSON.stringify({ version: 1, sessionId: 'older', nodes: {}, edges: {}, order: [], foldCount: 2, cwd: 'secret-path' })
  writeFileSync(path, data)
  await loader.update('lazy', { config: { ...lazy.config, kifuGraphDir: custom, kifuPresets: ['standard'] } })
  await check(bundled)
  const legacy = await panel({ action: 'state', sessionId: 'older' })
  assert.equal(legacy.latest?.foldCount, 2, JSON.stringify(legacy))
  assert.equal(legacy.customDir, true)
  assert.equal(legacy.canBackfill, true)
  assert.ok(!JSON.stringify(legacy).includes('secret-path'))
  assert.equal(readFileSync(path, 'utf8'), data)
  const continued = createScope(root, {})
  await registry.mount(continued.ctx, 'standard')
  const current = registry.serviceFor(continued, 'compaction')
  assert.equal(current.chess.graphDir, custom)
  assert.equal(current.persist.load({ id: 'older' }).graph.foldCount, 2)
  const foreign = join(custom, 'sessions', 'foreign')
  mkdirSync(foreign)
  writeFileSync(join(foreign, 'graph.json'), data)
  const blocked = current.persist.load({ id: 'foreign' })
  assert.equal(blocked.deltaUnreadable, true)
  assert.equal(current.persist.flush({ id: 'foreign' }, blocked.graph, { full: true }).ok, false)
  assert.equal(readFileSync(join(foreign, 'graph.json'), 'utf8'), data)
  const logDir = join(home, 'sessions', '--workspace--', 'session-prior')
  mkdirSync(logDir, { recursive: true })
  const log = join(logDir, 'session.v4.jsonl.zstd')
  const rows = [{ type: 'session', version: 4, id: 'session-prior' }]
  for (let seq = 1; seq <= 60; seq++) rows.push({ seq, type: seq % 2 ? 'user/message' : 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'private-evidence-' + seq }] } } })
  writeFileSync(log, zstdCompressSync(Buffer.from(rows.map(row => JSON.stringify(row)).join('\n') + '\n')))
  const stamp = Date.now() - 600000
  utimesSync(log, stamp / 1000, stamp / 1000)
  const priorDir = join(custom, 'sessions', 'prior')
  mkdirSync(priorDir)
  writeFileSync(join(priorDir, 'graph.json'), JSON.stringify({ version: 1, sessionId: 'prior', cwd: home,
    rootUserNodeIds: ['n1'], nodes: { n1: { id: 'n1', kind: 'user', seq: 1, text: 'prior', constraints: [], ts: stamp },
      n2: { id: 'n2', kind: 'agent', seq: 60, text: 'end', ts: stamp } }, edges: {}, order: ['n1', 'n2'],
    stateIndex: {}, foldMarks: [], createdAt: stamp, updatedAt: stamp }))
  const report = await panel({ ...once, revision: legacy.revision })
  assert.equal(report.report?.persisted, true, JSON.stringify(report))
  assert.equal(report.report.segments, 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].agentPreset, 'lazy-tools-kifu-offline-summary')
  assert.equal(calls[0].agentOptions.model, 'test')
  const updated = await panel({ action: 'state', sessionId: 'prior' })
  assert.equal(updated.foldMarks[0].trigger, 'archive-offline')
  assert.ok(!JSON.stringify([report, updated]).includes('private-evidence-'))
  await continued.dispose()
  await save([], ['standard'])
  const disabled = await panel({ action: 'state', sessionId: 'prior' })
  assert.equal(disabled.canBackfill, false)
  assert.deepEqual(disabled.activePresets, [])
  assert.deepEqual(disabled.foldMarks, updated.foldMarks)
  assert.equal(readFileSync(path, 'utf8'), data)
  console.log('Kifu panel settings, stale writes, access checks, old records and custom root passed.')
  console.log('DSH opt-in, stale save, retained Agent, multi-preset, disable, reload and cold start passed.')
} finally {
  await root.fiber.dispose()
  rmSync(home, { recursive: true, force: true })
}
