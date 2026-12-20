import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { parseHTML } from 'linkedom'
import { describeFields, PRESET_KEYS } from '../compact/src/rooms/config-schema.mjs'

const client = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
const api = '/lazy-tools/api'
const fields = describeFields().filter(f => PRESET_KEYS.includes(f.key) && !['foreignPresets', 'autoBackfill'].includes(f.key))
const defaults = Object.fromEntries(fields.map(field => [field.key, field.default]))
const response = (data, status = 200) => ({ status, json: async () => data })
const session = { id: 'old&chat', updatedAt: 1234567890, nodes: 9, edges: 8, foldCount: 2, failures: 4, resolvedFailures: 1 }
const route = { summarizationProvider: 'test/provider', summarizationModel: 'test/model' }
function sample() {
  return {
    ok: true, editable: true, canBackfill: true, revision: 'r1', customDir: true, activePresets: ['<img>'],
    fields, defaults, config: { ...defaults },
    models: { providers: [{ provider: route.summarizationProvider, name: 'Provider',
      models: [{ id: route.summarizationModel, name: 'Model', contextWindow: 8000 }] }] },
    sessions: [session, { ...session, id: 'other', incomplete: true }], selected: '', skipped: 2,
    latest: { session: session.id, updatedAt: session.updatedAt, lastUsage: { provider: 'test', model: 'summary' } },
    today: { folds: 2, sessions: 1, shadowed: 300, costKnown: 1, costUsd: 0.035, truncated: 1, inputTruncated: 0 },
    foldMarks: [{ session: session.id, at: '2026-01-02T10:00:00Z', trigger: 'archive-offline', seqStart: 4, seqEnd: 12,
      summaryChars: 99, usage: { inputTokens: 140, outputTokens: 33, totalTokens: 173 }, truncated: true, finishReason: '<img>' }],
  }
}

async function setup(data = sample(), locale = 'zh') {
  const { document, Event } = parseHTML(`<div id="lazy-tools-root" data-lazy-tools-api="${api}"></div>`)
  Object.defineProperty(document, 'visibilityState', { value: 'visible' })
  const calls = [], replies = []
  const root = { ok: true, kifu: { panel: true, editable: true, presets: [{ id: 'one', available: true }] } }
  const fetch = async (url, options) => {
    if (options.method === 'GET') return response(root)
    const body = JSON.parse(options.body)
    calls.push({ url, method: options.method, headers: { ...options.headers }, body })
    if (replies.length) return replies.shift()
    if (body.action === 'state') return response({ ...data, selected: body.sessionId })
    if (body.action === 'save') {
      data.config = { ...data.config, ...body.patch }
      data.revision += 'x'
      return response({ ok: true })
    }
    return response({ ok: false, error: 'unexpected action' })
  }
  const get = name => document.querySelector(`[data-control="${name}"]`)
  const field = key => get('kifu-fields').querySelector(`[data-param="${key}"]`)
  const change = (el, value) => {
    assert.equal(!!el.disabled, false)
    if (el.type === 'checkbox') el.checked = value
    else if (el.tagName === 'SELECT') el.options[value].selected = true
    else el.value = value
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const open = async () => { get('tab-kifu').click(); await settle() }
  const poll = async () => { document.dispatchEvent(new Event('visibilitychange')); await settle() }
  const runtime = { fetch, AbortController, setInterval: () => {} }
  if (locale === 'zh') runInNewContext(client, { ...runtime, document })
  else {
    let dictionaries, panel
    const react = { createElement() {}, useRef: () => ({ current: document.getElementById('lazy-tools-root') }), useEffect: effect => effect() }
    const ctx = {
      effect: effect => effect(),
      locale: { register: (_, dict) => { dictionaries = dict }, bind: () => key => dictionaries[locale][key] || key },
      slots: { inject: (_, register) => register(), register: ({ name }, component) => { if (name === 'main') panel = component } },
    }
    const window = { __ModuleLoader__: { load: spec => spec.factory(() => react).apply(ctx) } }
    runInNewContext(client, { ...runtime, window })
    panel()
  }
  await settle()
  return { get, field, change, calls, data, replies, root, open, poll }
}

test('history loads only on entry, keeps DOM across polling and filters statistics by session', async () => {
  const { get, calls, open, poll, change, data } = await setup()
  await poll()
  assert.equal(calls.length, 0)
  await open()
  assert.deepEqual(calls, [{ url: api + '/kifu/panel', method: 'POST', headers: { 'content-type': 'application/json' },
    body: { action: 'state', sessionId: '' } }])
  const stats = get('kifu-stats'), marks = get('kifu-marks')
  assert.match(stats.textContent, /<img>.*自定义目录.*跳过 2.*不完整/)
  assert.match(stats.textContent, /\$0\.035.*1 \/ 2.*节点 18.*test \/ summary/)
  assert.match(marks.textContent, /4–12.*归档补折.*old&chat.*99.*140 \/ 33 \/ 173.*截断/)
  assert.equal(get('kifu').querySelector('img'), null)
  const article = marks.firstChild
  await poll()
  assert.equal(calls.length, 1)
  assert.equal(marks.firstChild, article)
  data.today.costKnown = 0
  data.foldMarks = []
  change(get('kifu-session'), 1)
  await settle()
  assert.deepEqual(calls.at(-1).body, { action: 'state', sessionId: session.id })
  assert.match(stats.textContent, /USD\)\s*—/)
  assert.match(stats.textContent, /节点 9/)
  assert.doesNotMatch(stats.textContent, /不完整/)
  assert.match(marks.textContent, /暂无折叠/)
})

test('schema-driven edits survive session changes, send a minimal typed patch and reload after save', async () => {
  const { get, field, change, calls, open, poll, data } = await setup()
  await open()
  const save = get('kifu-param-save')
  assert.equal(save.disabled, true)
  assert.equal(get('kifu-fields').querySelectorAll('[data-param]').length, fields.length - 2)
  assert.equal(field('thresholdRatio').getAttribute('max'), '0.95')
  change(field('thresholdRatio'), '0.1')
  assert.equal(save.disabled, true)
  assert.match(get('kifu-param-note').textContent, /阈值/)
  const ratio = field('thresholdRatio')
  change(ratio, '0.5')
  change(field('autoArchiveBackfill'), true)
  change(field('summaryMode'), 1)
  change(get('kifu-fields').querySelector('[data-route]'), 1)
  await poll()
  change(get('kifu-session'), 1)
  await settle()
  assert.equal(field('thresholdRatio'), ratio)
  assert.equal(save.disabled, false)
  save.click()
  save.click()
  assert.equal(ratio.disabled, true)
  await settle()
  assert.deepEqual(calls.slice(2).map(call => call.body), [
    { action: 'save', revision: 'r1', patch: { thresholdRatio: 0.5, autoArchiveBackfill: true, summaryMode: 'rules', ...route } },
    { action: 'state', sessionId: session.id },
  ])
  assert.match(get('kifu-param-note').textContent, /已保存.*重开/)
  assert.equal(save.disabled, true)
  get('kifu-defaults').click()
  assert.equal(field('autoArchiveBackfill').checked, false)
  assert.equal(save.disabled, false)
  assert.equal(calls.length, 4)
  get('kifu-param-discard').click()
  assert.equal(field('autoArchiveBackfill').checked, true)
  assert.equal(save.disabled, true)
  assert.equal(data.config.thresholdRatio, 0.5)
})

test('failed save preserves drafts and a new revision never silently rebases them', async () => {
  const { get, field, change, open, replies, data, calls } = await setup()
  await open()
  change(field('maxTokens'), '4096')
  replies.push(response({ ok: false, error: '<b>conflict</b>' }, 409))
  get('kifu-param-save').click()
  await settle()
  assert.equal(get('kifu-param-note').textContent, '<b>conflict</b>')
  assert.equal(get('kifu-param-note').querySelector('b'), null)
  assert.equal(get('kifu-param-save').disabled, false)
  get('tab-plugins').click()
  data.revision = 'r2'
  data.config.maxTokens = 256
  await open()
  assert.equal(field('maxTokens').value, '4096')
  assert.equal(get('kifu-param-save').disabled, true)
  assert.match(get('kifu-param-note').textContent, /配置已变更/)
  get('kifu-param-discard').click()
  assert.equal(field('maxTokens').value, '256')
  assert.equal(calls.length, 3)
})

test('backfill is confirmed once per route for one segment across the directory and distinguishes empty runs', async () => {
  const { get, change, calls, replies, open } = await setup()
  await open()
  change(get('kifu-session'), 1)
  await settle()
  const confirm = get('kifu-confirm'), run = get('kifu-run')
  assert.match(get('kifu-backfill').textContent, /整个棋谱目录.*不限所选会话.*至多一个会话.*一段.*费用/)
  run.click()
  assert.equal(calls.length, 2)
  change(confirm, true)
  change(get('kifu-once').querySelector('[data-route]'), 1)
  assert.equal(confirm.checked, false)
  assert.equal(run.disabled, true)
  const pending = Promise.withResolvers()
  replies.push(pending.promise)
  change(confirm, true)
  run.click()
  run.click()
  assert.equal(get('kifu-progress').hidden, false)
  assert.equal(run.disabled, true)
  assert.equal(calls.length, 3)
  assert.deepEqual(calls.at(-1).body, { action: 'backfill-subagent', revision: 'r1', confirm: true, ...route })
  pending.resolve(response({ ok: true, report: { ok: true, dispatched: true, due: 1, segments: 1, persisted: true } }))
  await settle()
  assert.match(get('kifu-report').textContent, /已写回一段/)
  assert.equal(get('kifu-progress').hidden, true)
  assert.equal(confirm.checked, false)
  assert.deepEqual(calls.at(-1).body, { action: 'state', sessionId: session.id })
  replies.push(response({ ok: true, report: { ok: true, dispatched: false, due: 0, segments: 0, persisted: false } }))
  change(confirm, true)
  run.click()
  assert.deepEqual(calls.at(-1).body, { action: 'backfill-subagent', revision: 'r1', confirm: true,
    summarizationModel: '', summarizationProvider: '' })
  await settle()
  assert.match(get('kifu-report').textContent, /没有待补折/)
})

test('preset changes respect unsaved parameters and a failed preset save unlocks the whole panel', async () => {
  const { get, change, field, replies, open } = await setup()
  await open()
  change(get('kifu-presets').querySelector('input'), true)
  change(field('maxTokens'), '4096')
  assert.equal(get('kifu-save').disabled, true)
  assert.match(get('kifu-note').textContent, /参数草稿/)
  get('kifu-param-discard').click()
  assert.equal(get('kifu-save').disabled, false)
  replies.push(response({ ok: false, error: 'failed' }, 500))
  get('kifu-save').click()
  assert.equal(field('maxTokens').disabled, true)
  await settle()
  assert.equal(get('message').textContent, 'failed')
  assert.equal(get('kifu-session').disabled, false)
  assert.equal(get('kifu-save').disabled, false)
  assert.equal(field('maxTokens').disabled, false)
  assert.equal(get('kifu-confirm').disabled, false)
})

test('empty catalog supports paired IDs, and permission loss removes private data', async () => {
  const { get, open, data, replies, change, calls } = await setup()
  data.models.providers = []
  await open()
  change(get('kifu-fields').querySelector('[data-provider]'), route.summarizationProvider)
  assert.equal(get('kifu-param-save').disabled, true)
  change(get('kifu-fields').querySelector('[data-model]'), route.summarizationModel)
  replies.push(response({}, 401))
  get('kifu-param-save').click()
  await settle()
  assert.deepEqual(calls.at(-1).body.patch, route)
  assert.equal(get('tab-kifu').hidden, true)
  assert.match(get('message').textContent, /权限已失效/)
  for (const id of ['session', 'stats', 'marks', 'fields', 'once']) assert.equal(get('kifu-' + id).textContent, '')
})

test('panel capability loss invalidates pending reads and read-only hosts allow browsing', async () => {
  const { get, open, field, root, poll, replies, data } = await setup()
  const pending = Promise.withResolvers()
  replies.push(pending.promise)
  await open()
  root.kifu.panel = false
  await poll()
  pending.resolve(response(data))
  await settle()
  assert.equal(get('kifu-overview').hidden, true)
  assert.equal(get('kifu-stats').textContent, '')
  root.kifu.panel = true
  data.editable = data.canBackfill = false
  await poll()
  assert.equal(field('thresholdRatio').disabled, true)
  assert.equal(get('kifu-defaults').disabled, true)
  assert.equal(get('kifu-backfill-options').hidden, true)
  assert.equal(get('kifu-session').disabled, false)
})

test('English host localizes fields, empty history and paid backfill status without displaying raw reports', async () => {
  const { get, data, open, change, replies } = await setup(sample(), 'en')
  data.sessions = data.foldMarks = data.activePresets = []
  data.latest = null
  await open()
  assert.match(get('kifu-stats').textContent, /No active presets.*No records found/)
  assert.match(get('kifu-fields').textContent, /Auto-backfill archived sessions.*charges/)
  assert.doesNotMatch(get('kifu').textContent, /[\u4e00-\u9fff]|kifu_[a-z]/)
  replies.push(response({ ok: true, report: { ok: true, due: 1, dispatched: true, persisted: true, segments: 0, report: 'ignored' } }))
  change(get('kifu-confirm'), true)
  get('kifu-run').click()
  await settle()
  assert.equal(get('kifu-report').textContent, 'No new fold was written.')
  replies.push(response({}, 403))
  change(get('kifu-confirm'), true)
  get('kifu-run').click()
  await settle()
  assert.match(get('message').textContent, /access expired/)
  assert.equal(get('kifu-report').textContent, '')
  assert.equal(get('kifu').hidden, true)
})
