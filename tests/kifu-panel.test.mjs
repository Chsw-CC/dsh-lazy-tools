import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { parseHTML } from 'linkedom'

const client = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
const api = '/lazy-tools/api'
const row = (id, fields = {}) => ({ id, name: id, enabled: false, active: false, available: true, ...fields })
const settings = (...presets) => ({ editable: true, presets })
const reply = (data, status = 200) => ({ status, json: async () => data })

async function panel(kifu, onSave) {
  const { document, Event } = parseHTML(`<div id="lazy-tools-root" data-lazy-tools-api="${api}"></div>`)
  const calls = []
  const data = { ok: true, kifu, usage: [], presets: [] }
  const fetch = async (url, options) => {
    if (options.method === 'GET') return reply(data)
    calls.push({ url, method: options.method, headers: { ...options.headers }, body: JSON.parse(options.body) })
    return onSave()
  }
  Object.defineProperty(document, 'visibilityState', { value: 'visible' })
  runInNewContext(client, { document, fetch, AbortController, setInterval: () => {} })
  await settle()
  const get = key => document.querySelector(`[data-control="${key}"]`)
  const inputs = () => [...get('kifu-presets').querySelectorAll('input')]
  const change = (index, checked) => {
    const input = inputs()[index]
    assert.equal(input.disabled, false)
    input.checked = checked
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const refresh = async next => {
    data.kifu = next
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
  }
  if (!get('tab-kifu').hidden) get('tab-kifu').click()
  return { calls, get, inputs, change, refresh }
}

test('Kifu stays hidden on older hosts and explains read-only or missing presets', async () => {
  const { get, inputs, refresh, calls } = await panel()
  assert.equal(get('tab-kifu').hidden, true)
  await refresh({ editable: false, presets: [row('disabled')], error: '<img> unavailable' })
  get('tab-kifu').click()
  assert.equal(get('kifu').hidden, false)
  assert.equal(get('kifu-note').textContent, '<img> unavailable')
  assert.equal(get('kifu-note').querySelector('img'), null)
  assert.equal(inputs()[0].disabled, true)
  assert.equal(get('kifu-save').disabled, true)
  await refresh(settings())
  assert.match(get('kifu').textContent, /暂无可选/)
  await refresh(undefined)
  assert.equal(get('tab-kifu').hidden, true)
  assert.equal(get('kifu').hidden, true)
  assert.equal(get('cards').hidden, false)
  assert.equal(calls.length, 0)
})

test('explicit opt-in sends only the Kifu selection, locks while saving and uses the returned state', async () => {
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  const preset = row('a&b', { name: '<b>Agent</b>' })
  const { get, inputs, change, calls } = await panel(settings(preset, row('other', { available: false })), () => pending)
  assert.match(get('hint').textContent, /默认关闭/)
  assert.match(get('kifu').textContent, /摘要.*模型.*费用/)
  assert.match(get('kifu').textContent, /归档.*自动补折默认关闭/)
  assert.match(get('kifu').textContent, /运行中的 Agent.*重开/)
  assert.match(get('kifu').textContent, /其他压缩后端占用/)
  assert.equal(get('kifu-presets').querySelector('b'), null)
  for (const key of ['sessions', 'query', 'unavailable', 'cards', 'reset']) assert.equal(get(key).hidden, true)
  assert.equal(inputs()[0].checked, false)
  assert.equal(inputs()[1].disabled, true)
  assert.equal(get('kifu-save').disabled, true)
  change(0, true)
  change(0, false)
  assert.equal(get('kifu-save').disabled, true)
  change(0, true)
  get('kifu-save').click()
  get('kifu-save').click()
  assert.equal(get('kifu-save').disabled, true)
  assert.equal(inputs()[0].disabled, true)
  assert.match(get('message').textContent, /正在保存/)
  assert.deepEqual(calls, [{ url: api + '/kifu', method: 'POST', headers: { 'content-type': 'application/json' },
    body: { presets: ['a&b'], previous: [] } }])
  finish(reply({ ok: true, kifu: settings({ ...preset, enabled: true, active: true }) }))
  await settle()
  assert.match(get('message').textContent, /已保存/)
  assert.match(get('kifu-presets').textContent, /已生效/)
  assert.equal(inputs().length, 1)
  assert.equal(inputs()[0].checked, true)
  assert.equal(get('kifu-save').disabled, true)
})

test('unavailable enabled presets can be removed, failures retain a retryable draft, all off is valid', async () => {
  const old = row('old', { enabled: true, available: false })
  const current = row('new', { enabled: true, active: true })
  const responses = [reply({ error: '<b>conflict</b>' }, 409), reply({ ok: true, kifu: settings(row('new')) })]
  const { get, inputs, change, calls, refresh } = await panel(settings(old, current), () => responses.shift())
  change(0, false)
  change(1, false)
  await refresh(settings(current, old))
  get('kifu-save').click()
  await settle()
  assert.equal(get('message').textContent, '<b>conflict</b>')
  assert.equal(get('message').querySelector('b'), null)
  assert.equal(inputs().every(input => !input.checked), true)
  assert.equal(get('kifu-save').disabled, false)
  get('kifu-save').click()
  await settle()
  assert.deepEqual(calls.map(call => call.body), Array(2).fill({ presets: [], previous: ['old', 'new'] }))
  assert.equal(get('kifu-save').disabled, true)
  assert.match(get('message').textContent, /已保存/)
})

test('background changes cannot overwrite a draft or silently rebase a save', async () => {
  const { get, inputs, change, refresh, calls } = await panel(settings(row('a'), row('b')))
  change(0, true)
  get('tab-plugins').click()
  await refresh(settings(row('a'), row('b', { enabled: true })))
  get('tab-kifu').click()
  assert.equal(inputs()[0].checked, true)
  assert.match(get('kifu-note').textContent, /预设已变更/)
  assert.equal(get('kifu-save').disabled, true)
  get('kifu-discard').click()
  assert.deepEqual(inputs().map(input => input.checked), [false, true])
  assert.equal(get('kifu-note').hidden, true)
  change(0, true)
  await refresh(settings(row('b', { enabled: true })))
  assert.equal(get('kifu-save').disabled, true)
  assert.match(get('kifu-note').textContent, /预设已变更/)
  assert.equal(calls.length, 0)
})

test('malformed success is rejected and lost access clears preset details and draft', async () => {
  const responses = [reply({ ok: true }), reply({ error: 'unauthorized' }, 401)]
  const initial = settings(row('private'))
  const { get, inputs, change, refresh } = await panel(initial, () => responses.shift())
  change(0, true)
  get('kifu-save').click()
  await settle()
  assert.match(get('message').textContent, /保存失败/)
  assert.equal(inputs()[0].checked, true)
  get('kifu-save').click()
  await settle()
  assert.match(get('message').textContent, /权限已失效/)
  assert.equal(get('tab-kifu').hidden, true)
  assert.equal(get('kifu-presets').textContent, '')
  await refresh(initial)
  get('tab-kifu').click()
  assert.equal(inputs()[0].checked, false)
  assert.equal(get('kifu-save').disabled, true)
})
