import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { copySessionToMode, listModes, registerModeCopyCommand } from '../lib/mode-copy.js'
import { registerModeRoutes } from '../lib/mode-routes.js'
import { pendingArchive } from '../lib/archive-confirm.js'

const sourceEvents = [
  { type: 'turn/start', seq: 0, time: 1, data: { turn: 0 } },
  {
    type: 'user/message', seq: 1, time: 2, surfaceOp: 'append',
    data: { message: { id: 'u1', role: 'user', content: [{ type: 'text', text: 'hello' }] } },
  },
  { type: 'turn/end', seq: 2, time: 3, data: { turn: 0, reason: { kind: 'complete' } } },
]

function makeHost(overrides = {}) {
  const calls = []
  const modes = overrides.modes ?? [
    { id: 'standard', name: '标准' },
    { id: 'writer', name: '写作' },
    { id: 'ptc', name: 'PTC' },
  ]
  let storedEvents = []
  let childId = ''
  let childMode
  let childInherited = 0
  let verifyCalls = 0
  const sourceSeq = overrides.sourceSeq ?? sourceEvents.length
  const persisted = overrides.persisted ?? sourceSeq
  const sourceData = {
    header: { id: overrides.sourceId ?? 'session-old', cwd: 'C:/work/demo', agentPreset: 'standard' },
    seq: sourceSeq,
    ...(persisted === undefined ? {} : { persistedEventCount: persisted }),
    inheritedEventCount: 0,
    async fork(id, options) {
      calls.push(['fork', id, options])
      if (overrides.forkError) throw overrides.forkError
      childId = id
      childMode = options.meta.agentPreset
      const prefix = sourceEvents.slice(0, options.at + 1).map(event => ({ ...event }))
      childInherited = prefix.length
      storedEvents = [
        ...prefix,
        { type: 'session/end-seed', seq: prefix.length, time: 9, data: { inherited: true } },
      ]
      return {
        header: { id, isSeeded: true, agentPreset: options.meta?.agentPreset },
        seq: storedEvents.length,
        inheritedEventCount: childInherited,
        async close() { calls.push(['childData.close']) },
      }
    },
    async close() { calls.push(['sourceData.close']) },
  }
  const observation = {
    source: overrides.prepared ? 'prepared' : 'live',
    persistedEventCount: overrides.prepared ? persisted : undefined,
    header: sourceData.header,
    data: sourceData,
    [Symbol.dispose]() { calls.push(['observation.dispose']) },
  }
  const agents = {
    async createFromData(data, options) {
      calls.push(['createFromData', data.header.id, data.header.agentPreset, options.mode, options.agentOptions, typeof options.setup])
      if (overrides.createError) throw overrides.createError
      await options.setup({})
      return { agent: { id: data.header.id } }
    },
  }
  if (overrides.noCreateFromData === true) delete agents.createFromData
  const presets = {
    async list() {
      calls.push(['presets.list'])
      if (overrides.listError) throw overrides.listError
      return modes
    },
    ...(overrides.noResolve === true ? {} : {
      async resolve(id) {
        calls.push(['presets.resolve', id])
        const row = modes.find(item => item.id === id)
        return row === undefined ? { id } : { ...row }
      },
    }),
    async mount(_agentCtx, id) {
      calls.push(['mount', id])
      if (overrides.mountError) throw overrides.mountError
    },
  }
  if (overrides.noMount === true) delete presets.mount
  const sessionData = {
    async open(id, options) {
      calls.push(['sessionData.open', id, options?.mode])
      if (id === 'session-old') return sourceData
      if (id !== childId) throw new Error('unknown session ' + id)
      verifyCalls += 1
      if (overrides.emptyReads !== undefined && verifyCalls <= overrides.emptyReads) {
        return {
          header: { id },
          inheritedEventCount: 0,
          seq: 0,
          async readEvents() { return [] },
          async close() { calls.push(['verify.close']) },
        }
      }
      if (overrides.verifyError) throw overrides.verifyError
      return {
        header: { id: overrides.storedId ?? id, isSeeded: true, agentPreset: overrides.storedMode ?? childMode },
        inheritedEventCount: childInherited,
        seq: storedEvents.length,
        persistedEventCount: overrides.storedCount,
        async readEvents(...range) {
          overrides.onRead?.(range)
          return storedEvents.slice(...range)
        },
        async close() { calls.push(['verify.close']) },
      }
    },
  }
  const workspace = {
    sessionIds: overrides.workspaceIncludesSource === false ? [] : ['session-old'],
    async attachSession(id) {
      calls.push(['attachSession', id])
      if (overrides.attachError) throw overrides.attachError
    },
  }
  const registry = {
    archivedSessionIds: [],
    list() {
      calls.push(['workspaces.list'])
      return overrides.workspaces ?? [workspace]
    },
    async resolveByPath(path) {
      calls.push(['resolveByPath', path])
      return overrides.resolveWorkspace ?? workspace
    },
    async pinSession(id) {
      calls.push(['pinSession', id])
      if (overrides.pinError) throw overrides.pinError
    },
    async archiveSession(id, options) {
      calls.push(['archiveSession', id, options])
      if (overrides.archiveError) throw overrides.archiveError
      registry.archivedSessionIds = [id]
      overrides.duringArchive?.(sourceData)
    },
    async unarchiveSession(id) {
      calls.push(['unarchiveSession', id])
      registry.archivedSessionIds = []
    },
  }
  const services = {
    agentPresets: presets,
    agents,
    sessionData,
    workspaceRegistry: registry,
    agentDefaultModel: { currentSelection: () => ({ provider: 'demo', model: 'chat', reasoningEffort: 'high' }) },
    ...(overrides.noQuery === true ? {} : {
      sessionQuery: {
        async observeSession(id, options) {
          calls.push(['observeSession', id, options?.projectionMode])
          return observation
        },
      },
    }),
  }
  const ctx = { get: name => services[name], logger: { warn: () => {} } }
  return { ctx, calls, modes, sourceData, workspace, registry, services }
}

test('lists usable presets and filters malformed rows', async () => {
  const modes = await listModes({
    get: name => ({
      agentPresets: {
        list: async () => [
          null,
          { id: '' },
          { id: ' standard ', name: 'space' },
          { id: 'standard', name: ' 标准 ' },
          { id: 'writer', description: '写作模式' },
          { id: 'broken', name: '坏模式', broken: '缺少依赖' },
        ],
      },
    })[name],
  })
  assert.deepEqual(modes, [
    { id: 'standard', name: '标准', description: '' },
    { id: 'writer', name: 'writer', description: '写作模式' },
    { id: 'broken', name: '坏模式', description: '', broken: '缺少依赖' },
  ])
  await assert.rejects(listModes({ get: () => undefined }), /未提供模式列表/)
  const host = makeHost({ listError: new Error('offline') })
  await assert.rejects(listModes(host.ctx), /offline/)
  assert.deepEqual(host.calls, [['presets.list']])
  assert.equal((await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer' })).code, 'modes-failed')
  await assert.rejects(listModes({ agentPresets: { list: () => new Promise(() => {}) } }, 5), /超时/)
})

test('copies through the official SessionData fork, verifies storage, then archives', async () => {
  const host = makeHost()
  const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
  assert.equal(result.ok, true, result.reason)
  assert.equal(result.mode, 'writer')
  assert.equal(result.modeName, '写作')
  assert.equal(result.archived, true)
  assert.equal(result.attached, true)
  assert.equal(result.pinned, true)
  assert.equal(result.verified, true)
  assert.equal(result.copiedEventCount, 3)
  assert.equal(result.inheritedEventCount, 3)
  assert.equal(result.importedEventCount, 4)
  assert.equal(result.closeCount, 1)
  assert.match(result.sessionId, /^session-/)
  const fork = host.calls.find(call => call[0] === 'fork')
  assert.equal(fork[2].at, 2)
  assert.deepEqual(fork[2].meta, { agentPreset: 'writer', cwd: 'C:/work/demo' })
  assert.deepEqual(host.calls.map(call => call[0]), [
    'presets.list', 'presets.resolve', 'observeSession', 'fork',
    'observation.dispose',
    'createFromData', 'mount',
    'sessionData.open', 'verify.close',
    'workspaces.list', 'attachSession', 'pinSession',
    'observeSession', 'observation.dispose', 'archiveSession', 'observeSession', 'observation.dispose',
  ])
  const create = host.calls.find(call => call[0] === 'createFromData')
  assert.deepEqual(create, [
    'createFromData', result.sessionId, 'writer', 'create',
    { provider: 'demo', model: 'chat', reasoningEffort: 'high' }, 'function',
  ])
  assert.deepEqual(host.calls.find(call => call[0] === 'archiveSession'), [
    'archiveSession', 'session-old', { stopActivity: false },
  ])
  const open = host.calls.find(call => call[0] === 'sessionData.open')
  assert.deepEqual(open, ['sessionData.open', result.sessionId, 'read'])
})

test('stops before creating anything for an unknown or broken mode', async () => {
  for (const [mode, code] of [['missing', 'unknown-mode'], ['broken', 'mode-unavailable']]) {
    const host = makeHost({ modes: [{ id: 'broken', name: '坏模式', broken: '缺少依赖' }] })
    const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode, archiveOld: true })
    assert.equal(result.ok, false)
    assert.equal(result.code, code)
    assert.deepEqual(host.calls.map(call => call[0]), ['presets.list'])
  }
})

test('a fork failure leaves the source untouched and never archives it', async () => {
  const host = makeHost({ forkError: new Error('fork boom') })
  const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'fork-failed')
  assert.match(result.reason, /fork boom/)
  assert.equal(host.calls.some(call => call[0] === 'createFromData'), false)
  assert.equal(host.calls.some(call => call[0] === 'archiveSession'), false)
  assert.ok(host.calls.some(call => call[0] === 'observation.dispose'))
})

test('a create or preset-mount failure closes the data and does not archive', async () => {
  for (const overrides of [{ createError: new Error('create boom') }, { mountError: new Error('mount boom') }]) {
    const host = makeHost(overrides)
    const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'create-failed')
    assert.ok(result.reason.includes(overrides.createError?.message ?? overrides.mountError.message), result.reason)
    assert.ok(host.calls.some(call => call[0] === 'childData.close'))
    assert.equal(host.calls.some(call => call[0] === 'archiveSession'), false)
  }
})

test('retries durable history verification when materialisation is lazy', async () => {
  const host = makeHost({ emptyReads: 2 })
  const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
  assert.equal(result.ok, true, result.reason)
  assert.equal(host.calls.filter(call => call[0] === 'sessionData.open').length, 3)
  assert.equal(result.archived, true)
})

test('a copy with unverified history is reported as partial and keeps the source', async () => {
  const host = makeHost({ emptyReads: 99 })
  const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'verify-failed')
  assert.equal(result.partial, true)
  assert.match(result.reason, /历史落盘复核未通过/)
  assert.match(result.reason, /落盘 0 条，少于 seed 的 4 条/)
  assert.equal(host.calls.filter(call => call[0] === 'sessionData.open').length, 3)
  assert.equal(host.calls.some(call => call[0] === 'attachSession'), false)
  assert.equal(host.calls.some(call => call[0] === 'archiveSession'), false)
})

test('keeps the source visible if the copy cannot be attached or storage returns another session', async () => {
  for (const options of [{ storedId: 'someone-else' }, { attachError: new Error('unavailable') }]) {
    const host = makeHost(options)
    const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
    assert.equal(host.calls.some(call => call[0] === 'archiveSession' || call[0] === 'pinSession'), false)
    if (options.storedId) assert.equal(result.code, 'verify-failed')
    else {
      assert.equal(result.ok, true)
      assert.equal(result.attached, false)
      assert.equal(result.archiveSkipped, true)
    }
  }
})

test('checks only the durable seed marker and never archives on identity, mode or prefix mismatches', async () => {
  const input = { sessionId: 'session-old', mode: 'writer', archiveOld: true }
  const reads = []
  const good = makeHost({ storedCount: 4, onRead: range => reads.push(range) })
  assert.equal((await copySessionToMode(good.ctx, input)).archived, true)
  assert.deepEqual(reads, [[3, 4]])
  for (const [options, code] of [
    [{ sourceId: 'other' }, 'source-unreadable'],
    [{ sourceSeq: 5 }, 'fork-failed'],
    [{ storedMode: 'standard' }, 'verify-failed'],
    [{ storedCount: 3 }, 'verify-failed'],
  ]) {
    const host = makeHost(options)
    assert.equal((await copySessionToMode(host.ctx, input)).code, code)
    assert.equal(host.calls.some(([name]) => name === 'archiveSession' || name === 'attachSession'), false)
  }
})

test('archive failure does not hide the created copy, and --keep-old skips archival', async () => {
  const failed = makeHost({ archiveError: new Error('archive boom') })
  const result = await copySessionToMode(failed.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
  assert.equal(result.ok, true)
  assert.equal(result.archived, false)
  assert.match(result.archiveReason, /archive boom/)
  assert.equal(result.attached, true)
  assert.equal(result.pinned, true)

  const kept = makeHost()
  const keptResult = await copySessionToMode(kept.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: false })
  assert.equal(keptResult.ok, true)
  assert.equal(keptResult.archived, false)
  assert.equal(keptResult.archiveSkipped, true)
  assert.equal(kept.calls.some(call => call[0] === 'archiveSession'), false)
})

test('falls back to a read-only SessionData open and forks the persisted cut', async () => {
  const host = makeHost({ noQuery: true, sourceSeq: 5, persisted: 3 })
  const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
  assert.equal(result.ok, true, result.reason)
  assert.equal(result.copiedEventCount, 3)
  assert.equal(result.archived, true)
  const fork = host.calls.find(call => call[0] === 'fork')
  assert.equal(fork[2].at, 2)
  assert.ok(host.calls.some(call => call[0] === 'sourceData.close'))
})

test('an unchanged history cannot confirm an archive that another operation reversed', async () => {
  for (const state of [[], undefined]) {
    let decision
    const host = makeHost({ duringArchive() {
      decision = pendingArchive('session-old')
      host.registry.archivedSessionIds = state
    } })
    const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
    assert.equal(result.archived, false)
    assert.match(result.archiveReason, /无法确认/)
    if (Array.isArray(state) && state.length === 0) {
      assert.equal(await decision, false)
      assert.equal(result.archiveCommitted, undefined)
    } else {
      // 宿主调用已成功但归档状态读不出来：已提交、未复核，不能当作未提交吞掉收尾。
      const outcome = await decision
      assert.equal(outcome.committed, true)
      assert.equal(outcome.verified, false)
      assert.equal(result.archiveCommitted, true)
    }
    assert.ok(!host.calls.some(([name]) => name === 'unarchiveSession'))
  }
})

test('embedded closeout distinguishes verified, committed-unverified and uncommitted archives', async () => {
  for (const scenario of ['success', 'changed', 'write']) {
    let decision
    const host = makeHost({ duringArchive(data) {
      decision = pendingArchive('session-old')
      if (scenario === 'write') throw new Error('write failed')
      if (scenario !== 'success') data.seq++
    } })
    const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
    const outcome = await decision
    if (scenario === 'success') {
      assert.equal(outcome, true)
      assert.equal(result.archived, true)
      assert.equal(result.archiveCommitted, undefined)
    } else if (scenario === 'changed') {
      // 宿主归档调用成功、但源历史复核不一致：保留「已提交」信号给引擎收尾。
      assert.equal(outcome.committed, true)
      assert.equal(outcome.verified, false)
      assert.match(outcome.reason, /检查归档列表/)
      assert.equal(result.archived, false)
      assert.equal(result.archiveCommitted, true)
    } else {
      assert.equal(outcome, false)
      assert.equal(result.archived, false)
      assert.equal(result.archiveCommitted, undefined)
    }
    assert.equal(pendingArchive('session-old'), undefined)
  }
})

test('an archive call that succeeded but could not re-read the source keeps the committed signal', async () => {
  const host = makeHost({
    duringArchive() {
      host.registry.archivedSessionIds = ['session-old']
      host.services.sessionQuery.observeSession = async () => { throw new Error('offline') }
    },
  })
  let decision
  const originalArchive = host.registry.archiveSession
  host.registry.archiveSession = async (...args) => {
    const result = await originalArchive.apply(host.registry, args)
    decision = pendingArchive('session-old')
    return result
  }
  const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
  assert.equal(result.ok, true)
  assert.equal(result.archived, false)
  assert.equal(result.archiveCommitted, true)
  assert.match(result.archiveReason, /检查归档列表/)
  assert.match(result.archiveReason, /offline/)
  const outcome = await decision
  assert.equal(outcome.committed, true)
  assert.equal(outcome.verified, false)
  assert.match(outcome.reason, /检查归档列表/)
  assert.ok(!host.calls.some(([name]) => name === 'unarchiveSession'))
})

test('direct archive refuses a changed source, prior archive or missing archive service', async () => {
  for (const setup of [host => { host.registry.pinSession = async () => { host.sourceData.seq++ } },
    host => { host.registry.archivedSessionIds = ['session-old'] }, host => { delete host.registry.archiveSession }]) {
    const host = makeHost()
    setup(host)
    const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
    assert.ok(result.ok && !result.archived && result.archiveReason)
    assert.ok(!host.calls.some(([name]) => name === 'archiveSession' || name === 'unarchiveSession'))
  }
})

test('do not overwrite a newer archive or pin on a race or unreadable tail', async () => {
  for (const scenario of ['changed', 'unreadable']) {
    const host = makeHost({
      duringArchive(data) {
        host.registry.archivedSessionIds = []
        host.registry.archivedSessionIds = ['session-old']
        if (scenario === 'unreadable') host.services.sessionQuery.observeSession = async () => { throw new Error('offline') }
        else data.seq++
      },
    })
    host.registry.pinnedSessionIds = ['session-old']
    const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
    assert.ok(result.ok && !result.archived)
    assert.match(result.archiveReason, /检查归档列表/)
    assert.deepEqual(host.registry.archivedSessionIds, ['session-old'])
    assert.ok(!host.calls.some(([name]) => name === 'unarchiveSession'))
    assert.ok(!host.calls.some(([name, id]) => name === 'pinSession' && id === 'session-old'))
  }
})

test('reports unsupported hosts before touching the source', async () => {
  const host = makeHost({ noCreateFromData: true })
  const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'unsupported-host')
  assert.match(result.reason, /agents\.createFromData/)
  assert.equal(host.calls.some(call => call[0] === 'fork'), false)
})

test('falls back to resolving the source workspace by cwd when membership is absent', async () => {
  const host = makeHost({ workspaceIncludesSource: false })
  const result = await copySessionToMode(host.ctx, { sessionId: 'session-old', mode: 'writer', archiveOld: true })
  assert.equal(result.ok, true, result.reason)
  assert.equal(result.attached, true)
  assert.deepEqual(host.calls.find(call => call[0] === 'resolveByPath'), ['resolveByPath', 'C:/work/demo'])
})

test('/mode-copy lists modes, copies with the selected target, and returns success kind', async () => {
  const host = makeHost()
  const definitions = []
  host.services.commands = {
    register(definition) {
      definitions.push(definition)
      return () => {}
    },
  }
  registerModeCopyCommand(host.ctx, { archiveOld: true }, () => {})
  assert.equal(definitions.length, 1)
  assert.equal(definitions[0].name, 'mode-copy')
  const handler = definitions[0].handler

  const usage = await handler({ agent: { id: 'session-old' }, rawInput: '', signal: new AbortController().signal })
  assert.equal(usage.kind, 'error')
  assert.match(usage.text, /writer\(写作\)/)

  const success = await handler({ agent: { id: 'session-old' }, rawInput: ' writer --keep-old', signal: new AbortController().signal })
  assert.equal(success.kind, 'success')
  assert.match(success.text, /已复制到「写作」/)
  assert.match(success.text, /带过 3 条历史事件/)
  assert.match(success.text, /原会话保留/)
  assert.equal(host.calls.some(call => call[0] === 'archiveSession'), false)

  const second = await handler({ agent: { id: 'session-old' }, rawInput: ' writer', signal: new AbortController().signal })
  assert.equal(second.kind, 'success')
  assert.match(second.text, /原会话已归档/)
})

function routeHost(overrides = {}) {
  const host = makeHost(overrides)
  const routes = new Map()
  const connection = {
    requestRejection(req) {
      return overrides.authorized === false && req.headers?.authorization !== 'ok'
        ? { status: 403 }
        : (req.headers?.authorization === 'ok' ? undefined : { status: 403 })
    },
  }
  const server = {
    register(route) {
      routes.set(route.path, route)
      return () => {}
    },
  }
  const scope = {
    webServer: server,
    get(name) {
      if (name === 'webServer') return server
      if (name === 'connection') return connection
      return host.services[name]
    },
    effect(factory) { return factory() },
    inject(_services, callback) { return callback(scope) },
  }
  const ctx = {
    get: name => scope.get(name),
    inject(_services, callback) { return callback(scope) },
  }
  registerModeRoutes(ctx, { config: overrides.config ?? { archiveOld: true, openNew: true }, warn: () => {} })
  return { host, routes }
}

async function request(routes, path, method, body, { authorized = true, contentType = 'application/json', rawBody } = {}) {
  let status
  let text
  let headers
  const payload = rawBody ?? (body === undefined ? undefined : JSON.stringify(body))
  const req = {
    method,
    url: path,
    headers: {
      ...(contentType === undefined ? {} : { 'content-type': contentType }),
      ...(authorized ? { authorization: 'ok' } : {}),
    },
    async *[Symbol.asyncIterator]() {
      if (payload !== undefined) yield Buffer.from(payload)
    },
  }
  const res = {
    writeHead(value, responseHeaders) { status = value; headers = responseHeaders },
    end(value) { text = value },
  }
  await routes.get(path).handler(req, res)
  return { status, headers, body: JSON.parse(text) }
}

test('HTTP roster distinguishes a missing read from a successful empty list', async () => {
  const failed = await request(routeHost({ listError: new Error('offline') }).routes, '/lazy-tools/api/modes', 'GET')
  assert.equal(failed.status, 500)
  assert.equal(failed.body.error.code, 'modes-failed')
  const empty = await request(routeHost({ modes: [] }).routes, '/lazy-tools/api/modes', 'GET')
  assert.deepEqual(empty.body, { ok: true, value: { items: [] } })
})

test('menu keeps the original by default and cannot authorize archive via client flags', async () => {
  for (const config of [{}, { openNew: false }]) {
    const { host, routes } = routeHost({ config })
    const post = input => request(routes, '/lazy-tools/api/mode-copy', 'POST', input)
    const sessionId = 'session-old'
    const { body: { value } } = await post({ sessionId, mode: 'writer', archiveOld: true })
    assert.ok(value.archiveSkipped && !value.archiveAfterOpen)
    assert.equal((await post({ sessionId, openedId: value.sessionId })).status, 409)
    assert.ok(!host.calls.some(([name]) => name === 'archiveSession'))
  }
})

test('menu ignores prepared read repairs and never reverses concurrent writes', async () => {
  for (const prepared of [true, false]) {
    const { host, routes } = routeHost(prepared ? { prepared, sourceSeq: 5, persisted: 3 } : { duringArchive(data) { data.seq++ } })
    if (prepared) delete host.sourceData.persistedEventCount
    const post = input => request(routes, '/lazy-tools/api/mode-copy', 'POST', input)
    const sessionId = 'session-old'
    const { body: { value } } = await post({ sessionId, mode: 'writer' })
    assert.equal(value.copiedEventCount, 3)
    assert.equal((await post({ sessionId, openedId: value.sessionId })).body.value.archived, prepared)
    assert.ok(!host.calls.some(([name]) => name === 'unarchiveSession'))
  }
})

test('a direct copy waits for menu verification only on the same source', async () => {
  const { host, routes } = routeHost()
  const post = input => request(routes, '/lazy-tools/api/mode-copy', 'POST', input)
  const sessionId = 'session-old'
  const { body: { value } } = await post({ sessionId, mode: 'writer' })
  const checking = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const order = []
  host.registry.pinnedSessionIds = [sessionId]
  const observe = host.services.sessionQuery.observeSession
  let failPostCheck = false
  host.services.sessionQuery.observeSession = async (...args) => {
    if (failPostCheck) {
      failPostCheck = false
      checking.resolve()
      await resume.promise
      order.push('verified')
      throw new Error('post-check interrupted')
    }
    return observe(...args)
  }
  host.registry.archiveSession = async () => {
    host.registry.archivedSessionIds = [sessionId]
    failPostCheck = order.length === 0
    order.push('archive')
  }
  const first = post({ sessionId, openedId: value.sessionId })
  await checking.promise
  const second = copySessionToMode(host.ctx, { sessionId, mode: 'ptc', archiveOld: true })
  try {
    const other = makeHost({ sourceId: 'session-other' })
    const result = await copySessionToMode(other.ctx, { sessionId: 'session-other', mode: 'writer', archiveOld: true })
    assert.equal(result.archived, true)
    assert.deepEqual(order, ['archive'])
  } finally {
    resume.resolve()
  }
  assert.equal((await first).body.value.archived, false)
  assert.match((await second).archiveReason, /此前已归档/)
  assert.deepEqual(order, ['archive', 'verified'])
})

test('menu only archives after one authenticated acknowledgement of the correct copy', async () => {
  for (const changed of [false, true]) {
    const { host, routes } = routeHost()
    const post = (input, options) => request(routes, '/lazy-tools/api/mode-copy', 'POST', input, options)
    const sessionId = 'session-old'
    const { body: { value } } = await post({ sessionId, mode: 'writer' })
    assert.equal(value.archiveAfterOpen, true)
    const ack = { sessionId, openedId: value.sessionId }
    assert.equal((await post({ ...ack, sessionId: 'other' })).status, 409)
    assert.equal((await post({ ...ack, openedId: 'wrong' })).status, 409)
    assert.equal((await post(ack, { authorized: false })).status, 403)
    assert.ok(!host.calls.some(([name]) => name === 'archiveSession'))
    if (changed) host.sourceData.seq++
    assert.equal((await post(ack)).body.value.archived, !changed)
    assert.equal((await post(ack)).status, 409)
    assert.equal(host.calls.filter(([name]) => name === 'archiveSession').length, changed ? 0 : 1)
  }
})

test('mode routes use authenticated webServer handlers and the upstream-compatible envelope', async () => {
  const { routes } = routeHost({ config: { archiveOld: true, openNew: false } })
  assert.deepEqual([...routes.keys()].sort(), ['/lazy-tools/api/mode-copy', '/lazy-tools/api/modes'])

  const modes = await request(routes, '/lazy-tools/api/modes', 'GET')
  assert.equal(modes.status, 200)
  assert.equal(modes.headers['cache-control'], 'no-store')
  assert.deepEqual(modes.body.value.items.map(row => row.id), ['standard', 'writer', 'ptc'])

  const denied = await request(routes, '/lazy-tools/api/mode-copy', 'POST', { sessionId: 'session-old', mode: 'writer' }, { authorized: false })
  assert.equal(denied.status, 403)
  assert.equal(denied.body.ok, false)

  const invalid = await request(routes, '/lazy-tools/api/mode-copy', 'POST', undefined, { rawBody: '{' })
  assert.equal(invalid.status, 400)
  const plain = await request(routes, '/lazy-tools/api/mode-copy', 'POST', { sessionId: 'session-old', mode: 'writer' }, { contentType: 'text/plain' })
  assert.equal(plain.status, 415)
  const wrongMethod = await request(routes, '/lazy-tools/api/mode-copy', 'GET')
  assert.equal(wrongMethod.status, 405)
  const missing = await request(routes, '/lazy-tools/api/mode-copy', 'POST', { sessionId: 'session-old', mode: '' })
  assert.equal(missing.status, 400)
  const badMode = await request(routes, '/lazy-tools/api/mode-copy', 'POST', { sessionId: 'session-old', mode: 'missing' })
  assert.equal(badMode.status, 200)
  assert.equal(badMode.body.ok, false)
  assert.equal(badMode.body.error.code, 'unknown-mode')

  const copied = await request(routes, '/lazy-tools/api/mode-copy', 'POST', { sessionId: 'session-old', mode: 'writer' })
  assert.equal(copied.status, 200)
  assert.equal(copied.body.ok, true, JSON.stringify(copied.body))
  assert.equal(copied.body.value.mode, 'writer')
  assert.equal(copied.body.value.archived, true)
  assert.equal(copied.body.value.openNew, false)
  assert.match(copied.body.value.sessionId, /^session-/)
})
