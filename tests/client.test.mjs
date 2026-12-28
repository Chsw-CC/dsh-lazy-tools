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

test('the manifest admits all tested DSH hosts and keeps the next minor out', () => {
  const range = pkg.engines.dsh
  for (const [name, spec] of Object.entries(pkg.peerDependencies)) {
    if (name.startsWith('@deepseek-ai/dsh-')) assert.equal(spec, range, name)
  }
  for (const version of ['0.2.2-rc.3', '0.2.2-rc.5', '0.2.2', '0.3.0-rc.1', '0.3.0', '0.4.0-alpha.1', '0.4.0-rc.1', '0.4.0', pkg.devDependencies['@deepseek-ai/dsh-tools']]) {
    assert.ok(Bun.semver.satisfies(version, range), version)
  }
  for (const version of ['0.2.2-rc.2', '0.3.0-beta.1', '0.4.0-alpha.0', '0.5.0-rc.1', '0.5.0']) {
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
    if (payload || options.method === 'DELETE' || url.includes('refresh=') || url.includes('presets=available')) calls.push({ url, payload })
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
  return { document, window, calls, plugin, fixture, flush, click(selector) {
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

test('tools absent from model input have a visible status, no recommendations and no access controls enabled', async () => {
  const missing = { name: 'weather_inactive', mode: 'unavailable', protected: true, tokens: 0, category: 'research' }
  const { document, click, flush } = await boot([missing])
  const panel = () => document.querySelector('[data-plugin="host-tools"]')
  assert.match(panel().textContent, /未发送给模型/)
  assert.ok(panel().querySelector('[data-mode="lazy"]').disabled)
  assert.ok(panel().querySelector('[data-mode="eager"]').disabled)
  click('[data-action="expand"][data-id="plugin:host-tools"]')
  await flush()
  const card = panel().querySelector('[data-tool="weather_inactive"]')
  assert.match(card.textContent, /未发送给模型/)
  assert.match(card.textContent, /不生成.*提示/)
  assert.doesNotMatch(card.textContent, /已收纳|建议收纳|提示词占比/)
  assert.ok(card.querySelector('[data-mode="lazy"]').disabled)
  assert.ok(card.querySelector('[data-mode="eager"]').disabled)
})

test('hiding all tools keeps the restore button and follows permission recovery', async () => {
  const { document, click, fixture, flush, calls } = await boot()
  const tool = { name: 'permission_check', mode: 'unavailable', protected: true, tokens: 0 }
  fixture.groups = [{ key: 'permission', mode: 'unavailable', count: 1, tools: [tool] }]
  const ctrl = name => document.querySelector('[data-control="' + name + '"]')
  const toggle = '[data-action="toggle-unavailable"]'
  click('[data-action="refresh"]')
  await flush()
  click('[data-action="groups"]')
  assert.ok(ctrl('all').disabled)
  click(toggle)
  assert.match(ctrl('cards').textContent, /没有匹配的结果/)
  assert.ok(!ctrl('unavailable').disabled)
  click(toggle)
  assert.match(ctrl('cards').textContent, /permission_check/)
  click(toggle)
  Object.assign(tool, { mode: 'eager', protected: false })
  fixture.groups[0].mode = 'eager'
  click('[data-action="refresh"]')
  await flush()
  assert.match(ctrl('cards').textContent, /permission_check/)
  assert.ok(!ctrl('all').disabled)
  assert.ok(ctrl('unavailable').disabled)
  assert.ok(calls.every(call => call.payload === undefined))
})

test('visibility filter hides only unsent tools across tabs, search and refresh without writing settings', async () => {
  const missing = name => ({ name, mode: 'unavailable', protected: true, tokens: 0, category: 'research' })
  const inactive = missing('weather_inactive'), absent = missing('host_missing')
  const { document, window, click, fixture, plugin, flush, calls } = await boot([absent])
  const toggle = '[data-action="toggle-unavailable"]'
  const ctrl = name => document.querySelector('[data-control="' + name + '"]')
  const cards = () => ctrl('cards').textContent
  assert.ok(ctrl('unavailable').disabled)
  plugin.tools[0].category = 'research'
  plugin.tools.push(inactive)
  plugin.toolCount++
  fixture.groups[0].tools.push(inactive)
  fixture.groups[0].count++
  fixture.groups.push({ key: 'host', count: 1, mode: 'unavailable', tools: [absent] })
  fixture.categories = [{ key: 'research', tokens: 6 }]
  fixture.usage = [{ id: 'test', lastAt: 1000, calls: [['weather_inactive', 3], ['weather', 1]] }]
  const refresh = async () => { click('[data-action="refresh"]'); await flush() }
  await refresh()
  assert.match(ctrl('unavailable').textContent, /隐藏未发送工具.*2/)
  click('[data-action="expand"][data-id="plugin:demo-plugin"]')
  assert.match(cards(), /weather_inactive/)
  click(toggle)
  assert.match(ctrl('unavailable').textContent, /显示未发送工具.*2/)
  assert.equal(ctrl('unavailable').getAttribute('aria-pressed'), 'true')
  assert.doesNotMatch(cards(), /weather_inactive|未发送给模型/)
  assert.equal(document.querySelector('[data-plugin="host-tools"]'), null)
  assert.match(document.querySelector('[data-plugin="demo-plugin"]').textContent, /2 个工具/)
  click('[data-action="groups"]')
  assert.equal(document.querySelector('[data-group="host"]'), null)
  assert.match(cards(), /render_ui/)
  const search = ctrl('query')
  search.value = 'weather'
  search.dispatchEvent(new window.Event('input', { bubbles: true }))
  click('[data-action="categories"]')
  assert.doesNotMatch(cards(), /weather_inactive|host_missing/)
  assert.match(cards(), /1 个工具/)
  await refresh()
  assert.doesNotMatch(cards(), /weather_inactive/)
  click('[data-action="usage"]')
  assert.doesNotMatch(ctrl('usage').textContent, /weather_inactive/)
  assert.match(ctrl('usage').textContent, /weather/)
  click(toggle)
  assert.match(ctrl('usage').textContent, /weather_inactive.*未发送给模型/)
  click('[data-action="plugins"]')
  assert.match(cards(), /weather_inactive/)
  assert.equal(search.value, 'weather')
  assert.ok(calls.every(call => call.payload === undefined))
  assert.equal(inactive.mode, 'unavailable')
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

test('protected core tools keep their badge without a red risk alert', async () => {
  const { document, click } = await boot([{ name: 'read', protected: true, mode: 'eager' }])
  const selector = '[data-plugin="host-tools"]'
  click('[data-action="expand"][data-id="plugin:host-tools"]')
  assert.match(document.querySelector(selector).textContent, /受保护/)
  assert.equal(document.querySelector(selector + ' .lazy-advice'), null)
})

test('host-deferred tools keep their dedicated DSH badge', async () => {
  const { document, click } = await boot([{ name: 'host_deferred', protected: true, mode: 'lazy', hostDeferred: true }])
  const selector = '[data-plugin="host-tools"]'
  click('[data-action="expand"][data-id="plugin:host-tools"]')
  const row = document.querySelector(selector + ' [data-tool="host_deferred"]')
  assert.ok(row)
  assert.match(row.textContent, /DSH 延迟加载/)
  assert.doesNotMatch(row.textContent, /受保护/)
})

test('hint advice uses exact ratios before rounding and stays independent of direct-call warnings', async () => {
  const cases = [
    [3499, 10000, null], [35, 100, 'green', '35%'], [4999, 10000, 'green', '49.9%'],
    [50, 100, 'orange', '50%'], [7499, 10000, 'orange', '74.9%'], [75, 100, 'purple', '75%'],
    [100, 100, 'purple', '100%'], [10001, 10000, 'red', '>100%'], [125, 100, 'red', '125%'],
    [50, 0, null], [50, undefined, null], ['<img src=x>', 100, null],
  ]
  const tools = cases.map(([hintTokens, schemaTokens], index) => ({
    name: 'sample_' + index, mode: 'eager', deferCost: { hintTokens, schemaTokens },
  }))
  const { document, click } = await boot(tools)
  click('[data-action="expand"][data-id="plugin:host-tools"]')
  for (const [index, [, , tone, label]] of cases.entries()) {
    const row = document.querySelector('[data-tool="sample_' + index + '"]')
    const advice = row.querySelector('.lazy-advice')
    assert.equal(advice?.dataset.tone ?? null, tone, 'case ' + index)
    if (tone) assert.ok(advice.textContent.includes(label), advice.textContent)
    assert.equal(row.querySelector('img'), null)
  }
})

test('quick tidy follows hint share thresholds and usage frequency without touching restricted tools', async () => {
  const { document, click, calls, flush, fixture, plugin } = await boot()
  const owner = plugin.tools[0].owner
  const make = (name, share, mode, extra = {}) => ({
    name, description: name, mode, canTranslate: false, owner,
    deferCost: { hintTokens: share, schemaTokens: 100 }, ...extra,
  })
  const tools = [
    make('over50', 51, 'lazy'),
    make('at50', 50, 'eager'),
    make('above35frequent', 40, 'lazy'),
    make('above35rare', 40, 'lazy'),
    make('at35', 35, 'eager'),
    make('below35', 20, 'eager'),
    make('risky', 20, 'lazy', { risk: 'image' }),
    make('guarded', 20, 'eager', { protected: true }),
  ]
  plugin.tools = tools
  plugin.toolCount = tools.length
  plugin.adjustableCount = tools.length - 1
  plugin.protectedCount = 1
  fixture.groups = [{ key: 'quick', count: tools.length, mode: 'partial', tokens: 700, tools }]
  fixture.usage = [{ id: 's1', lastAt: 1000, calls: [['above35frequent', 2], ['over50', 1]],
    turns: [[1, [['above35frequent', 1]]], [2, [['above35frequent', 1]]], [3, []], [4, []], [5, []]] }]
  click('[data-action="refresh"]')
  await flush()
  click('[data-action="usage"]')
  await flush()
  assert.equal(document.querySelector('[data-control="quick-tidy"]').hidden, false)
  click('[data-action="quick-tidy"]')
  await flush()
  assert.deepEqual(calls.at(-1).payload, { quickTidy: { eager: ['over50', 'above35frequent', 'risky'], lazy: ['at50', 'at35', 'below35'] } })
  assert.match(document.querySelector('[data-control="message"]').textContent, /3 个收纳.*3 个放行/)
})

test('quick tidy stays hidden outside usage and is disabled for an inherited preset', async () => {
  const { document, window, click, calls, flush, fixture, plugin } = await boot()
  const owner = plugin.tools[0].owner
  const tools = [{ name: 'over50', description: 'x', mode: 'lazy', canTranslate: false, owner,
    deferCost: { hintTokens: 60, schemaTokens: 100 } }]
  plugin.tools = tools
  plugin.toolCount = 1
  plugin.adjustableCount = 1
  fixture.groups = [{ key: 'quick', count: 1, mode: 'lazy', tokens: 100, tools }]
  fixture.usage = [{ id: 's1', lastAt: 1, calls: [], turns: [] }]
  fixture.presets = [{ id: 'writer', name: 'Writer', custom: false }]
  click('[data-action="refresh"]')
  await flush()
  const block = document.querySelector('[data-control="quick-tidy"]')
  assert.equal(block.hidden, true, 'not shown on a non-usage tab even when usage data exists')
  click('[data-action="usage"]')
  await flush()
  const preset = document.querySelector('[data-control="preset"]')
  ;[...preset.options].find(option => option.value === 'writer').selected = true
  fixture.preset = 'writer'
  preset.dispatchEvent(new window.Event('change', { bubbles: true }))
  await flush()
  assert.equal(block.hidden, false)
  assert.equal(block.querySelector('button').disabled, true)
  assert.match(document.querySelector('[data-control="quick-tidy-note"]').textContent, /默认方案.*独立方案/)
  const before = calls.length
  click('[data-action="quick-tidy"]')
  await flush()
  assert.equal(calls.length, before, 'must not POST a non-custom preset')
})

test('quick tidy reports no change when every accessible tool already matches its target', async () => {
  const { document, click, calls, flush, fixture, plugin } = await boot()
  const owner = plugin.tools[0].owner
  const tools = [{ name: 'settled', description: 'x', mode: 'lazy', canTranslate: false, owner,
    deferCost: { hintTokens: 20, schemaTokens: 100 } }]
  plugin.tools = tools
  plugin.toolCount = 1
  plugin.adjustableCount = 1
  fixture.groups = [{ key: 'quick', count: 1, mode: 'lazy', tokens: 100, tools }]
  fixture.usage = [{ id: 's1', lastAt: 1, calls: [], turns: [] }]
  click('[data-action="refresh"]')
  await flush()
  click('[data-action="usage"]')
  await flush()
  const before = calls.length
  click('[data-action="quick-tidy"]')
  await flush()
  assert.equal(calls.length, before)
  assert.match(document.querySelector('[data-control="message"]').textContent, /没有需要更改/)
})

test('plugin, group and tool notices follow rescans and preserve the complete action scope while searching', async () => {
  const { document, window, plugin, fixture, calls, flush, click } = await boot()
  const [weather, ui] = plugin.tools
  weather.risk = 'image'
  ui.risk = 'ui'
  plugin.deferCost = fixture.groups[0].deferCost = weather.deferCost = { hintTokens: 50, schemaTokens: 100 }
  click('[data-action="refresh"]')
  await flush()
  const tones = selector => [...document.querySelector(selector).children]
    .filter(node => node.matches('.lazy-advice')).map(node => node.dataset.tone)
  const selector = '[data-plugin="demo-plugin"]'
  assert.deepEqual(tones(selector), ['red', 'orange'])
  assert.match(document.querySelector(selector).textContent, /建议放行 1 个工具.*跳过 1 个受保护工具.*多种功能可能受影响/)
  assert.match(document.querySelector(selector).textContent, /命中上限约 50 tok，工具定义 100 tok/)
  assert.deepEqual(tones('[data-plugin="other-plugin"]'), [])
  const search = document.querySelector('[data-control="query"]')
  search.value = 'forecast'
  search.dispatchEvent(new window.Event('input', { bubbles: true }))
  assert.equal(document.querySelector('[data-tool="render_ui"]'), null)
  assert.deepEqual(tones(selector), ['red', 'orange'])
  assert.deepEqual(tones('[data-tool="weather"]'), ['red', 'orange'])
  assert.match(document.querySelector('[data-tool="weather"]').textContent, /图片可能无法显示/)
  click('[data-action="groups"]')
  assert.deepEqual(tones('[data-group="weather"]'), ['red', 'orange'])
  assert.match(document.querySelector('[data-group="weather"]').textContent, /跳过 1 个受保护工具/)
  delete weather.risk
  weather.deferCost = { hintTokens: 34, schemaTokens: 100 }
  click('[data-kind="tool"][data-mode="eager"]')
  await flush()
  assert.deepEqual(calls.at(-1).payload, { tool: 'weather', mode: 'eager' })
  assert.deepEqual(tones('[data-tool="weather"]'), [])
  assert.match(document.querySelector('[data-group="weather"]').textContent, /界面或交互可能无法触发/)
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

test('output tab shows PTC output-type dry-run and active statistics from the panel API', async () => {
  const settings = { enabled: true, minChars: 1200, include: [], exclude: [], builtins: ['bash'], rows: [] }
  const { document, click, fixture, flush } = await boot([], settings)
  const node = key => document.querySelector('[data-control="' + key + '"]')
  fixture.ptcSlim = { mode: 'dry', inspected: 2, foldable: 2, applied: 0, savedChars: 1234 }
  click('[data-action="refresh"]')
  await flush()
  click('[data-action="output"]')
  assert.equal(node('ptc-slim').hidden, false)
  assert.match(node('ptc-slim-mode').textContent, /试运行/)
  assert.match(node('ptc-slim-stats').textContent, /可折叠次数2/)
  assert.match(node('ptc-slim-stats').textContent, /累计节省字符1,234/)
  fixture.ptcSlim = { mode: 'on', inspected: 3, foldable: 3, applied: 3, savedChars: 4321 }
  click('[data-action="refresh"]')
  await flush()
  assert.match(node('ptc-slim-mode').textContent, /已启用/)
  assert.match(node('ptc-slim-stats').textContent, /已折叠次数3/)
  assert.match(node('ptc-slim-stats').textContent, /累计节省字符4,321/)
  fixture.ptcSlim = { mode: 'off', inspected: 0, foldable: 0, applied: 0, savedChars: 0 }
  click('[data-action="refresh"]')
  await flush()
  assert.equal(node('ptc-slim').hidden, false)
  assert.match(node('ptc-slim-mode').textContent, /未启用/)
  assert.equal(node('ptc-slim-stats').textContent, '')
  fixture.ptcSlim = undefined
  click('[data-action="refresh"]')
  await flush()
  assert.equal(node('ptc-slim').hidden, true)
})

test('usage tab renders adaptive candidates and its buttons call the adaptive endpoint', async () => {
  const { document, click, fixture, flush, calls } = await boot()
  fixture.usage = []
  fixture.adaptive = { mode: 'dry', enabled: true, dryRun: true, projects: [{
    key: 'c:\\work\\alpha', cwd: 'C:\\work\\alpha', sessions: { history: 2 }, calls: { history: 5 }, eligible: true,
    decisions: [{ tool: 'read', action: 'promote', recent: 3, recentSessions: 1, history: 4, historySessions: 2 }],
  }] }
  click('[data-action="refresh"]')
  await flush()
  click('[data-action="usage"]')
  await flush()
  assert.equal(document.querySelector('[data-control="adaptive"]').hidden, false)
  assert.match(document.querySelector('[data-control="adaptive-mode"]').textContent, /试运行/)
  assert.match(document.querySelector('[data-control="adaptive-body"]').textContent, /read/)
  click('[data-action="adaptive-refresh"]')
  await flush()
  assert.equal(calls.at(-1).url, '/lazy-tools/api/adaptive')
  assert.deepEqual(calls.at(-1).payload, { action: 'refresh' })
  click('[data-action="adaptive-clear"]')
  await flush()
  assert.deepEqual(calls.at(-1).payload, { action: 'clear' })
})

test('shares stay visible below 35% and separate full plugin size from deferrable size', async () => {
  const { document, click, fixture, plugin, flush } = await boot()
  const cost = { hintTokens: 40, schemaTokens: 100 }
  plugin.deferCost = fixture.groups[0].deferCost = cost
  plugin.tokens = fixture.groups[0].tokens = 400
  plugin.tools[0].deferCost = { hintTokens: 1, schemaTokens: 10000 }
  click('[data-action="refresh"]')
  await flush()
  const card = '[data-plugin="demo-plugin"]'
  assert.match(document.querySelector(card + ' .lazy-ratio').textContent, /占全部工具定义 10%.*40 \/ 400 tok/)
  assert.match(document.querySelector(card + ' .lazy-advice').textContent, /占可收纳部分 40%/)
  click('[data-action="expand"][data-id="plugin:demo-plugin"]')
  const reading = name => document.querySelector('[data-tool="' + name + '"] .lazy-ratio').textContent
  assert.match(reading('weather'), /<0.1%/)
  assert.match(reading('render_ui'), /不适用/)
  delete plugin.tokens
  click('[data-action="refresh"]')
  await flush()
  assert.match(document.querySelector(card + ' .lazy-ratio').textContent, /无法估算/)
  assert.match(document.querySelector(card + ' .lazy-advice').textContent, /占可收纳部分 40%/)
  fixture.hintsEnabled = false
  click('[data-action="refresh"]')
  await flush()
  assert.match(reading('weather'), /0%.*已关闭/)
  assert.equal(document.querySelector(card + ' .lazy-advice'), null)
})

test('filter calls by session across cards and searchable usage details without changing access', async () => {
  const { document, window, click, fixture, plugin, flush, calls } = await boot()
  const ctrl = name => document.querySelector('[data-control="' + name + '"]')
  assert.equal(ctrl('tab-usage').hidden, true)
  fixture.usage = [
    { id: 's2', lastAt: 2000, calls: [['weather', 4], ['other_tool', 1]] },
    { id: 's1', title: '天气<计划> & 费用', lastAt: 1000, calls: [['weather', 2], ['render_ui', 3], ['<img src=x>', 1]] },
  ]
  plugin.tools[0].deferCost = { hintTokens: 12, schemaTokens: 100 }
  const refresh = async () => { click('[data-action="refresh"]'); await flush() }
  await refresh()
  const select = id => {
    const input = ctrl('session')
    const option = [...input.options].find(item => item.value === id)
    option.selected = true
    input.dispatchEvent(new window.Event('change', { bubbles: true }))
  }
  const count = selector => document.querySelector(selector + ' .lazy-count').textContent
  assert.equal(ctrl('tab-usage').hidden, false)
  assert.match(ctrl('usage-summary').textContent, /4 个工具.*11 次/)
  assert.match(count('[data-plugin="demo-plugin"]'), /9 次/)
  select('s1')
  assert.match(ctrl('session').textContent, /未命名会话/)
  assert.match(ctrl('session').textContent, /天气<计划> & 费用/)
  assert.doesNotMatch(ctrl('session').textContent, /s1|s2/)
  assert.equal(ctrl('session').title, '天气<计划> & 费用')
  assert.match(ctrl('usage-summary').textContent, /3 个工具.*6 次/)
  click('[data-action="expand"][data-id="plugin:demo-plugin"]')
  assert.match(count('[data-plugin="demo-plugin"]'), /5 次/)
  assert.match(count('[data-tool="weather"]'), /2 次/)
  click('[data-action="groups"]')
  assert.match(count('[data-group="weather"]'), /5 次/)
  click('[data-action="usage"]')
  assert.equal(ctrl('cards').hidden, true)
  assert.equal(ctrl('reset').hidden, true)
  const rows = () => [...ctrl('usage').querySelectorAll('tbody tr')].map(row => row.textContent)
  assert.match(rows()[0], /^render_ui.*3$/)
  assert.match(rows()[1], /^weather.*12%2$/)
  assert.equal(ctrl('usage').querySelector('img'), null)
  fixture.usage.reverse()[0].calls[0][1] = 7
  fixture.usage[0].title = '更新后的出行安排'
  plugin.tools[0].deferCost = { hintTokens: 75, schemaTokens: 100 }
  await refresh()
  assert.equal(ctrl('session').value, 's1')
  assert.equal(ctrl('session').title, '更新后的出行安排')
  assert.match(rows()[0], /^weather.*7$/)
  assert.equal(ctrl('usage').querySelector('.lazy-share').dataset.tone, 'purple')
  const search = text => {
    ctrl('query').value = text
    ctrl('query').dispatchEvent(new window.Event('input', { bubbles: true }))
  }
  search('Weather')
  assert.equal(rows().length, 1)
  search('unknown name')
  assert.match(ctrl('usage').textContent, /没有匹配/)
  search('')
  select('')
  assert.equal(rows().length, 4)
  assert.ok(calls.every(row => !row.payload))
  fixture.usage = []
  await refresh()
  assert.match(ctrl('usage').textContent, /尚无工具调用/)
  assert.equal(ctrl('session').disabled, true)
  fixture.usage = [{ id: 'private', lastAt: 3000, calls: [['privateTool', 1]] }]
  await refresh()
  select('private')
  delete fixture.usage
  await refresh()
  assert.equal(ctrl('session').options.length, 0)
  assert.equal(ctrl('session').title, '')
  assert.equal(ctrl('usage').textContent, '')
  assert.equal(ctrl('usage-summary').textContent, '')
  assert.equal(ctrl('sessions').hidden, true)
  assert.equal(ctrl('usage').hidden, true)
  assert.equal(ctrl('cards').hidden, false)
})

test('separate turn and session shares, distinct coverage and protected or risk-aware recommendations', async () => {
  const { document, window, click, fixture, plugin, flush } = await boot()
  const ctrl = name => document.querySelector('[data-control="' + name + '"]')
  const choose = (key, value) => {
    const input = ctrl(key)
    ;[...input.options].find(entry => entry.value === value).selected = true
    input.dispatchEvent(new window.Event('change', { bubbles: true }))
  }
  const refresh = async () => { click('[data-action="refresh"]'); await flush() }
  const weather = plugin.tools[0]
  weather.category = 'research'
  weather.deferCost = { hintTokens: 10, schemaTokens: 100 }
  const row = (selector, part = '.lazy-usage-line') => document.querySelector(selector + ' ' + part).textContent
  const tool = '[data-tool="weather"]', card = '[data-plugin="demo-plugin"]'
  const s1 = { id: 's1', lastAt: 3000, calls: [['weather', 3], ['render_ui', 7]],
    turns: [[1, [['weather', 1], ['render_ui', 7]]], [2, [['weather', 2]]], [3, []]] }
  fixture.usage = [s1, { id: 's2', lastAt: 2000, calls: [['render_ui', 5]], turns: [[1, [['render_ui', 5]]], [2, []]] }]
  await refresh()
  click('[data-action="expand"][data-id="plugin:demo-plugin"]')
  assert.match(row(card), /轮次覆盖 60%会话覆盖 100%/)
  assert.match(row(tool), /轮次覆盖 40%会话覆盖 50%建议放行/)
  assert.match(row('[data-tool="render_ui"]'), /受保护/)
  choose('session', 's1')
  assert.match(row(tool), /本轮占比 —会话占比 30%/)
  choose('turn', '1')
  assert.match(row(tool), /本轮占比 12.5%会话占比 30%/)
  assert.match(row(card), /本轮占比 100%会话占比 100%/)
  await refresh()
  assert.equal(ctrl('turn').value, '1')
  choose('turn', '2')
  assert.match(row(tool), /本轮占比 100%会话占比 30%/)
  click('[data-action="usage"]')
  assert.match(ctrl('usage').textContent, /本轮占比会话占比/)
  assert.match(ctrl('usage').textContent, /100%30%建议放行/)
  click('[data-action="plugins"]')
  s1.calls = [['weather', 1], ['render_ui', 39]]
  s1.turns = [[1, [['weather', 1]]], [2, [['render_ui', 39]]]]
  await refresh()
  assert.match(row(tool), /本轮占比 0%会话占比 2.5%建议收纳/)
  weather.risk = 'image'
  await refresh()
  assert.match(row(tool), /建议放行.*直接调用/)
  delete weather.risk
  weather.deferCost.hintTokens = 75
  await refresh()
  assert.match(row(tool), /建议放行.*提示成本/)
  weather.deferCost.hintTokens = 20
  s1.calls = [['weather', 1], ['render_ui', 7]]
  s1.turns = [[1, [['weather', 1], ['render_ui', 7]]]]
  await refresh()
  assert.match(row(tool), /继续观察/)
  weather.category = 'code'
  await refresh()
  assert.match(row(tool), /建议放行.*基础工具/)
  choose('session', '')
  fixture.usage = Array.from({ length: 5 }, (_, i) => ({
    id: 'session-' + i, lastAt: 8000 - i, calls: i ? [] : [['weather', 1]],
    turns: [[1, i ? [] : [['weather', 1]]], [2, []], [3, []]],
  }))
  await refresh()
  assert.match(row(tool), /轮次覆盖 6.6%会话覆盖 20%建议收纳/)
  assert.match(row(card), /轮次覆盖 6.6%会话覆盖 20%建议收纳/)
  fixture.usage = []
  await refresh()
  assert.match(row(tool), /轮次覆盖 —会话覆盖 —继续观察.*样本较少/)
})

test('session titles disambiguate duplicates, never use opaque ids, and do not create implicit preset schemes', async () => {
  const { document, window, click, fixture, flush, calls } = await boot()
  const ctrl = key => document.querySelector('[data-control="' + key + '"]')
  const choose = async (key, index) => {
    const el = ctrl(key)
    el.options[index].selected = true
    el.dispatchEvent(new window.Event('change', { bubbles: true }))
    await flush()
  }
  fixture.presets = [{ id: 'writer', name: '写作', custom: false }]
  fixture.usage = ['同名项目', '同名项目', 'opaque-2', '  '].map((title, i) => ({
    title, preset: 'writer', id: 'opaque-' + i, lastAt: 5200, calls: [['tool-' + i, 1]],
  }))
  click('[data-action="refresh"]')
  await flush()
  click('[data-action="usage"]')
  fixture.preset = 'writer'
  await choose('preset', 1)
  const labels = [...ctrl('session').options].map(o => o.textContent)
  assert.equal(new Set(labels).size, labels.length)
  assert.doesNotMatch(labels.join(' '), /opaque/)
  assert.match(labels[2], /^同名项目.*[(]2[)]/)
  assert.match(labels[3], /^未命名会话/)
  await choose('session', 2)
  assert.match(ctrl('usage').textContent, /tool-1/)
  assert.doesNotMatch(ctrl('usage').textContent, /tool-0/)
  fixture.preset = ''
  click('[data-action="groups"]')
  await flush()
  assert.equal(ctrl('preset').value, '')
  assert.equal(ctrl('scheme-remove').hidden, true)
  assert.equal(ctrl('preset').options.length, 1)
  assert.equal(ctrl('tab-groups').getAttribute('aria-pressed'), 'true')
  assert.ok(calls.every(r => !r.payload))
})

test('only saved schemes are editable, recheck live choices and scope deletion to the confirmed preset', async () => {
  const { document, window, click, fixture, plugin, flush, calls } = await boot()
  const ctrl = key => document.querySelector('[data-control="' + key + '"]')
  const selectPreset = async id => {
    const input = ctrl('preset')
    ;[...input.options].find(option => option.value === id).selected = true
    input.dispatchEvent(new window.Event('change', { bubbles: true }))
    await flush()
  }
  const id = 'research & notes'
  fixture.presets = [{ id, name: '研究<ok>', custom: false }, { id: 'coding', custom: true }]
  fixture.usage = []
  fixture.categories = [{ key: 'research', tokens: 100, deferCost: { hintTokens: 6, schemaTokens: 100 } }]
  plugin.tools[0].category = 'research'
  click('[data-action="refresh"]')
  await flush()
  assert.equal(ctrl('preset-wrap').hidden, false)
  assert.equal(ctrl('preset').querySelector('ok'), null)
  await selectPreset('coding')
  assert.equal(ctrl('preset').value, '')
  assert.match(ctrl('message').textContent, /确认所选预设.*重新扫描/)
  assert.deepEqual([...ctrl('preset').options].map(o => o.value), ['', 'coding'])
  assert.equal(ctrl('scheme-remove').hidden, true)
  assert.match(ctrl('hint').textContent, /默认方案/)
  const act = async name => { click('[data-action="scheme-' + name + '"]'); await flush() }
  fixture.choices = []
  await act('add')
  assert.equal(calls.at(-1).url, '/lazy-tools/api?presets=available')
  assert.match(ctrl('scheme-detail').textContent, /暂无可添加/)
  assert.equal(ctrl('scheme-save').disabled, true)
  fixture.choices = [{ id, name: '研究<ok>' }]
  await act('reload')
  assert.equal(ctrl('scheme-pick').querySelector('ok'), null)
  assert.match(ctrl('scheme-pick').textContent, /研究<ok>/)
  const pick = ctrl('scheme-pick')
  const choose = () => {
    ;[...pick.options].find(o => o.value === id).selected = true
    pick.dispatchEvent(new window.Event('change', { bubbles: true }))
  }
  choose()
  assert.equal(ctrl('scheme-save').disabled, false)
  fixture.ok = false
  fixture.code = 'presetChanged'
  await act('save')
  assert.equal(ctrl('preset').value, '')
  assert.match(ctrl('scheme-detail').textContent, /重新读取/)
  fixture.ok = true
  delete fixture.code
  await act('reload')
  choose()
  fixture.presets[0].custom = true
  fixture.preset = id
  await act('save')
  assert.deepEqual(calls.at(-1).payload, { createPreset: true })
  assert.match(calls.at(-1).url, /[?]preset=research%20%26%20notes$/)
  assert.equal(ctrl('preset').value, id)
  assert.equal(ctrl('scheme-edit').hidden, true)
  assert.equal(ctrl('scheme-remove').hidden, false)
  assert.equal(ctrl('reset').hidden, true)
  click('[data-action="categories"]')
  assert.match(ctrl('cards').textContent, /检索与查询/)
  click('[data-action="mode"][data-kind="category"][data-mode="eager"]')
  await flush()
  assert.deepEqual(calls.at(-1).payload, { category: 'research', mode: 'eager' })
  assert.match(calls.at(-1).url, /[?]preset=research%20%26%20notes$/)
  click('[data-action="refresh"]')
  await flush()
  assert.match(calls.at(-1).url, /refresh=1&preset=research%20%26%20notes$/)
  const beforeDelete = calls.length
  await act('remove')
  assert.equal(ctrl('preset').disabled, true)
  assert.match(ctrl('scheme-detail').textContent, /研究<ok>.*DSH 预设.*保留/)
  await act('cancel')
  assert.equal(ctrl('preset').value, id)
  assert.equal(calls.length, beforeDelete)
  await act('remove')
  fixture.preset = ''
  fixture.presets[0].custom = false
  await act('confirm')
  assert.equal(calls.length, beforeDelete + 1)
  assert.match(calls.at(-1).url, /[?]preset=research%20%26%20notes$/)
  assert.equal(ctrl('preset').value, '')
  assert.equal(ctrl('scheme-remove').hidden, true)
  assert.equal(ctrl('reset').hidden, false)
  assert.equal(ctrl('scheme-edit').hidden, true)
  assert.deepEqual([...ctrl('preset').options].map(o => o.value), ['', 'coding'])
  assert.match(ctrl('message').textContent, /已删除方案/)
  click('[data-action="usage"]')
  assert.equal(ctrl('scheme-add').hidden, true)
  assert.equal(ctrl('scheme-remove').hidden, true)
  assert.match(ctrl('preset').textContent, /跟随默认/)
  fixture.preset = id
  fixture.usage = [{ id: 'private-session', preset: id, lastAt: 9000, calls: [['private', 1]], turns: [[1, [['private', 1]]]] }]
  await selectPreset(id)
  click('[data-action="usage"]')
  assert.match(ctrl('usage').textContent, /private/)
  fixture.ok = false
  fixture.code = 'accessDenied'
  click('[data-action="refresh"]')
  await flush()
  assert.equal(ctrl('usage').textContent, '')
  assert.equal(ctrl('session').options.length, 0)
  assert.equal(ctrl('turn').options.length, 0)
  assert.equal(ctrl('preset-wrap').hidden, true)
  assert.equal(ctrl('reset').disabled, true)
  assert.match(ctrl('message').textContent, /权限已失效/)
})

test('the About page introduces the plugin, links the repository and shares the QQ group', async () => {
  const { document, window, click, flush } = await boot()
  const about = () => document.querySelector('[data-control="about"]')
  assert.equal(about().hidden, true)
  assert.equal(document.querySelector('[data-control="tab-about"]').getAttribute('aria-pressed'), 'false')
  click('[data-action="about"]')
  assert.equal(about().hidden, false)
  assert.equal(document.querySelector('[data-control="tab-about"]').getAttribute('aria-pressed'), 'true')
  assert.equal(document.querySelector('[data-control="cards"]').hidden, true)
  assert.equal(document.querySelector('[data-control="message"]').hidden, true)
  const star = about().querySelector('a.lazy-about-star')
  assert.equal(star.getAttribute('href'), 'https://github.com/Chsw-CC/dsh-lazy-tools')
  assert.equal(star.getAttribute('rel'), 'noopener noreferrer')
  assert.match(star.textContent, /Star/)
  const qr = about().querySelector('img.lazy-qq-image')
  assert.equal(qr.getAttribute('src'), '/lazy-tools/assets/qq-group.webp')
  assert.match(qr.getAttribute('alt'), /QQ/)
  assert.match(about().textContent, /1109770369/)
  assert.ok(code.includes("PLUGIN_VERSION = '" + pkg.version + "'"), 'menu version must match package.json')
  assert.match(about().textContent, new RegExp(pkg.version.replaceAll('.', '\\.')))
  document.execCommand = () => true
  click('[data-action="copy-qq"]')
  await flush()
  assert.match(document.querySelector('[data-control="qq-feedback"]').textContent, /已复制群号/)
  assert.match(document.querySelector('[data-action="copy-qq"]').textContent, /已复制群号/)
  click('[data-action="plugins"]')
  assert.equal(about().hidden, true)
  assert.equal(document.querySelector('[data-control="cards"]').hidden, false)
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
