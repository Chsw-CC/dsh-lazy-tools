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

test('source cards show each plugin origin and group buttons send the group choice', () => {
  function renderPanel(state) {
    const treeReact = {
      createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
      useEffect: () => {},
      useState: () => [state.shift(), () => {}],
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
  const plugin = { module: 'demo-plugin', title: 'Demo plugin', version: '1.0.0', intro: 'A useful plugin', origin: { kind: 'local' }, toolCount: 1, mode: 'lazy', suggestedTools: ['weather_extra'] }
  const group = { key: 'weather', count: 1, mode: 'lazy', eager: [], lazy: ['weather'], tokens: 12, tools: [{ name: 'weather', mode: 'lazy', owner: { kind: 'plugin', title: 'Demo plugin', module: 'demo-plugin', evidence: 'source' } }] }
  const sourceTree = flatten(renderPanel([[group], [plugin], 'sources', '', '', '']))
  assert.ok(sourceTree.includes('Demo plugin'))
  assert.ok(sourceTree.includes('demo-plugin'))
  assert.ok(sourceTree.includes('source · originLocal'))
  assert.ok(sourceTree.includes('A useful plugin'))
  const groupTree = flatten(renderPanel([[group], [plugin], 'groups', '', '', '', { weather: true }, '']))
  assert.ok(groupTree.includes('Demo plugin · inferredSource'))
  const pluginButton = sourceTree.find(node => node && node.type === 'button' && node.children.includes('eager'))
  const confirmButton = sourceTree.find(node => node && node.type === 'button' && node.children.includes('confirmSuggestions'))
  const button = groupTree.find(node => node && node.type === 'button' && node.children.includes('eager'))
  let sent
  const originalFetch = globalThis.fetch
  globalThis.fetch = (_url, options) => { sent = JSON.parse(options.body); return Promise.resolve({ json: async () => ({ ok: true, groups: [], plugins: [] }) }) }
  try {
    button.props.onClick()
    assert.deepEqual(sent, { group: 'weather', mode: 'eager' })
    pluginButton.props.onClick()
    assert.deepEqual(sent, { plugin: 'demo-plugin', mode: 'eager' })
    confirmButton.props.onClick()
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
