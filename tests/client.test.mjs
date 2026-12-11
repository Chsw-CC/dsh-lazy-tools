import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'bun:test'

// The client entry is a browser bundle wrapped for DSH's module table. Run the
// wrapper with a fake loader and a minimal React surface: these tests cover the
// registration wiring, not component rendering.
const code = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
let spec
const window = { __ModuleLoader__: { load: s => { spec = s } } }
new Function('window', code)(window)
assert.equal(typeof spec.factory, 'function')

const React = {
  createElement: () => null,
  useEffect: () => {},
  useState: value => [typeof value === 'function' ? value() : value, () => {}],
}

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

test('sidebar cards show descriptions and target the selected tool, plugin or group', async () => {
  function renderPanel(state) {
    const treeReact = {
      createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
      useEffect: () => {},
      useRef: value => ({ current: value }),
      useState: value => [state.length ? state.shift() : value, () => {}],
    }
    const registrations = []
    const ctx = {
      effect: fn => fn(),
      locale: { register: () => () => {}, bind: () => key => key },
      slots: { inject: (_slot, fn) => fn(), register: (options, component) => { registrations.push({ options, component }); return () => {} } },
    }
    spec.factory(() => treeReact).apply(ctx)
    return registrations.find(row => row.options.name === 'main').component({ t: key => key })
  }
  function flatten(node) {
    if (!node || typeof node !== 'object') return [node]
    return [node, ...node.children.flatMap(flatten)]
  }
  const button = (tree, label) => tree.find(node => node?.type === 'button' && node.children.includes(label))
  const owner = { kind: 'plugin', title: 'Demo plugin', module: 'demo-plugin', evidence: 'manual' }
  const tools = [
    { name: 'weather', mode: 'lazy', description: 'Detailed forecast for the next seven days.', canTranslate: true, owner },
    { name: 'weather_now', mode: 'eager', description: 'Current conditions from the native UI.', owner, protected: true },
  ]
  const plugin = { module: 'demo-plugin', title: 'Demo plugin', version: '1.0.0', intro: 'A useful plugin', description: 'Detailed package description.', origin: { kind: 'local' }, toolCount: 2, adjustableCount: 1, protectedCount: 1, canTranslate: true, mode: 'partial', suggestedTools: ['weather_extra'], tools }
  const group = { key: 'weather', count: 2, mode: 'partial', eager: ['weather_now'], lazy: ['weather'], tokens: 12, tools }
  const sourceTree = flatten(renderPanel([[group], [plugin], 'sources', '', '', '', { 'plugin:demo-plugin': true, 'description:plugin:demo-plugin': true }, '']))
  assert.ok(sourceTree.includes('source · originLocal'))
  assert.ok(sourceTree.includes('A useful plugin'))
  assert.ok(sourceTree.includes('Detailed package description.'))
  const groupTree = flatten(renderPanel([[group], [plugin], 'groups', '', '', '', {}, '']))
  assert.ok(groupTree.includes('Demo plugin · manualSource'))
  const weatherCard = groupTree.find(node => node?.props?.['data-tool'] === 'weather')
  const weatherTree = flatten(weatherCard)
  assert.ok(weatherTree.includes(tools[0].description))
  assert.ok(weatherTree.indexOf(tools[0].description) < weatherTree.indexOf(button(weatherTree, 'lazy')))
  assert.equal(button(flatten(groupTree.find(node => node?.props?.['data-tool'] === 'weather_now')), 'lazy').props.disabled, true)
  const filtered = flatten(renderPanel([[group], [plugin], 'groups', 'next seven days', '', '', {}, '']))
  assert.ok(filtered.some(node => node?.props?.['data-tool'] === 'weather'))
  assert.ok(!filtered.some(node => node?.props?.['data-tool'] === 'weather_now'))

  let sent
  const originalFetch = globalThis.fetch
  globalThis.fetch = (_url, options) => { sent = JSON.parse(options.body); return Promise.resolve({ json: async () => ({ ok: true, groups: [], plugins: [] }) }) }
  try {
    await button(groupTree, 'eager').props.onClick()
    assert.deepEqual(sent, { group: 'weather', mode: 'eager' })
    await button(weatherTree, 'lazy').props.onClick()
    assert.deepEqual(sent, { tool: 'weather', mode: 'lazy' })
    await button(sourceTree, 'allEager').props.onClick()
    assert.deepEqual(sent, { plugin: 'demo-plugin', mode: 'eager' })
    await button(sourceTree, 'allLazy').props.onClick()
    assert.deepEqual(sent, { plugin: 'demo-plugin', mode: 'lazy' })
    await button(weatherTree, 'translateChinese').props.onClick()
    assert.deepEqual(sent, { tool: 'weather' })
    await button(sourceTree, 'confirmSuggestions').props.onClick()
    assert.deepEqual(sent, { acceptPlugin: 'demo-plugin' })
  } finally { globalThis.fetch = originalFetch }
})

test('the browser module id is the package name the host looks up', () => {
  // DSH resolves the browser module by package name and reports
  //   loaded without registering "<name>" via __ModuleLoader__.load
  // when the bundle registered under anything else. A mismatch is not a throw;
  // the client half simply never mounts.
  assert.equal(spec.id, pkg.name)
})

test('the panel occupies the workspace rail and its main page', () => {
  const module = spec.factory(() => React)
  assert.equal(typeof module.apply, 'function')
  assert.deepEqual(module.inject, ['slots', 'locale'], 'no configForms: the panel reads its own route')

  const injected = []
  const registrations = []
  const dictionaries = []
  const ctx = {
    effect: factory => factory(),
    locale: {
      register: (ns, values) => { dictionaries.push({ ns, values }); return () => {} },
      bind: () => key => key,
    },
    slots: {
      inject: (slot, register) => { injected.push(slot); register(); return () => {} },
      register: (options, component) => { registrations.push({ options, component }); return () => {} },
    },
  }
  module.apply(ctx)
  assert.equal(dictionaries.length, 1)
  assert.deepEqual(injected.sort(), ['main', 'sidebar.panellist'])
  const byName = new Map(registrations.map(row => [row.options.name, row.options]))
  assert.equal(byName.get('sidebar.panellist').id, 'lazy-tools')
  assert.equal(Number(byName.get('sidebar.panellist').order), 45)
  assert.equal(byName.get('main').key, 'lazy-tools')
  for (const row of registrations) assert.equal(typeof row.component, 'function')
})
