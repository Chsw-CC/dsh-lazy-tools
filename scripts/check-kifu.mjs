// Real Cordis Loader, DSH registry, preset lifecycle and both compaction services.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Loader, { Group } from '@deepseek-ai/cordis-plugin-loader'
import { AgentPresetRegistry } from '@deepseek-ai/dsh-agent-preset-registry'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { ToolsService } from '@deepseek-ai/dsh-tools'
import { createScope } from '@deepseek-ai/dsh-scope'
const { withKifu } = await import(new URL('./kifu.js', import.meta.resolve('@chsw/dsh-lazy-tools')))

const home = mkdtempSync(join(tmpdir(), 'lazy-kifu-'))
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
  root.provide('agents', { list: () => [] })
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
  await save(['ptc'], ['standard', 'ptc'])
  await check(base, bundled)
  await loader.update('lazy', { disabled: true })
  await check(base)
  await loader.update('lazy', { disabled: false })
  await check(base, bundled)
  await loader.root.update([])
  await loader.await()
  await loader.root.update([{ ...lazy, config: { kifuPresets: ['standard'], purgePreset: false } }, preset('standard'), preset('ptc')])
  await check(bundled)
  assert.equal(globalThis[Symbol.for('dsh-gokifu.engine')], undefined)
  console.log('DSH opt-in, stale save, retained Agent, multi-preset, disable, reload and cold start passed.')
} finally {
  await root.fiber.dispose()
  rmSync(home, { recursive: true, force: true })
}
