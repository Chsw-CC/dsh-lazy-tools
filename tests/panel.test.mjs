import assert from 'node:assert/strict'
import { test } from 'bun:test'
import {
  applyGroupChoices, buildGroups, createPanelMeasure, expandPatterns, groupKey, originOfSpec, packageFacts, pluginCatalog, pluginForGroup,
  readSelection, readmeIntroduction, repositoryUrl, rootsOf, tokensForGroup, writeSelection,
} from '../lib/panel.js'
import { estimateTokens } from '../lib/catalog.js'
import { renderHint } from '../lib/discovery.js'
import { renderPanel } from '../lib/panel-page.js'

function fakeIndex(names) {
  return new Map(names.map(name => [name, { description: name + ' does a thing' }]))
}

test('the panel explains direct-call risks even when automatic protection is off', () => {
  const index = fakeIndex(['ui_render', 'render_code', 'read_image', 'ego_screenshot', 'compact', 'timeline_tasks', 'read', 'forecast'])
  index.get('render_code').description = 'Show an interactive UI card.'
  const tools = buildGroups(index, [], 'toolbox', [], new Map(), new Set(['read'])).flatMap(row => row.tools)
  const byName = new Map(tools.map(tool => [tool.name, tool]))
  assert.equal(byName.get('read').protected, true)
  assert.equal(byName.get('read').risk, undefined)
  for (const [name, reason] of Object.entries({ ui_render: 'ui', render_code: 'ui', read_image: 'image',
    ego_screenshot: 'image', compact: 'context', timeline_tasks: 'session', forecast: undefined })) {
    assert.equal(byName.get(name).risk, reason, name)
    assert.equal(byName.get(name).protected, false, name)
  }
})

test('host-deferred tools stay lazy and are marked for the panel label', () => {
  const index = new Map([
    ['host_deferred', { name: 'host_deferred', description: 'Deferred by the host.', deferLoading: true, parameters: {} }],
    ['ordinary', { name: 'ordinary', description: 'An ordinary tool.', parameters: {} }],
  ])
  const tools = buildGroups(index, ['ordinary'], 'toolbox', [], new Map(), new Set(['host_deferred']))
    .flatMap(row => row.tools)
  const deferred = tools.find(tool => tool.name === 'host_deferred')
  assert.equal(deferred.mode, 'lazy')
  assert.equal(deferred.protected, true)
  assert.equal(deferred.hostDeferred, true)
  assert.equal(tools.find(tool => tool.name === 'ordinary').hostDeferred, undefined)
  const shown = buildGroups(index, ['host_deferred'], 'toolbox', [], new Map(), new Set(['host_deferred']))
    .flatMap(row => row.tools).find(tool => tool.name === 'host_deferred')
  assert.equal(shown.mode, 'eager')
  assert.equal(shown.hostDeferred, true)
})

test('costs skip locked entries, respect the hint switch and fail closed on incomplete schemas', () => {
  const index = new Map([
    ['a', { name: 'a', description: '读取完整说明', parameters: { city: { type: 'string' } } }],
    ['b', { name: 'b', description: '详细说明'.repeat(240), parameters: {} }],
    ['broken', null],
  ])
  const project = definition => {
    if (!definition) throw new Error('Invalid schema')
    return definition
  }
  const measure = createPanelMeasure(index, 'lookup', project, true)
  const a = { name: 'a' }, b = { name: 'b', protected: true }
  const cost = measure([a, b]).deferCost
  assert.equal(measure([a, b]).tokens, measure([a]).tokens + measure([b]).tokens)
  assert.equal(measure([a, { name: 'broken', protected: true }]).tokens, undefined)
  assert.equal(createPanelMeasure(index, 'lookup', project, false)([a]).tokens, measure([a]).tokens)
  assert.equal(cost.schemaTokens, estimateTokens(JSON.stringify(index.get('a'))))
  assert.equal(cost.hintTokens, estimateTokens(renderHint('lookup', [{ name: 'a', signature: 'city?:str' }])))
  assert.deepEqual(measure([a]).deferCost, cost)
  assert.equal(measure([b]).deferCost, undefined)
  assert.equal(measure([a, { name: 'broken' }]).deferCost, undefined)
  assert.deepEqual(measure([a, { name: 'broken', protected: true }]).deferCost, cost)
  assert.equal(measure([]).deferCost, undefined)
  assert.equal(createPanelMeasure(index, 'lookup', project, false)([a]).deferCost, undefined)
})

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

test('README introductions skip front matter and retain full descriptive paragraphs', () => {
  const description = '详细介绍'.repeat(110)
  const text = '---\ndescription: metadata\n---\n\n# Title\n\n**' + description + '**'
  assert.equal(readmeIntroduction(text), description)
  const table = ['| | |', '|---|---|', '| Features<br/><img alt="example" src="./screenshot.png"> | Text |'].join('\n')
  const lead = '<div><b>管理工作区文件和对话的侧栏面板，支持树形浏览和直接预览。</b><br/><img src="badge.svg"></div>'
  assert.match(readmeIntroduction(table + '\n\n' + lead), /^管理工作区文件/)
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

test('the standalone page embeds the shared browser entry', () => {
  const html = renderPanel('/lazy-tools/api')
  assert.ok(html.includes('const panelCss ='))
  assert.ok(html.includes('data-lazy-tools-api="/lazy-tools/api"'))
  assert.ok(html.includes('mountPanel(standalone, standalone.dataset.lazyToolsApi'))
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
  assert.match(html, /\.lazy-grid\s*\{[^}]*min-height:\s*0;[^}]*overflow:\s*auto;/)
  assert.ok(html.includes('html,body,#lazy-tools-root{height:100%}'))
})

test('the panel document carries the API path and no placeholder', () => {
  const html = renderPanel('/lazy-tools/api')
  assert.ok(html.includes('\"/lazy-tools/api\"'))
  assert.equal(html.includes('__API__'), false)
  assert.ok(html.startsWith('<!doctype html>'))
})
