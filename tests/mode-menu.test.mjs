import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'bun:test'

const source = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')

function boot({ remote, fetchImpl, openSession, sessions, timer = setTimeout }) {
  let spec
  const window = { __ModuleLoader__: { load: value => { spec = value } } }
  new Function('window', 'fetch', 'setTimeout', source)(window, fetchImpl, timer)
  const module = spec.factory(name => name === 'react'
    ? { createElement: () => null, useEffect: () => {}, useRef: value => ({ current: value }) }
    : {})

  const registrations = []
  const notices = []
  const opened = []
  const localeListeners = new Set()
  let locale = 'zh'
  const localeService = {
    getSnapshot: () => ({ locale }),
    subscribe(listener) { localeListeners.add(listener); return () => localeListeners.delete(listener) },
  }
  const menus = {
    register(contribution) { registrations.push(contribution); return () => {} },
    notify(text, success) { notices.push({ text, success }) },
  }
  const services = {
    contextMenus: menus,
    sessions,
    remote,
    locale: localeService,
    uiWorkspace: { openSession: openSession ?? (id => opened.push(id)) },
  }
  const scope = {
    ...services,
    get: name => services[name],
    effect: factory => factory(),
  }
  const ctx = {
    effect: factory => factory(),
    locale: {
      register: () => () => {},
      bind: () => key => key,
      getSnapshot: localeService.getSnapshot,
      subscribe: localeService.subscribe,
    },
    slots: {
      inject: (_slot, callback) => { callback(); return () => {} },
      register: () => () => {},
    },
    inject(deps, callback) {
      if (deps.includes('contextMenus')) callback(scope)
    },
    get: name => services[name],
  }
  module.apply(ctx)

  const flush = async (rounds = 6) => {
    for (let index = 0; index < rounds; index += 1) {
      await Promise.resolve()
      await new Promise(resolve => setTimeout(resolve, 0))
    }
  }
  const contribution = target => {
    const row = registrations.find(item => item.target === target)
    assert.ok(row, 'missing menu contribution for ' + target)
    return row
  }
  const resolve = (target = { sessionId: 'session-1' }) => contribution('session').resolve(target, new AbortController().signal)
  return {
    module,
    registrations,
    notices,
    opened,
    contribution,
    resolve,
    flush,
    setLocale(value) { locale = value; for (const listener of localeListeners) listener() },
  }
}

function jsonResponse(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

test('mode menu registers for session rows and headers and lists remote presets', async () => {
  const calls = []
  const remote = {
    agentPresets: {
      async list() {
        calls.push(['remote.list'])
        return {
          ok: true,
          value: {
            presets: [
              { id: 'standard', name: 'Standard' },
              { id: 'writer', name: '写作' },
              { id: 'broken', name: '坏模式', broken: '缺少依赖' },
            ],
          },
        }
      },
    },
  }
  const fetchImpl = async (url, options) => {
    calls.push(['fetch', url, options])
    if (String(url).endsWith('/mode-copy')) {
      return jsonResponse({
        ok: true,
        value: {
          ok: true, sessionId: 'session-new', mode: 'writer', modeName: '写作',
          inheritedEventCount: 3, importedEventCount: 4,
          archived: true, attached: true, pinned: true, openNew: true,
        },
      })
    }
    throw new Error('unexpected fetch ' + url)
  }
  const ui = boot({ remote, fetchImpl })
  assert.equal(ui.registrations.length, 2)
  assert.deepEqual(ui.registrations.map(row => row.target).sort(), ['session', 'sessionHeader'])
  assert.equal(ui.registrations[0].id, 'lazy-tools.modeCopy')
  assert.equal(ui.registrations[0].order, 356)
  const observed = ui.contribution('session').observe({ sessionId: 'session-1' })
  assert.ok(Array.isArray(observed) && observed.length >= 1)
  let updates = 0
  const unsubscribe = observed[0].subscribe(() => { updates += 1 })
  const initial = ui.resolve()
  assert.equal(initial[0].id, 'loading')
  assert.equal(initial[0].label, '正在读取模式…')
  await ui.flush()
  assert.ok(updates >= 1)
  unsubscribe()

  const ready = ui.resolve()
  assert.equal(ready.length, 1)
  assert.equal(ready[0].id, 'copy-to-mode')
  assert.equal(ready[0].label, '复制到模式…')
  assert.deepEqual(ready[0].children.map(row => row.label), ['Standard', '写作', '坏模式 · 不可用'])
  assert.equal(ready[0].children[2].disabled, true)
  assert.equal(ready[0].children[2].run, undefined)
  assert.equal(typeof ready[0].children[1].run, 'function')
  assert.equal(ui.contribution('sessionHeader').resolve({ sessionId: 'session-1' }, new AbortController().signal)[0].children.length, 3)

  await ready[0].children[1].run()
  const post = calls.find(call => call[0] === 'fetch' && call[1].endsWith('/mode-copy'))
  assert.ok(post)
  assert.equal(post[2].method, 'POST')
  assert.deepEqual(JSON.parse(post[2].body), { sessionId: 'session-1', mode: 'writer' })
  assert.deepEqual(ui.opened, ['session-new'])
  assert.equal(ui.notices.at(-1).success, true)
  assert.match(ui.notices.at(-1).text, /已复制到「写作」/)
  assert.match(ui.notices.at(-1).text, /带过 3 条历史/) // the fourth event is the new seed marker
  assert.match(ui.notices.at(-1).text, /原会话已归档/)
  assert.equal(calls.filter(call => call[0] === 'fetch' && String(call[1]).endsWith('/modes')).length, 0)
})

test('mode menu falls back to the authenticated host HTTP route', async () => {
  const calls = []
  const fetchImpl = async (url, options) => {
    calls.push([url, options])
    if (String(url).endsWith('/modes')) {
      return jsonResponse({ ok: true, value: { items: [{ id: 'ptc', name: 'PTC' }] } })
    }
    return jsonResponse({ ok: false, error: { message: 'not here' } })
  }
  const ui = boot({ remote: undefined, fetchImpl })
  assert.equal(ui.resolve()[0].id, 'loading')
  await ui.flush()
  const ready = ui.resolve()
  assert.equal(ready[0].children[0].label, 'PTC')
  assert.equal(calls.length, 1)
  assert.ok(calls[0][0].endsWith('/lazy-tools/api/modes'))
  assert.equal(calls[0][1].credentials, 'same-origin')
  assert.equal(calls[0][1].cache, 'no-store')
})

test('failing both mode channels leaves loading state and exposes a working retry', async () => {
  let remoteWorks = false
  let fetchWorks = false
  const remote = {
    agentPresets: {
      async list() {
        return remoteWorks
          ? { ok: true, value: { presets: [{ id: 'standard', name: 'Standard' }] } }
          : { ok: false, error: { message: 'remote down' } }
      },
    },
  }
  const fetchImpl = async () => fetchWorks
    ? jsonResponse({ ok: true, value: { items: [{ id: 'standard', name: 'Standard' }] } })
    : new Response('nope', { status: 503 })
  const ui = boot({ remote, fetchImpl })
  assert.equal(ui.resolve()[0].id, 'loading')
  await ui.flush()
  const failed = ui.resolve()
  assert.equal(failed[0].id, 'failed')
  assert.match(failed[0].label, /读取模式失败/)
  assert.match(failed[0].label, /HTTP 503/)
  assert.equal(failed[0].children[0].id, 'retry')
  assert.equal(failed[0].children[0].label, '重试')

  remoteWorks = true
  failed[0].children[0].run()
  await ui.flush()
  const recovered = ui.resolve()
  assert.equal(recovered[0].id, 'copy-to-mode')
  assert.equal(recovered[0].children[0].label, 'Standard')
})

test('copy failures are reported, and openNew:false suppresses navigation', async () => {
  let mode = 'fail'
  const remote = {
    agentPresets: {
      async list() {
        return { ok: true, value: { presets: [{ id: 'writer', name: '写作' }] } }
      },
    },
  }
  const fetchImpl = async (url, options) => {
    assert.ok(String(url).endsWith('/mode-copy'))
    if (mode === 'fail') return jsonResponse({ ok: false, error: { message: 'copy boom' } })
    return jsonResponse({
      ok: true,
      value: {
        ok: true, sessionId: 'session-kept', mode: 'writer', modeName: '写作',
        inheritedEventCount: 2, importedEventCount: 3, archived: false, archiveSkipped: true,
        attached: mode !== 'detached', openNew: mode === 'detached',
      },
    })
  }
  const ui = boot({ remote, fetchImpl })
  ui.resolve()
  await ui.flush()

  let actions = ui.resolve()
  await actions[0].children[0].run()
  assert.equal(ui.notices.at(-1).success, false)
  assert.match(ui.notices.at(-1).text, /复制失败：copy boom/)
  assert.deepEqual(ui.opened, [])

  mode = 'kept'
  actions = ui.resolve()
  await actions[0].children[0].run()
  assert.equal(ui.notices.at(-1).success, true)
  assert.match(ui.notices.at(-1).text, /原会话保留/)
  assert.deepEqual(ui.opened, [])

  mode = 'detached'
  await ui.resolve()[0].children[0].run()
  assert.equal(ui.notices.at(-1).success, false)
  assert.match(ui.notices.at(-1).text, /session-kept.*未挂回工作区/)
  assert.deepEqual(ui.opened, [])
})

test('menu confirms archival only after openSession succeeds', async () => {
  const remote = { agentPresets: { list: async () => ({ ok: true, value: { presets: [{ id: 'writer' }] } }) } }
  for (const outcome of [false, 'throws', 'failed-history', 'navigated-away', 'missing', true]) {
    const events = []
    let leases = 0
    const sessions = {
      retain(sessionId) {
        leases++
        const session = { openState: outcome === 'failed-history' ? 'error' : 'open' }
        return { ready: Promise.resolve({ sessionId, session }), release() { leases-- } }
      },
      retainInfo: () => ({ getSnapshot: () => ({ retainedBy: { mainView: outcome === 'navigated-away' ? 0 : 1 } }) }),
    }
    const ui = boot({ remote, sessions: outcome === 'missing' ? undefined : sessions, openSession: async id => {
      events.push(id)
      if (outcome === 'throws') throw new Error('cannot open')
      if (outcome === false) return false
    }, fetchImpl: async (_, options) => {
      const body = JSON.parse(options.body)
      events.push(body)
      return jsonResponse({ ok: true, value: body.openedId ? { archived: true } : {
        sessionId: 'copy', attached: true, openNew: true, archiveAfterOpen: true, archiveSkipped: true,
      } })
    } })
    ui.resolve()
    await ui.flush()
    await ui.resolve()[0].children[0].run()
    const expected = [{ sessionId: 'session-1', mode: 'writer' }, 'copy']
    if (outcome === true) expected.push({ sessionId: 'session-1', openedId: 'copy' })
    assert.deepEqual(events, expected)
    assert.equal(leases, 0)
    assert.match(ui.notices.at(-1).text, outcome === true ? /已归档/ : /copy.*原会话保留/)
  }
})

test('a stalled copy or body releases both menus without retrying or archiving', async () => {
  const remote = { agentPresets: { list: async () => ({ ok: true, value: { presets: [{ id: 'writer' }] } }) } }
  for (const atBody of [false, true]) {
    let calls = 0, signal
    const stalled = new Promise(() => {})
    const ui = boot({ remote, timer: (fn, ms) => setTimeout(fn, ms === 30_000 ? 10 : ms),
      fetchImpl: async (_, options) => {
        calls++
        signal = options.signal
        return atBody ? { ok: true, json: () => stalled } : stalled
      } })
    ui.resolve()
    await ui.flush()
    await ui.resolve()[0].children[0].run()
    assert.equal(calls, 1)
    assert.equal(signal.aborted, true)
    assert.match(ui.notices.at(-1).text, /结果未知/)
    for (const target of ['session', 'sessionHeader']) {
      assert.equal(typeof ui.contribution(target).resolve({ sessionId: 'other' })[0].children[0].run, 'function')
    }
  }
})

test('mode menu labels follow locale updates and leave the existing panel contract intact', async () => {
  const remote = {
    agentPresets: {
      async list() {
        return { ok: true, value: { presets: [{ id: 'writer', name: 'Writer' }] } }
      },
    },
  }
  const ui = boot({ remote, fetchImpl: async () => jsonResponse({}) })
  assert.deepEqual(ui.module.inject, ['slots', 'locale'])
  ui.resolve()
  await ui.flush()
  ui.setLocale('en-US')
  const ready = ui.resolve()
  assert.equal(ready[0].label, 'Copy into mode…')
  assert.equal(ready[0].children[0].label, 'Writer')
})
