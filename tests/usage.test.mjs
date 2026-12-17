import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { createUsage } from '../lib/usage.js'

const pass = async () => ({ ok: true })
const call = (id, name, extra) => ({ agent: { id }, name, token: Symbol(), ...extra })

test('read renamed, delegated and cached session titles without exposing headers or opening logs', async () => {
  const stats = createUsage('lookup')
  const header = { id: 's1', version: 1, createdAt: 1, cwd: 'private path' }
  const session = { id: 's1', header }
  await stats.track(call('s1', 'weather', { agent: { session } }), pass)
  let current = '需求汇总'
  const services = { sessionTitle: { get: s => s === session ? { title: current } : undefined } }
  const ctx = { get: key => services[key] }
  const title = () => stats.snapshot(ctx)[0].title
  assert.equal(title(), '需求汇总')
  current = '新标题'
  assert.equal(title(), '新标题')
  const resumed = { id: 's1', header }
  services.sessions = { get: id => id === 's1' ? resumed : undefined }
  services.sessionTitle.get = s => s === resumed ? { title: '重新打开后改名' } : undefined
  assert.equal(title(), '重新打开后改名')
  assert.equal(stats.snapshot()[0].title, undefined)
  assert.ok(!JSON.stringify(stats.snapshot(ctx)).includes('private path'))
  services.sessionProjections = { getProjections: () => ({ values: { title: current, subagent: { label: '子任务' } } }) }
  assert.equal(title(), '子任务')
  services.sessionTitle.get = () => { throw new Error('detached') }
  services.sessionProjections = { getProjectionsFromCache: (key, fields) => key === header && fields.join() === 'title,subagent'
    ? { values: { title: '历史标题' } } : undefined }
  assert.equal(title(), '历史标题')
  services.sessionProjections = { snapshot: () => ({ values: { title: '早期版本' } }) }
  assert.equal(title(), '早期版本')
  services.sessionProjections = null
  assert.equal(title(), undefined)
})

test('count allowed executions once per session without retaining arguments or results', async () => {
  const { track, snapshot } = createUsage('lookup')
  const first = call('agent', 'weather', { agent: { id: 'agent', session: { id: 's1' } }, arguments: { location: 'secret' } })
  const expected = { isError: true, content: 'confidential' }
  assert.equal(await track(first, async () => expected), expected)
  await track(first, pass)
  await track(call('s1', 'weather'), pass)
  await track(call('s2', 'weather'), pass)
  await track(call('s2', '__proto__'), pass)
  await track(call('s2', 'lookup'), pass)
  await track(call('s2', 'cancelled', { signal: AbortSignal.abort() }), pass)
  await track({ name: 'anonymous' }, pass)
  const rows = snapshot()
  assert.deepEqual(rows.map(r => [r.id, r.calls]), [
    ['s2', [['weather', 1], ['__proto__', 1]]], ['s1', [['weather', 2]]],
  ])
  assert.doesNotMatch(JSON.stringify(rows), /secret|confidential|location/)
  rows[0].calls[0][1] = 99
  assert.equal(snapshot()[0].calls[0][1], 1)
})

test('count concurrent native and nested calls, excluding wrappers from both parent protocols', async () => {
  const { track, snapshot } = createUsage('lookup')
  const script = call('s', 'run_code')
  const box = call('s', 'lookup', { parent: { token: script.token } })
  const direct = call('s', 'run_code')
  await Promise.all([
    track(script, () => track(box, () => track(call('s', 'forecast', { parent: box.token }), pass))),
    track(direct, () => Promise.all([1, 2].map(() => track(call('s', 'read', { parent: direct.token }), pass)))),
    track(call('s', 'run_code'), pass),
  ])
  const error = new Error('dispatch failed')
  await assert.rejects(track(call('s', 'failed'), async () => { throw error }), e => e === error)
  assert.deepEqual(Object.fromEntries(snapshot()[0].calls), { forecast: 1, read: 2, run_code: 1, failed: 1 })
})

test('do not count the host on-demand MCP loader as a work call', async () => {
  const { track, snapshot } = createUsage('lookup')
  const nativeLoader = { definition: { guidance: { section: 'mcp:docs:tools', order: 'MCP_SERVERS', text: 'catalog' } } }
  await track(call('s', 'mcp__docs__load_tools', nativeLoader),
    () => track(call('s', 'mcp__docs__search', { parent: { token: 'loader' } }), pass))
  await track(call('s', 'mcp__static__load_tools'), pass)
  assert.deepEqual(Object.fromEntries(snapshot()[0].calls), {
    mcp__docs__search: 1,
    mcp__static__load_tools: 1,
  })
})

test('retain the most recently used sessions and merge resumed agents under their original session ID', async () => {
  const { track, snapshot } = createUsage('lookup')
  for (let i = 0; i < 100; i++) await track(call('s' + i, 'read'), pass)
  await track(call('s0', 'read'), pass)
  await track(call('s100', 'read'), pass)
  const rows = snapshot()
  assert.equal(rows.length, 100)
  assert.deepEqual(rows.slice(0, 2).map(row => row.id), ['s100', 's0'])
  assert.deepEqual(rows[1].calls, [['read', 2]])
  assert.ok(!rows.some(row => row.id === 's1'))
})

test('one session records distinct admitted turns, empty turns and independent preset scopes', async () => {
  const usage = createUsage('lookup', agent => agent.mode)
  const agent = { id: 'a', mode: 'code' }
  const invoke = () => usage.track(call('a', 'read', { agent }), pass)
  usage.beginTurn(agent, 1)
  await invoke()
  usage.beginTurn(agent, 1)
  await invoke()
  usage.beginTurn(agent, 2)
  agent.mode = 'research'
  usage.beginTurn(agent, 3)
  await invoke()
  const [research, code] = usage.snapshot()
  assert.equal(code.preset, 'code')
  assert.deepEqual(code.turns, [[1, [['read', 2]]], [2, []]])
  assert.deepEqual(research.turns, [[3, [['read', 1]]]])
  assert.equal(research.preset, 'research')
  research.turns[0][1][0][1] = 90
  assert.equal(usage.snapshot()[0].turns[0][1][0][1], 1)
})

test('turn history is bounded without losing older session totals', async () => {
  const { track, beginTurn, snapshot } = createUsage('lookup')
  const agent = { id: 'session' }
  for (let i = 1; i <= 105; i++) {
    beginTurn(agent, i)
    await track(call('session', 'read', { agent }), pass)
  }
  const [row] = snapshot()
  assert.equal(row.turns.length, 100)
  assert.equal(row.turns[0][0], 6)
  assert.deepEqual(row.calls, [['read', 105]])
})

test('do not assign an off-turn execution to a previous preset after switching', async () => {
  const { track, beginTurn, snapshot } = createUsage('lookup', a => a.preset)
  const agent = { id: 'session', preset: 'writer' }
  beginTurn(agent, 5)
  agent.preset = 'coding'
  await track(call('session', 'read', { agent }), pass)
  assert.deepEqual(snapshot().map(r => [r.preset, r.turns, r.calls]), [
    ['coding', [], [['read', 1]]], ['writer', [[5, []]], []],
  ])
})
