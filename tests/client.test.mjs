import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'bun:test'
import { parseHTML } from 'linkedom'
import { renderPanel } from '../lib/panel-page.js'

const code = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
let spec
const loaderWindow = { __ModuleLoader__: { load: value => { spec = value } } }
new Function('window', code)(loaderWindow)
assert.equal(typeof spec.factory, 'function')

test('the manifest admits both tested DSH hosts and keeps the next minor out', () => {
  const range = pkg.engines.dsh
  assert.equal(pkg.peerDependencies['@deepseek-ai/dsh-tools'], range)
  for (const version of ['0.2.2-rc.3', '0.2.2-rc.5', '0.2.2', '0.3.0-rc.1', '0.3.0', pkg.devDependencies['@deepseek-ai/dsh-tools']]) {
    assert.ok(Bun.semver.satisfies(version, range), version)
  }
  for (const version of ['0.2.2-rc.2', '0.3.0-beta.1', '0.4.0-rc.1', '0.4.0']) {
    assert.equal(Bun.semver.satisfies(version, range), false, version)
  }
})

async function boot(hostTools = [], compression) {
  const html = renderPanel('/lazy-tools/api')
  const { document, window } = parseHTML(html)
  const owner = { kind: 'plugin', title: 'Demo', module: 'demo-plugin', evidence: 'source' }
  const weather = { name: 'weather', mode: 'lazy', description: 'Forecast & <conditions>', canTranslate: true, owner }
  const renderUi = { name: 'render_ui', mode: 'eager', description: 'Render the UI.', protected: true, owner }
  const plugin = {
    module: 'demo-plugin', title: 'Demo', description: 'Package description.', intro: 'A detailed README introduction.',
    origin: { kind: 'npm' }, toolCount: 2, adjustableCount: 1, protectedCount: 1, mode: 'lazy', canTranslate: true,
    suggestedTools: ['weather'], tools: [weather, renderUi],
  }
  const other = { module: 'other-plugin', title: 'Other', description: 'Another plugin.', firstParty: true, toolCount: 0, sessionToolCount: 2, mode: 'unknown', tools: [] }
  const fixture = {
    ok: true, compression,
    plugins: [plugin, other],
    groups: [{ key: 'weather', count: 2, mode: 'partial', tokens: 6, tools: [weather, renderUi] }],
  }
  if (hostTools.length) fixture.plugins.push({
    module: 'host-tools', title: 'Host', firstParty: true, mode: 'eager', tools: hostTools,
    toolCount: hostTools.length, adjustableCount: 0, protectedCount: hostTools.length,
  })
  const calls = []
  const fetch = async (url, options = {}) => {
    const payload = options.body ? JSON.parse(options.body) : undefined
    if (payload || url.includes('refresh=')) calls.push({ url, payload })
    if (payload?.plugin && payload.mode) plugin.mode = payload.mode
    if (payload && Object.hasOwn(payload, 'compression')) {
      fixture.compression = payload.compression ? { ...compression, ...payload.compression } : compression
    }
    return { json: async () => url.endsWith('/translate') ? { ok: true, text: '天气预报' } : fixture }
  }
  new Function('window', 'document', 'fetch', document.querySelector('script').textContent)(window, document, fetch)
  const flush = async () => {
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
    await Promise.resolve()
  }
  await flush()
  return { document, window, calls, plugin, flush, click(selector) {
    const element = document.querySelector(selector)
    assert.ok(element, selector)
    element.dispatchEvent(new window.Event('click', { bubbles: true }))
  } }
}

test('the shared browser panel renders descriptions and sends exact operations', async () => {
  const panel = await boot()
  const { document, calls, plugin, flush, click } = panel
  const description = '[data-plugin="demo-plugin"] .lazy-description'
  const secondary = document.querySelector('[data-plugin="other-plugin"]')
  assert.match(secondary.textContent, /2 个会话注册工具/)
  assert.match(secondary.textContent, /DSH 官方组件/)
  assert.equal(secondary.querySelector('[data-mode="lazy"]').disabled, true)
  click('[data-action="refresh"]')
  await flush()
  assert.deepEqual(calls.at(-1), { url: '/lazy-tools/api?refresh=1', payload: undefined })
  assert.equal(document.querySelector(description).textContent, 'Package description.')
  assert.equal(document.querySelector('[data-plugin="demo-plugin"]').textContent.includes('A detailed README introduction.'), false)

  click('[data-action="expand"][data-id="description:plugin:demo-plugin"]')
  assert.ok(document.querySelector('[data-plugin="demo-plugin"]').textContent.includes('A detailed README introduction.'))
  assert.equal(document.querySelector('[data-plugin="other-plugin"]'), secondary)

  click('[data-kind="plugin"][data-mode="eager"]')
  await flush()
  assert.deepEqual(calls.at(-1), { url: '/lazy-tools/api', payload: { plugin: 'demo-plugin', mode: 'eager' } })
  assert.equal(document.querySelector('[data-plugin="other-plugin"]'), secondary)

  click('[data-action="translate"][data-kind="plugin"]')
  await flush()
  assert.equal(document.querySelector(description).textContent, '天气预报')
  assert.deepEqual(calls.at(-1), { url: '/lazy-tools/api/translate', payload: { plugin: 'demo-plugin' } })
  click('[data-action="translate"][data-kind="plugin"]')
  assert.equal(document.querySelector(description).textContent, 'Package description.')

  click('[data-action="expand"][data-id="plugin:demo-plugin"]')
  assert.equal(document.querySelector('[data-tool="render_ui"] [data-mode="lazy"]').disabled, true)
  assert.match(document.querySelector('[data-tool="weather"] .lazy-description').innerHTML, /Forecast &amp; &lt;conditions&gt;/)
  click('[data-action="confirm"][data-id="demo-plugin"]')
  await flush()
  assert.deepEqual(calls.at(-1), { url: '/lazy-tools/api', payload: { acceptPlugin: 'demo-plugin' } })

  click('[data-action="groups"]')
  click('[data-kind="tool"][data-mode="lazy"]')
  await flush()
  assert.deepEqual(calls.at(-1), { url: '/lazy-tools/api', payload: { tool: 'weather', mode: 'lazy' } })
  assert.ok(document.querySelector('[data-tool="weather"]'))
  assert.equal(plugin.mode, 'eager')
})

test('the panel identifies host-gated actions and keeps them outside bulk deferral', async () => {
  const card = { name: 'propose_action', description: 'Offer a card', mode: 'eager', protected: true, nativeOnly: true }
  const { document, click, flush } = await boot([card])
  const row = document.querySelector('[data-plugin="host-tools"]')
  assert.match(row.textContent, /DSH 按条件开放/)
  assert.equal(row.querySelector('[data-mode="lazy"]').disabled, true)
  click('[data-action="expand"][data-id="plugin:host-tools"]')
  await flush()
  const tool = row.querySelector('[data-tool="propose_action"]') ?? document.querySelector('[data-tool="propose_action"]')
  assert.match(tool.textContent, /原生.*skill/)
  assert.equal(tool.querySelector('[data-mode="lazy"]').disabled, true)
})

test('the panel distinguishes a missing global skill tool from normal activation', async () => {
  const card = { name: 'propose_action', mode: 'eager', protected: true, nativeOnly: true, globalSkill: false }
  const { document } = await boot([card])
  const row = document.querySelector('[data-plugin="host-tools"]')
  assert.match(row.textContent, /未发现全局 skill/)
  assert.doesNotMatch(row.textContent, /已放行/)
  assert.equal(row.querySelector('[data-mode="eager"]').disabled, true)
})

test('the browser module id is the package name the host looks up', () => {
  assert.equal(spec.id, pkg.name)
})

test('output preferences have an independent reset, visible savings and safe rendering', async () => {
  const settings = { enabled: true, minChars: 1200, include: [], exclude: [], builtins: ['bash', 'ops_bash'],
    rows: [{ tool: '<img src=x>', count: 5, input: 900, output: 200, recovered: 100, recalls: 1 }] }
  const { document, window, click, calls, flush } = await boot([], settings)
  const node = key => document.querySelector('[data-control="' + key + '"]')
  click('[data-action="output"]')
  assert.equal(node('cards').hidden, true)
  assert.equal(node('out-enabled').checked, true)
  assert.equal(node('output-stats').querySelector('img'), null)
  assert.match(node('output-stats').textContent, /600/)
  node('out-min').value = '10'
  node('out-min').dispatchEvent(new window.Event('input', { bubbles: true }))
  click('[data-action="save-output"]')
  assert.match(node('message').textContent, /65536/)
  assert.equal(calls.length, 0)
  node('out-min').value = '4096'
  click('[data-action="refresh"]')
  await flush()
  assert.equal(node('out-min').value, '4096')
  node('out-enabled').checked = false
  node('out-include').value = 'bash，ops_bash, run_tests'
  node('out-exclude').value = 'ops_*'
  click('[data-action="save-output"]')
  await flush()
  assert.deepEqual(calls.at(-1).payload, { compression: { enabled: false, minChars: 4096,
    include: ['bash', 'ops_bash', 'run_tests'], exclude: ['ops_*'] } })
  assert.match(node('message').textContent, /下次工具调用/)
  click('[data-action="reset-output"]')
  await flush()
  assert.deepEqual(calls.at(-1).payload, { compression: null })
  assert.equal(node('out-enabled').checked, true)
  assert.equal(node('out-min').value, '1200')
  click('[data-action="plugins"]')
  assert.equal(node('output').hidden, true)
  assert.equal(node('cards').hidden, false)
})

test('the panel occupies the workspace rail and its main page', () => {
  const React = { createElement: () => null, useEffect: () => {}, useRef: value => ({ current: value }) }
  const module = spec.factory(() => React)
  assert.equal(typeof module.apply, 'function')
  assert.deepEqual(module.inject, ['slots', 'locale'])
  const injected = []
  const registrations = []
  const dictionaries = []
  module.apply({
    effect: factory => factory(),
    locale: {
      register: (ns, values) => { dictionaries.push({ ns, values }); return () => {} },
      bind: () => key => key,
    },
    slots: {
      inject: (slot, register) => { injected.push(slot); register(); return () => {} },
      register: (options, component) => { registrations.push({ options, component }); return () => {} },
    },
  })
  assert.equal(dictionaries.length, 1)
  assert.deepEqual(injected.sort(), ['main', 'sidebar.panellist'])
  const byName = new Map(registrations.map(row => [row.options.name, row.options]))
  assert.equal(byName.get('sidebar.panellist').id, 'lazy-tools')
  assert.equal(Number(byName.get('sidebar.panellist').order), 45)
  assert.equal(byName.get('main').key, 'lazy-tools')
})
