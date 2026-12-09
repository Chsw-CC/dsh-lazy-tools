import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'bun:test'

// The client entry is a browser bundle wrapped for DSH's module table. Run the
// wrapper with a fake module loader and a minimal React surface: this test
// covers registration wiring, not component rendering.
const code = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
let factory
const window = { __ModuleLoader__: { load: spec => { factory = spec.factory } } }
new Function('window', code)(window)
assert.equal(typeof factory, 'function')

const React = {
  createElement: () => null,
  useEffect: () => {},
  useRef: () => ({ current: undefined }),
  useState: value => [typeof value === 'function' ? value() : value, () => {}],
}

test('client entry registers a Settings section and its dictionaries', () => {
  const loaded = factory(name => {
    assert.equal(name, 'react')
    return React
  })
  assert.equal(typeof loaded.apply, 'function')
  assert.deepEqual(loaded.inject, ['slots', 'locale', 'configForms', 'remote.pluginInventory'])

  const registrations = []
  const injected = []
  const dictionaries = []
  const ctx = {
    effect: factory => factory(),
    locale: {
      register: (ns, values) => { dictionaries.push({ ns, values }); return () => {} },
      bind: () => key => key,
      resolveText: text => String(text),
    },
    slots: {
      inject: (slot, register) => { injected.push(slot); register(); return () => {} },
      register: (options, component) => { registrations.push({ options, component }); return () => {} },
    },
    configForms: { get: id => ({ id, getSnapshot: () => ({ status: 'ready', writable: true }), subscribe: () => () => {} }) },
    remote: { pluginInventory: { list: async () => ({ ok: true, value: { entries: [] } }) } },
  }
  loaded.apply(ctx)
  assert.equal(dictionaries.length, 1)
  assert.equal(injected.length, 1, 'the page waits for the slot the plugins page declares')
  assert.equal(injected[0], 'plugins.bundle.config')
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].options.name, 'plugins.bundle.config')
  assert.equal(registrations[0].options.key, '@chsw/dsh-lazy-tools')
  assert.equal(typeof registrations[0].component, 'function')
})

test('the form is read from the first namespace the Host serves', () => {
  const asked = []
  const forms = {
    '@chsw/dsh-lazy-tools': { getSnapshot: () => ({ status: 'unavailable' }), subscribe: () => () => {} },
    'dsh-lazy-tools': { getSnapshot: () => ({ status: 'ready', writable: true }), subscribe: () => () => {} },
  }
  const ctx = {
    effect: factory => factory(),
    locale: { register: () => () => {}, bind: () => key => key, resolveText: text => String(text) },
    slots: { inject: (_slot, register) => { register(); return () => {} }, register: () => () => {} },
    configForms: {
      get: id => { asked.push(id); return forms[id] },
    },
    remote: { pluginInventory: { list: async () => ({ ok: true, value: { entries: [] } }) } },
  }
  const module = factory(() => React)
  module.apply(ctx)
  assert.deepEqual(asked, ['@chsw/dsh-lazy-tools', 'dsh-lazy-tools'], 'both candidates are probed')
})
