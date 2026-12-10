import assert from 'node:assert/strict'
import { test } from 'bun:test'
import {
  applyGroupChoices, buildGroups, expandPatterns, groupKey, originOfSpec, packageFacts, pluginCatalog, pluginForGroup,
  readSelection, repositoryUrl, rootsOf, tokensForGroup, writeSelection,
} from '../lib/panel.js'
import { renderPanel } from '../lib/panel-page.js'

function fakeIndex(names) {
  return new Map(names.map(name => [name, { description: name + ' does a thing' }]))
}

test('a tool name is grouped by its first segment, and a bare name is its own group', () => {
  assert.equal(groupKey('ui_render'), 'ui')
  assert.equal(groupKey('mcp__rea__close_binary'), 'mcp')
  assert.equal(groupKey('research'), 'research')
})

test('groups report a mode from what the eager patterns cover', () => {
  const index = fakeIndex(['read', 'bash', 'toolbox', 'ui_render', 'ui_compose', 'univer_api'])
  const groups = buildGroups(index, ['read', 'ui_*'], 'toolbox')
  const byKey = new Map(groups.map(row => [row.key, row]))
  assert.equal(byKey.get('ui').mode, 'eager')
  assert.equal(byKey.get('univer').mode, 'lazy')
  assert.equal(byKey.get('read').mode, 'eager')
  assert.equal(byKey.has('toolbox'), false, 'the toolbox is never offered')
})

test('a large group turns on as one pattern and a small one names its tools', () => {
  const big = { key: 'ego', count: 37, eager: [], lazy: ['ego_a', 'ego_b'] }
  assert.deepEqual(tokensForGroup(big, true), ['ego_*'])
  const small = { key: 'univer', count: 2, eager: [], lazy: ['univer_a', 'univer_b'] }
  assert.deepEqual(tokensForGroup(small, true), ['univer_a', 'univer_b'])
  assert.deepEqual(tokensForGroup(small, false), [], 'turning a group off stores nothing')
})

test('patterns expand against the live registry only', () => {
  const index = fakeIndex(['ui_render', 'ui_compose', 'univer_api'])
  assert.deepEqual([...expandPatterns(['ui_*'], index)].sort(), ['ui_compose', 'ui_render'])
  assert.deepEqual([...expandPatterns(['absent'], index)], ['absent'])
})

test('the selection round-trips without modifying the user profile', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const previous = process.env.DSH_HOME
  const home = mkdtempSync(join(tmpdir(), 'dsh-lazy-selection-'))
  process.env.DSH_HOME = home
  try {
    assert.equal(readSelection().eager, undefined)
    writeSelection(['ui_*', 'univer_api'], { weather: 'lazy' }, { weather_now: 'eager' }, { weather_now: 'demo-plugin' })
    assert.deepEqual(readSelection().eager, ['ui_*', 'univer_api'])
    assert.equal(readSelection().groups.weather, 'lazy')
    assert.equal(readSelection().tools.weather_now, 'eager')
    assert.equal(readSelection().assignments.weather_now, 'demo-plugin')
    writeSelection([])
    assert.deepEqual(readSelection().eager, [])
    assert.deepEqual(Object.keys(readSelection().groups), [])
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(home, { recursive: true, force: true })
  }
})

test('plugin roots drop packaging words and keep distinctive ones', () => {
  assert.deepEqual(rootsOf('dsh-free-search'), ['free', 'search'])
  assert.deepEqual(rootsOf('@deepseek-ai/dsh-experimental-session-titles-bundle'), ['experimental', 'session', 'titles'])
  assert.deepEqual(rootsOf('dsh-ego-browser'), ['ego', 'browser'])
  assert.deepEqual(rootsOf('@chsw/dsh-lazy-tools'), ['lazy'])
})

test('a group is attributed to the plugin whose name begins with it', () => {
  const catalog = [
    { id: 'our-free-model', module: 'dsh-our-free-model', title: 'Our Free Model', description: '', roots: ['our', 'free', 'model'] },
    { id: 'free-search', module: 'dsh-free-search', title: 'Free Search', description: '', roots: ['free', 'search'] },
    { id: 'ego', module: 'dsh-ego-browser', title: 'Ego Browser', description: '', roots: ['ego', 'browser'] },
  ]
  // Both plugins carry the root `free`; the one whose name starts with the
  // group wins, so the panel does not credit the wrong package.
  assert.equal(pluginForGroup('free', catalog).id, 'free-search')
  assert.equal(pluginForGroup('ego', catalog).id, 'ego')
  assert.equal(pluginForGroup('send', catalog), undefined)
})

test('a hosting package never takes a group from the plugin that owns it', () => {
  const catalog = [
    { id: 'api-remote-access', module: '@deepseek-ai/dsh-api-remote-access', title: 'Access', description: '', roots: ['remote', 'access'] },
    { id: 'harness-remote', module: 'ds-harness-remote', title: 'Remote', description: '', roots: ['harness', 'remote'] },
  ]
  // `@deepseek-ai/dsh-api-remote-access` starts with `remote`, so without the
  // scope rule it would win on the name-prefix bonus.
  assert.equal(pluginForGroup('remote', catalog).id, 'harness-remote')
  assert.equal(pluginForGroup('remote', catalog.slice(0, 1)), undefined, 'core alone yields nothing')
})

test('a group row carries the owning plugin when a catalog is supplied', () => {
  const index = new Map([
    ['ego_click', { description: 'Click a page element.' }],
    ['ego_navigate', { description: 'Open a URL.' }],
    ['read', { description: 'Read a file.' }],
  ])
  const catalog = [{ id: 'ego', module: 'dsh-ego-browser', title: 'Ego Browser', description: 'Browser automation.', roots: ['ego', 'browser'] }]
  const groups = buildGroups(index, ['read'], 'toolbox', catalog)
  const ego = groups.find(row => row.key === 'ego')
  assert.equal(ego.plugin.title, 'Ego Browser')
  assert.equal(ego.plugin.description, 'Browser automation.')
  const read = groups.find(row => row.key === 'read')
  assert.equal(read.plugin, undefined, 'an unattributed group stays plain')
})

test('package facts fall back to the module name when nothing is readable', () => {
  const facts = packageFacts('dsh-definitely-not-installed-anywhere')
  assert.equal(facts.title, 'dsh-definitely-not-installed-anywhere')
  assert.equal(facts.description, '')
})
test('a dependency spec names where the plugin came from', () => {
  assert.equal(originOfSpec('0.18.0').kind, 'npm')
  assert.equal(originOfSpec('^1.2.3').label, 'npm')
  const gh = originOfSpec('github:yushui6666/dsh-learning-mode#55df39c')
  assert.equal(gh.kind, 'github')
  assert.equal(gh.detail, 'yushui6666/dsh-learning-mode')
  assert.equal(gh.href, 'https://github.com/yushui6666/dsh-learning-mode')
  assert.equal(originOfSpec('github:aureth-labs/dsh-aurabot-qq#v1.5.0-beta.1').detail, 'aureth-labs/dsh-aurabot-qq')
  const local = originOfSpec('file:C:/work/plugin')
  assert.equal(local.kind, 'local')
  assert.equal(originOfSpec('link:../sibling').kind, 'local')
  assert.equal(originOfSpec(undefined).kind, 'unknown')
  assert.equal(originOfSpec('').kind, 'unknown')
  assert.equal(originOfSpec('unsupported:source').kind, 'unknown')
})

test('a repository field becomes an https link', () => {
  assert.equal(repositoryUrl('git+https://github.com/a/b.git'), 'https://github.com/a/b')
  assert.equal(repositoryUrl('git@github.com:a/b.git'), 'https://github.com/a/b')
  assert.equal(repositoryUrl({ url: 'https://github.com/a/b' }), 'https://github.com/a/b')
  assert.equal(repositoryUrl(undefined), '')
  assert.equal(repositoryUrl('javascript:alert(1)'), '')
})

test('the catalog attaches each plugin origin to its rows', () => {
  const entries = [{ options: { name: 'dsh-free-search', id: 'free-search' } }]
  const rows = pluginCatalog(entries, { 'dsh-free-search': 'github:someone/dsh-free-search#v1' })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].origin.kind, 'github')
  assert.equal(rows[0].origin.detail, 'someone/dsh-free-search')
})

test('group choices handle bare names and preserve protected tools', () => {
  const index = fakeIndex(['toolbox', 'read', 'weather', 'weather_now', 'ui_render', 'free_search'])
  const allowed = ['toolbox', 'read', 'weather', 'ui_render']
  const choices = { weather: 'lazy', ui: 'lazy', free: 'eager' }
  const result = applyGroupChoices(index, allowed, choices, new Set(['toolbox', 'read', 'ui_render']))
  assert.deepEqual(result, ['toolbox', 'read', 'ui_render', 'free_search'])
  assert.ok(applyGroupChoices(index, result, { weather: 'eager' }, new Set()).includes('weather'))
  assert.ok(applyGroupChoices(index, result, { weather: 'eager' }, new Set()).includes('weather_now'))
  const specific = applyGroupChoices(index, result, { weather: 'lazy' }, new Set(), { weather_now: 'eager' })
  assert.ok(!specific.includes('weather'))
  assert.ok(specific.includes('weather_now'))
})

test('standalone panel sends plugin and source correction actions', async () => {
  const fixture = { ok: true, plugins: [{ module: 'demo-plugin', title: 'Demo', origin: { kind: 'npm' }, toolCount: 1, mode: 'lazy', suggestedTools: ['weather_extra'] }], groups: [{ key: 'weather', count: 1, mode: 'lazy', eager: [], lazy: ['weather'], tokens: 10, tools: [{ name: 'weather', owner: { kind: 'plugin', module: 'demo-plugin', title: 'Demo', evidence: 'source' } }] }] }
  const ids = ['q', 'tab-groups', 'tab-sources', 'hint', 'all', 'reset', 'msg', 'list']
  const elements = Object.fromEntries(ids.map(id => [id, { value: '', innerHTML: '', textContent: '', listeners: {}, addEventListener(event, handler) { this.listeners[event] = handler } }]))
  const document = { getElementById: id => elements[id] }
  const sent = []
  const fetch = (_url, options) => { if (options && options.body) sent.push(JSON.parse(options.body)); return Promise.resolve({ json: async () => fixture }) }
  const script = renderPanel('/lazy-tools/api').split('<script>')[1].split('</script>')[0]
  new Function('document', 'fetch', script)(document, fetch)
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.ok(elements.list.innerHTML.includes('Demo · 源码推测'))
  const list = elements.list.listeners
  const action = (kind, value) => ({ target: { closest: selector => selector === 'button[' + kind + ']' ? { getAttribute: () => value } : null } })
  list.click(action('data-expand', 'weather'))
  assert.ok(elements.list.innerHTML.includes('data-edit="weather"'))
  list.click(action('data-edit', 'weather'))
  assert.ok(elements.list.innerHTML.includes('data-assign-tool="weather"'))
  list.change({ target: { value: 'demo-plugin', matches: selector => selector === 'select[data-assign-tool]', getAttribute: () => 'weather' } })
  assert.deepEqual(sent.at(-1), { assignTool: 'weather', plugin: 'demo-plugin' })
  list.change({ target: { value: '__automatic__', matches: selector => selector === 'select[data-assign-group]', getAttribute: () => 'weather' } })
  assert.deepEqual(sent.at(-1), { assignGroup: 'weather', plugin: null })
  elements['tab-sources'].listeners.click()
  assert.ok(elements.list.innerHTML.includes('data-plugin="demo-plugin"'))
  assert.ok(elements.list.innerHTML.includes('weather_extra'))
  list.click(action('data-accept', 'demo-plugin'))
  assert.deepEqual(sent.at(-1), { acceptPlugin: 'demo-plugin' })
  const card = { hasAttribute: name => name === 'data-plugin', getAttribute: () => 'demo-plugin' }
  const button = { disabled: false, getAttribute: () => 'lazy', closest: () => card }
  list.click({ target: { closest: selector => selector === 'button[data-v]' ? button : null } })
  assert.deepEqual(sent.at(-1), { plugin: 'demo-plugin', mode: 'lazy' })
})

test('the standalone page contains executable panel JavaScript', () => {
  const html = renderPanel('/lazy-tools/api')
  const script = html.split('<script>')[1].split('</script>')[0]
  assert.doesNotThrow(() => new Function(script))
})

test('the panel document scrolls its list instead of growing the page', () => {
  // 34 groups do not fit a pane; the list must own the scroll so the header and
  // the controls stay reachable.
  const html = renderPanel('/lazy-tools/api')
  assert.ok(html.includes('#list{flex:1 1 auto;min-height:0;overflow-y:auto'))
  assert.ok(html.includes('html,body{height:100%}'))
})

test('the panel document carries the API path and no placeholder', () => {
  const html = renderPanel('/lazy-tools/api')
  assert.ok(html.includes('\"/lazy-tools/api\"'))
  assert.equal(html.includes('__API__'), false)
  assert.ok(html.startsWith('<!doctype html>'))
})
