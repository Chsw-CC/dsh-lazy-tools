import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'bun:test'
import { registerPanel } from '../lib/panel-routes.js'
import { createUsage, usageStorePath } from '../lib/usage.js'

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

test('share labels within one snapshot across presets, but never across reused session IDs or polls', async () => {
  const usage = createUsage('lookup', agent => agent.preset)
  const session = { id: 'shared', header: { createdAt: 1 } }
  const resumed = { id: 'shared', header: { createdAt: 2 } }
  for (const [preset, observed] of [['old', session], ['writer', resumed], ['code', resumed]]) {
    await usage.track({ agent: { preset, session: observed }, name: preset }, pass)
  }
  let queries = 0, title = 'new'
  const services = {
    sessions: { get: () => resumed },
    sessionTitle: { get: s => { queries++; return { title: s === session ? 'old' : title } } },
  }
  const ctx = { get: key => services[key] }
  assert.deepEqual(usage.snapshot(ctx).map(row => row.title), ['new', 'new', 'old'])
  assert.equal(queries, 2)
  title = 'renamed'
  assert.deepEqual(usage.snapshot(ctx, 'writer').map(row => [row.title, row.calls]), [['renamed', [['writer', 1]]]])
  assert.equal(queries, 3)
  title = ''
  assert.deepEqual(usage.snapshot(ctx).map(row => row.title), [undefined, undefined, 'old'])
  assert.equal(queries, 5)
})

test('panel retains historical preset choices and only reads titles for requested usage', async () => {
  const usage = createUsage('lookup', agent => agent.preset)
  for (let i = 0; i < 98; i++) {
    usage.beginTurn({ preset: 'archive', session: { id: 'private-' + i } }, 1)
  }
  const agent = { preset: 'writer', session: { id: 'shared' } }
  usage.beginTurn(agent, 1)
  await usage.track({ agent, name: 'write' }, pass)
  agent.preset = 'code'
  usage.beginTurn(agent, 2)
  await usage.track({ agent, name: 'read' }, pass)
  assert.deepEqual(usage.presetRows(), [{ preset: 'code' }, { preset: 'writer' }, { preset: 'archive' }])
  const lookups = [], projections = []
  const services = {
    connection: { requestRejection: req => req.authorized ? undefined : { status: 403 } },
    agentPresets: { list: () => [{ id: 'unused' }] },
    sessions: { get: id => { lookups.push(id); return { id } } },
    sessionProjections: { getProjections(s) { projections.push(s.id); return { values: { title: s.id } } } },
  }
  const routes = new Map()
  registerPanel({
    get: key => services[key],
    inject: (_, register) => register({
      webServer: { register: route => routes.set(route.path, route.handler) },
      effect: factory => factory(),
    }),
  }, {
    usage, toolName: 'lookup', toolIndex: () => new Map(), currentAllow: () => [], protectedToolNames: () => new Set(),
    readScope: () => ({ tools: [] }), compression: { snapshot: () => ({}) },
  })
  async function request(query = '', authorized = true, expected = 200) {
    let status, body
    await routes.get('/lazy-tools/api')({ method: 'GET', url: '/lazy-tools/api' + query, authorized }, {
      writeHead(code) { status = code }, end(value) { body = JSON.parse(value) },
    })
    assert.equal(status, expected, body.message)
    return body
  }
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = join(tmpdir(), randomUUID())
  try {
    const publicView = await request('', false)
    for (const key of ['usage', 'presets', 'preset', 'storage', 'compression']) assert.ok(!(key in publicView))
    await request('?preset=writer', false, 403)
    await request('?preset=missing', true, 400)
    assert.deepEqual((await request('?presets=available')).choices, [{ id: 'unused', name: 'unused' }])
    assert.deepEqual((await request('?preset=unused')).usage, [])
    assert.deepEqual(lookups, [])
    assert.deepEqual(projections, [])
    const writer = await request('?preset=writer')
    assert.deepEqual(writer.presets.map(p => p.id), ['unused', 'code', 'writer', 'archive'])
    assert.deepEqual(writer.usage.map(r => [r.id, r.preset, r.turns]), [['shared', 'writer', [[1, [['write', 1]]]]]])
    assert.deepEqual(lookups, ['shared'])
    assert.deepEqual(projections, ['shared'])
    assert.equal((await request()).usage.length, 100)
    assert.equal(lookups.length, 1 + 99)
    assert.deepEqual(projections, lookups)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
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

test('usage counts survive a plugin reload through the persisted projection', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lazy-usage-'))
  const storePath = join(dir, 'usage.json')
  const now = 1_800_000_000_000
  try {
    const first = createUsage('lookup', a => a.preset, { storePath, now: () => now })
    const agent = { id: 'session-1', preset: 'writer', session: { id: 'session-1', header: { createdAt: 123, cwd: 'private path' } } }
    first.beginTurn(agent, 1)
    await first.track(call('session-1', 'read', { agent }), pass)
    await first.track(call('session-1', 'read', { agent }), pass)
    const before = first.snapshot()[0]
    assert.deepEqual(before.calls, [['read', 2]])
    assert.equal(first.flush(), true)
    const saved = JSON.parse(readFileSync(storePath, 'utf8'))
    assert.equal(saved.version, 1)
    assert.deepEqual(Object.keys(saved.sessions[0]).sort(), ['calls', 'createdAt', 'id', 'lastAt', 'preset', 'turns'])
    assert.equal(JSON.stringify(saved).includes('private path'), false)
    assert.equal(JSON.stringify(saved).includes('arguments'), false)

    const second = createUsage('lookup', a => a.preset, { storePath, now: () => now })
    assert.deepEqual(second.snapshot()[0], before)
    const live = { id: 'session-1', header: { createdAt: 123 } }
    assert.equal(second.snapshot({ get: key => key === 'sessions' ? { get: () => live } : key === 'sessionTitle' ? { get: () => ({ title: '持久化标题' }) } : undefined })[0].title, '持久化标题')
    const next = { id: 'session-1', preset: 'writer', session: live }
    second.beginTurn(next, 2)
    await second.track(call('session-1', 'read', { agent: next }), pass)
    second.dispose()
    const third = createUsage('lookup', a => a.preset, { storePath, now: () => now })
    const after = third.snapshot()[0]
    assert.deepEqual(after.calls, [['read', 3]])
    assert.deepEqual(after.turns, [[1, [['read', 2]]], [2, [['read', 1]]]])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a corrupt usage store is ignored rather than breaking statistics', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lazy-usage-bad-'))
  const storePath = join(dir, 'usage.json')
  try {
    writeFileSync(storePath, '{ not json')
    assert.deepEqual(createUsage('lookup', () => '', { storePath }).snapshot(), [])
    assert.equal(usageStorePath('/tmp/home'), join('/tmp/home', 'plugins-data', 'dsh-lazy-tools', 'usage.json'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('restoring caps turn history at MAX_TURNS without touching session totals', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lazy-usage-turns-'))
  const storePath = join(dir, 'usage.json')
  try {
    const turns = Array.from({ length: 120 }, (_, i) => [i + 1, [['read', 1]]])
    writeFileSync(storePath, JSON.stringify({ version: 1, savedAt: 1, sessions: [
      { id: 'bound', preset: '', lastAt: 1, calls: [['read', 123]], turns },
    ] }))
    const [row] = createUsage('lookup', () => '', { storePath }).snapshot()
    assert.equal(row.turns.length, 100)
    assert.equal(row.turns[0][0], 21)
    assert.deepEqual(row.calls, [['read', 123]])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a successful write is always recoverable within the same byte budget', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lazy-usage-size-'))
  const storePath = join(dir, 'usage.json')
  const options = { storePath, maxStoreBytes: 1200 }
  try {
    const usage = createUsage('lookup', a => a.preset, options)
    const agent = { id: 'big', preset: 'writer' }
    for (let turn = 1; turn <= 40; turn++) {
      usage.beginTurn(agent, turn)
      await usage.track(call('big', 'read', { agent }), pass)
      await usage.track(call('big', 'write', { agent }), pass)
    }
    assert.equal(usage.flush(), true)
    assert.ok(statSync(storePath).size <= 1200)
    const [row] = createUsage('lookup', a => a.preset, options).snapshot()
    assert.ok(row.calls.reduce((sum, [, count]) => sum + count, 0) > 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a disposed usage instance cannot schedule a late write after reload', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lazy-usage-dispose-'))
  const storePath = join(dir, 'usage.json')
  try {
    const usage = createUsage('lookup', () => '', { storePath })
    const agent = { id: 'late' }
    await usage.track(call('late', 'read', { agent }), pass)
    assert.equal(usage.dispose(), true)
    await usage.track(call('late', 'late_tool', { agent }), pass)
    await new Promise(resolve => setTimeout(resolve, 300))
    assert.equal(readFileSync(storePath, 'utf8').includes('late_tool'), false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('restored rows distinguish a reused session id by its createdAt', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lazy-usage-identity-'))
  const storePath = join(dir, 'usage.json')
  try {
    const first = createUsage('lookup', undefined, { storePath })
    await first.track(call('same', 'old_call', { agent: { id: 'same', session: { id: 'same', header: { createdAt: 1 } } } }), pass)
    first.flush()
    const second = createUsage('lookup', undefined, { storePath })
    await second.track(call('same', 'new_call', { agent: { id: 'same', session: { id: 'same', header: { createdAt: 2 } } } }), pass)
    const rows = second.snapshot()
    assert.equal(rows.length, 2)
    assert.deepEqual(rows.find(row => row.calls.some(([name]) => name === 'old_call')).calls, [['old_call', 1]])
    assert.deepEqual(rows.find(row => row.calls.some(([name]) => name === 'new_call')).calls, [['new_call', 1]])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
