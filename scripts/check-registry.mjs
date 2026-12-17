// Real DSH 0.3 roots and pipelines. Only the TypeScript engine and external operations are fixtures.
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { createScope, scopeTarget } from '@deepseek-ai/dsh-scope'
import SystemPrompt, { renderPrompt, renderContextSnapshot } from '@deepseek-ai/dsh-system-prompt'
import { ToolsService, defineTool } from '@deepseek-ai/dsh-tools'
import { AgentToolRegistry, NativeToolRegistry, ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'
import { createHash, randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as lazy from '../lib/index.js'
import { compactToolPrompt } from '../compact/src/rooms/lazy-recall.mjs'
import { createUsage } from '../lib/usage.js'
import { agentPreset } from '../lib/presets.js'
import { readSelection, writeSelection } from '../lib/panel.js'
import { rmSync } from 'node:fs'

const testHome = join(tmpdir(), 'lazy-registry-' + randomUUID())
process.env.DSH_HOME = testHome
writeSelection([], {}, {}, {}, undefined, {}, {
  analyst: { categories: { research: 'eager' } },
}, { projects: { '/labs': { eager: ['weather'] } }, noDefer: ['host_deferred'] })
const signal = new AbortController().signal
let sequence = 0
function fixture(name, extra = {}) {
  return defineTool({
    name, description: 'Fixture ' + name, parameters: {},
    output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
    execute: async () => name, ...extra,
  })
}

// Same-name host wrappers keep the original definition as their origin. The
// tool service owns the scope lookup, identity checks and dispatch.
function switchHost() {
  let root
  const copies = new WeakMap()
  function wrap(tool) {
    if (!tool || tool.host === 'independent' || tool.host === 'explicit') return tool
    if (!copies.has(tool)) copies.set(tool, { ...tool, origin: tool, resolveHost: () => undefined })
    return copies.get(tool)
  }
  return {
    include(source) { root = source; return () => { root = undefined } },
    get: (name, scope) => wrap(root.get(name, scope)),
    getAll: scope => root.getAll(scope).map(wrap),
  }
}

async function verify(mode) {
  const root = new Context()
  const routes = new Map(), agents = []
  root.provide('webServer', { register(route) { routes.set(route.path, route.handler); return () => routes.delete(route.path) } })
  root.provide('agents', { list: () => agents })
  root.provide('connection', { requestRejection() {} })
  const spills = []
  root.provide('spillStore', { async saveText({ content }) {
    return { locator: 'memory:' + spills.push(content) }
  } })
  async function panel() {
    let body
    await routes.get('/lazy-tools/api')({ method: 'GET', url: '/lazy-tools/api' }, {
      writeHead: code => assert.equal(code, 200), end: text => { body = JSON.parse(text) },
    })
    return { tools: body.groups.flatMap(group => group.tools), stats: body.compression.rows }
  }
  root.provide('sessionProjections', { register: async definition => ({ stateOf: () => definition.init() }) })
  root.provide('workingDirectory', { get: session => session.cwd, ensure: async () => process.cwd() })
  await root.plugin(SystemPrompt).await()
  await root.plugin(ToolsService).await()
  let finished = false
  try {
    await root.inject(['tools', 'systemPrompt'], async ctx => {
      const ptc = mode === 'ptc'
      const imageBlocks = [{ type: 'text', text: 'image caption' },
        { type: 'image', attachment: { attachmentId: 'sha256:' + 'a'.repeat(64), mimeType: 'image/png' } }]
      // Use DSH's own SDK, admission, scheduler, guards and result projection.
      const runtime = {
        language: 'typescript', resolve: input => ({ ...input, timeoutMs: null }),
        async run(spec) {
          const sdk = spec.bindings[0].functions, args = JSON.parse(spec.program)
          if (args.expandId) {
            const { value } = await sdk.save_token_expand({ id: args.expandId })
            assert.equal(value.text, spills.at(-1))
            return { output: [{ type: 'text', text: 'verified in SDK' }] }
          }
          if (args.printTests) {
            const { value } = await sdk.ops_bash({ command: 'PATH=/opt/node/bin:$PATH; bun test' })
            assert.equal(value.stderr.text, report)
            return { output: ['start\n', report + '\n', 'end\n'].map(text => ({ type: 'text', text })) }
          }
          if (args.loadDocs) {
            const { value } = await sdk.mcp__docs__load_tools({ tools: ['search'] })
            return { output: [{ type: 'text', text: String(value) }] }
          }
          const result = await sdk.toolbox(args)
          // PTC wraps text-only results as inspectable values.
          const value = result.value ?? result
          if (args.tool === 'generate_image') assert.deepEqual(value.content, imageBlocks)
          return { output: [{ type: 'text', text: value.text }] }
        },
      }
      const registry = ptc ? new PtcToolRegistry(ctx, { name: 'run_code', runtime, host: 'bound' }) : new NativeToolRegistry()
      if (ptc) registry.mountRoot()
      else ctx.tools.setRoot(registry)
      const active = new AgentToolRegistry()
      let ran = 0
      let deferredCalls = 0
      active.register(fixture('conditional_fixture', { execute: async () => { ran++; return 'active' } }))
      ctx.tools.include(active)
      let removeLoaded
      ctx.tools.register(fixture('mcp__docs__load_tools', {
        parameters: { tools: { type: 'array', required: true, items: { type: 'string' } } },
        guidance: { section: 'mcp:docs:tools', order: 'MCP_SERVERS', text: 'On-demand docs fixture' },
        execute: async (_args, exec) => {
          if (!removeLoaded) removeLoaded = exec.agent.ctx.tools.register(fixture('mcp__docs__search', {
            description: 'Search docs through the native on-demand loader.',
            execute: async () => 'docs-found',
          }))
          return 'Loaded: mcp__docs__search.'
        },
      }))
      ctx.tools.register(fixture('skill'))
      ctx.tools.register(fixture('timeline_tasks'))
      ctx.tools.register(fixture('get_goal', { host: 'independent' }))
      ctx.tools.register(fixture('host_deferred', {
        deferLoading: true,
        guidance: { section: 'host:deferred', order: 'MCP_SERVERS', text: 'HOST DEFERRED GUIDANCE' },
        execute: async () => { deferredCalls++; return 'deferred-ok' },
      }))
      ctx.tools.register(fixture('generate_image', {
        deferLoading: true,
        guidance: { section: 'image:deferred', order: 'MCP_SERVERS', text: 'IMAGE GUIDANCE' },
        output: { schema: { type: 'string' }, render: () => imageBlocks },
      }))
      const removeWeather = ctx.tools.register(fixture('weather', { execute: async (_, exec) => {
        assert.ok(exec.parent)
        ran++
        return 'forecast'
      } }))
      ctx.tools.register(fixture('local_clock', { host: 'independent' }))
      const report = '(pass) formats currency in each locale [0.38ms]\n'.repeat(80) + '80 pass\n0 fail\n'
      if (ptc) ctx.tools.register(fixture('ops_bash', {
        parameters: { command: { type: 'string', required: true } },
        output: { schema: { type: 'object', properties: {}, additionalProperties: true },
          render: (_, value) => [{ type: 'text', text: value.stdout.text + '[stderr]\n' + value.stderr.text + '\n[exit code: 0]' }] },
        execute: async () => ({ kind: 'foreground', status: 'completed', stdout: { text: 'bun test\n' },
          stderr: { text: report }, exitCode: 0 }),
      }))
      ctx.tools.register(fixture('blocked'))
      ctx.tools.guard(exec => exec.name === 'blocked' ? 'fixture denied' : undefined)
      const usage = createUsage('toolbox', current => agentPreset(ctx, current))
      ctx.on('agent/pre-step', async (event, next) => {
        const decision = await next()
        if (decision?.kind !== 'reject') usage.beginTurn(event.agent, event.turn)
        return decision
      })
      ctx.on('tools/execute', usage.track)
      const plugin = root.plugin(lazy, { eager: ['ops_bash'], kifuTools: true })
      await plugin.await()
      const agent = { id: mode, session: { id: mode, header: { id: mode, agentPreset: 'writer' }, firstLiveSeq: 0, append() {} } }
      agent.ctx = createScope(ctx, agent).ctx
      agents.push(agent)
      active.set(agent, ['conditional_fixture'])
      root.emit('agent/created', { agent })
      async function step() {
        const messages = [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '查天气' }] }]
        await ctx.waterfall(scopeTarget(ctx, agent), 'agent/pre-step', { agent, turn: 1, step: 1, messages, signal },
          () => Promise.resolve({ kind: 'enter', messages }))
        const toolStep = ToolStep.capture(ctx.tools, agent)
        const prompt = await ctx.systemPrompt.assemble({ scope: agent, signal, toolStep })
        const offered = ptc ? registry.bindings(agent, toolStep) : toolStep.declarations
        const names = offered.map(t => t.name)
        return { toolStep, prompt, names }
      }
      async function invoke({ toolStep }, args) {
        const input = ptc ? { code: JSON.stringify(args), description: 'Exercise the official SDK binding' } : args
        const calls = [{ type: 'tool-call', id: 'probe-' + ++sequence, name: ptc ? 'run_code' : 'toolbox', arguments: JSON.stringify(input) }]
        const { results } = await ctx.tools.execute({ calls, agent, signal, toolStep })
        const { result } = results[0]
        if (!ptc && args.tool === 'generate_image') assert.deepEqual(result.content, imageBlocks)
        return { failed: !!result.isError, text: result.content.map(b => b.text).join('') || result.error?.message }
      }
      async function invokeDirect({ toolStep }, name, args) {
        const calls = [{ type: 'tool-call', id: 'direct-' + ++sequence, name, arguments: JSON.stringify(args) }]
        const { results } = await ctx.tools.execute({ calls, agent, signal, toolStep })
        const { result } = results[0]
        return { failed: !!result.isError, text: result.content.map(b => b.text).join('') || result.error?.message }
      }
      agent.session.header.agentPreset = 'analyst'
      const grouped = await step()
      assert.ok(grouped.names.includes('weather'), 'research category is eager in analyst preset')
      agent.session.header.agentPreset = 'writer'
      agent.session.cwd = '/labs/project'
      assert.ok((await step()).names.includes('weather'), 'project rule activates a direct tool')
      const revoke = agent.ctx.tools.restrict({ deny: ['weather'] })
      const privateStep = await step()
      assert.ok(!privateStep.names.includes('weather'))
      assert.doesNotMatch((await invoke(privateStep, { action: 'list' })).text, /weather/)
      await revoke()
      agent.session.cwd = '/labs-other'
      const initial = await step()
      if (ptc) assert.deepEqual(initial.prompt.tools.map(t => t.name), ['run_code'])
      assert.ok(!initial.names.includes('weather'), 'hidden tools must be absent from direct schemas and the SDK')
      assert.ok(initial.names.includes('conditional_fixture'), 'the host owns per-agent activation')
      for (const key of ['skill', 'toolbox', 'mcp__docs__load_tools', 'timeline_tasks', 'get_goal']) assert.ok(initial.names.includes(key), key)
      assert.match(renderPrompt(initial.prompt), /On-demand docs fixture/)
      assert.match(renderContextSnapshot(initial.prompt), /weather/)
      const bridge = ctx.bail('lazy-tools/kifu', agent)
      assert.equal(bridge?.name, 'toolbox')
      assert.ok(renderPrompt(initial.prompt).includes(bridge.hint))
      const session = { ...agent.session, surface: { nodes: [], systemNodes: [] } }
      const assembly = await ctx.systemPrompt.assemble({ scope: agent, session, signal, toolStep: initial.toolStep })
      const messages = assembly.systemUpdates(false).map(update => update.message)
      const sourceText = JSON.stringify(messages)
      const compacted = compactToolPrompt({ messages, tools: assembly.tools }, bridge.hint)
      assert.equal(compacted.tools, undefined)
      assert.equal(compacted.messages.flatMap(message => message.content).filter(block => block.text === bridge.hint).length, 1)
      assert.match(JSON.stringify(compacted.messages), /On-demand docs fixture/)
      assert.equal(JSON.stringify(messages), sourceText)
      assert.equal(ctx.bail('lazy-tools/kifu', { session: agent.session }), undefined)
      const rootTree = await invoke(initial, { action: 'tree' })
      assert.equal(rootTree.failed, false, rootTree.text)
      assert.match(rootTree.text, /weather \(1\)/)
      assert.doesNotMatch(rootTree.text, /timeline_tasks|load_tools|run_code/)
      assert.match((await invoke(initial, { action: 'tree', query: 'weather' })).text, /weather\(/)
      const call = tool => ({ action: 'call', tool, arguments: {} })
      const list = await invoke(initial, { action: 'list' })
      assert.equal(list.failed, false, list.text)
      assert.match(list.text, /weather/)
      assert.doesNotMatch(list.text, /conditional_fixture|load_tools|run_code|timeline_tasks|Skills [(]/)
      assert.match((await invoke(initial, { action: 'schema', tools: ['weather'] })).text, /"name": "weather"/)
      assert.deepEqual(await invoke(initial, call('weather')), { failed: false, text: 'forecast' })
      const denied = await invoke(initial, call('blocked'))
      assert.ok(denied.failed && /fixture denied/.test(denied.text), denied.text)
      const observed = usage.snapshot()
      assert.deepEqual(observed.find(row => row.preset === 'analyst').turns, [[1, []]])
      assert.deepEqual(observed.find(row => row.preset === 'writer').turns, [[1, [['weather', 1]]]])
      assert.deepEqual(observed.filter(row => row.preset === 'writer').map(row => [row.id, row.calls]), [[mode, [['weather', 1]]]],
        'only the dispatched tool counts, excluding denied targets and nested SDK wrappers')
      if (ptc) {
        const output = await invoke(initial, { printTests: true })
        assert.equal(output.failed, false, output.text)
        assert.match(output.text, /^start\n\[80 passing test lines collapsed\]\n80 pass\n0 fail/)
        assert.ok(output.text.endsWith(']\nend\n'))
        const [row] = (await panel()).stats
        assert.equal(row.tool, 'ops_bash')
        assert.equal(row.count, 1)
        assert.ok(row.input > row.output && row.output > 0)
        const query = output.text.match(/query:"([a-f0-9]{24})"/)[1]
        assert.equal((await invoke(initial, { action: 'recall', query })).text, report + '\n')
        assert.equal((await panel()).stats[0].recalls, 1)
      }
      assert.ok(!initial.names.includes('host_deferred'), 'deferLoading tools stay out of direct schemas and the SDK')
      assert.doesNotMatch(renderPrompt(initial.prompt), /HOST DEFERRED GUIDANCE/, 'hiding a host-deferred tool also hides its guidance')
      assert.match((await invoke(initial, { action: 'list', query: 'host_deferred' })).text, /host_deferred/)
      assert.deepEqual(await invoke(initial, call('host_deferred')), { failed: false, text: 'deferred-ok' })
      assert.equal(deferredCalls, 1, 'the toolbox is the activation path for a host-deferred tool')
      assert.ok(!initial.names.includes('generate_image'))
      assert.doesNotMatch(renderPrompt(initial.prompt), /IMAGE GUIDANCE/)
      assert.deepEqual(await invoke(initial, call('generate_image')), { failed: false, text: 'image caption' })
      const listed = async name => (await panel()).tools.find(row => row.name === name)
      assert.equal((await listed('host_deferred')).mode, 'lazy')
      assert.equal((await listed('weather')).mode, 'lazy', 'our mask must not remove a deferred entry from the panel')
      assert.equal((await listed('conditional_fixture')).protected, true)
      assert.equal((await listed('conditional_fixture')).mode, 'eager')
      active.set(agent, [])
      const inactive = await listed('conditional_fixture')
      assert.equal(inactive.mode, 'unavailable')
      assert.equal(inactive.tokens, 0)
      assert.equal(inactive.deferCost, undefined)
      assert.equal((await invoke(initial, call('conditional_fixture'))).failed, true)
      const disabled = await step()
      assert.ok(!disabled.names.includes('conditional_fixture'))
      assert.doesNotMatch((await invoke(disabled, { action: 'list' })).text, /conditional_fixture/)
      active.set(agent, ['conditional_fixture'])
      assert.ok((await step()).names.includes('conditional_fixture'))
      assert.equal((await listed('conditional_fixture')).protected, true)
      assert.equal((await listed('conditional_fixture')).mode, 'eager')
      const unmask = agent.ctx.tools.restrict({ deny: ['weather'] })
      assert.equal((await listed('weather')).mode, 'unavailable', 'revocation must mark a formerly deferred tool')
      assert.equal((await invoke(initial, call('weather'))).failed, true)
      const revokedStep = await step()
      assert.ok(!revokedStep.names.includes('weather'))
      assert.doesNotMatch(renderContextSnapshot(revokedStep.prompt), /weather/)
      assert.doesNotMatch((await invoke(revokedStep, { action: 'list' })).text, /weather/)
      assert.doesNotMatch((await invoke(initial, { action: 'tree', query: 'weather' })).text, /weather/)
      await unmask()
      assert.equal((await listed('weather')).mode, 'lazy', 'restored permissions must refresh the panel')
      assert.equal(ran, 1)

      const removeLocal = agent.ctx.tools.register(fixture('mcp__docs__read'))
      assert.ok((await step()).names.includes('mcp__docs__read'))
      await removeLocal()
      assert.ok(!(await step()).names.includes('mcp__docs__read'))

      const loaded = ptc ? await invoke(initial, { loadDocs: true })
        : await invokeDirect(initial, 'mcp__docs__load_tools', { tools: ['search'] })
      assert.equal(loaded.failed, false, loaded.text)
      const loadedStep = await step()
      assert.ok(loadedStep.names.includes('mcp__docs__search'), 'tools loaded by the native MCP loader stay visible')
      const nestedLoaded = await invoke(loadedStep, call('mcp__docs__search'))
      assert.ok(nestedLoaded.failed && /directly/i.test(nestedLoaded.text), 'a loaded tool is called directly, not through toolbox')
      assert.ok(!usage.snapshot().find(row => row.preset === 'writer').calls
        .some(([name]) => name === 'mcp__docs__load_tools'), 'native loader is not counted as a work call')
      await removeLoaded?.()
      assert.ok(!(await step()).names.includes('mcp__docs__search'))

      await removeWeather()
      ctx.tools.register(fixture('weather', { description: 'Replacement', execute: async () => 'new forecast' }))
      assert.equal((await invoke(initial, call('weather'))).failed, true)
      assert.doesNotMatch((await invoke(initial, { action: 'schema', tools: ['weather'] })).text, /Replacement/)
      assert.doesNotMatch((await invoke(initial, { action: 'list' })).text, /weather|Replacement/)
      assert.deepEqual(await invoke(await step(), call('weather')), { failed: false, text: 'new forecast' })

      const restoreBox = agent.ctx.tools.restrict({ deny: ['toolbox'] })
      const noBox = await step()
      assert.ok(!noBox.names.includes('toolbox') && noBox.names.includes('weather'))
      assert.equal(ctx.bail('lazy-tools/kifu', agent), undefined)
      assert.doesNotMatch(renderPrompt(noBox.prompt), /For other capabilities use toolbox/)
      await restoreBox()

      if (!ptc) {
        // rc.3 Chat exposes only web tools. A host allow-list without toolbox
        // must suppress our guidance and release the previous presentation mask.
        const removeSearch = ctx.tools.register(fixture('web_search'))
        const removeFetch = ctx.tools.register(fixture('web_fetch'))
        const leaveChat = agent.ctx.tools.restrict({ allow: ['web_search', 'web_fetch'] })
        const chat = await step()
        assert.deepEqual(chat.names.sort(), ['web_fetch', 'web_search'])
        assert.doesNotMatch(renderPrompt(chat.prompt), /For other capabilities use toolbox/)
        assert.doesNotMatch(renderContextSnapshot(chat.prompt), /weather|toolbox/)
        await leaveChat()
        await removeSearch()
        await removeFetch()
        assert.ok((await step()).names.includes('toolbox'))
      }

      const stopRouting = ctx.tools.setHosts(switchHost())
      const hosted = await step()
      assert.match(renderPrompt(hosted.prompt), /For other capabilities use toolbox/)
      assert.ok(!hosted.names.includes('local_clock'))
      assert.deepEqual(await invoke(hosted, call('local_clock')), { failed: false, text: 'local_clock' })
      if (!ptc) {
        assert.ok(hosted.names.includes('weather'))
        assert.ok((await invoke(hosted, call('weather'))).failed)
      }
      await stopRouting()
      assert.ok(!(await step()).names.includes('weather'))
      root.emit(scopeTarget(ctx, agent), 'agent/disposed', { agent })
      assert.ok((ptc ? registry.bindings(agent) : ctx.tools.getAll(agent)).some(t => t.name === 'weather'),
        'disposing an agent must release its restriction')
      root.emit('agent/created', { agent })
      assert.ok(!(await step()).names.includes('weather'))
      if (ptc) {
        // A custom root may publish native tools alongside the program. Its
        // registrations cannot be assumed to be the SDK of that program.
        const extra = fixture('native_entry')
        const removeExtra = ctx.tools.setHosts({
          include() { return () => {} },
          get: name => name === extra.name ? extra : registry.get(name),
          getAll: () => [extra, ...registry.getAll()],
        })
        const mixed = await step()
        assert.doesNotMatch(renderPrompt(mixed.prompt), /For other capabilities use toolbox/)
        await removeExtra()
        assert.ok(!(await step()).names.includes('weather'))
      }
      // #13: verify the rendered root result, including run_code's outer policy.
      const field = '参数😀"\\'.repeat(15)
      const parameters = Object.fromEntries(Array.from({ length: 170 }, (_, i) =>
        ['field_' + i, { type: 'string', description: field }]))
      const removeLarge = ctx.tools.register(fixture('large_fixture', { parameters }))
      const removeExpand = process.env.TEST_SAVE_TOKEN_ENTRY ? undefined : ctx.tools.register(fixture('save_token_expand'))
      const querySchema = { action: 'schema', tools: ['large_fixture'] }
      const clean = (await invoke(await step(), querySchema)).text
      assert.ok(Buffer.byteLength(clean) > 33000)
      assert.equal(JSON.parse(clean).parameters.properties.field_169.description, field)
      // CI uses a content-replacing policy. An optional isolated integration run
      // can mount the unmodified save-token npm package with an in-memory store.
      const external = process.env.TEST_SAVE_TOKEN_ENTRY
      const policy = external ? root.plugin(await import(pathToFileURL(external).href)) : undefined
      await policy?.await()
      const unhook = policy ? undefined : ctx.on('tools/post-execute', async (exec, result, next) => {
        const decision = await next()
        if (exec.parent || decision.kind !== 'accept' || exec.name !== (ptc ? 'run_code' : 'toolbox')) return decision
        const text = (decision.content ?? result.content)[0]?.text
        if (text !== clean || Buffer.byteLength(text) < 1400) return decision
        spills.push(text)
        return { kind: 'accept', content: [{ type: 'text', text: '[save-token #fixture compressed]' }] }
      }, { prepend: true })
      const guarded = await step()
      const clipped = (await invoke(guarded, querySchema)).text
      const marker = clipped.match(/\[save-token #([a-z0-9]+)/)
      assert.ok(marker, clipped.slice(-160))
      assert.throws(() => JSON.parse(clipped))
      assert.equal(spills.at(-1), clean)
      assert.ok(guarded.names.includes('save_token_expand'), 'expand must be directly callable by default')
      if (policy) {
        if (ptc) assert.equal((await invoke(guarded, { expandId: marker[1] })).text, 'verified in SDK')
        else assert.equal((await invokeDirect(guarded, 'save_token_expand', { id: marker[1] })).text, clean)
      }
      let query = 'page', rebuilt = '', pages = 0
      const digest = createHash('sha256').update(clean).digest('hex')
      do {
        const result = await invoke(guarded, { ...querySchema, query })
        assert.ok(Buffer.byteLength(result.text) < 1400 && ++pages < 200)
        const page = JSON.parse(result.text)
        assert.equal(page.sha256, digest)
        assert.equal(page.offset, rebuilt.length)
        rebuilt += page.chunk
        query = page.next
        if (pages === 1) {
          const restore = agent.ctx.tools.restrict({ deny: ['large_fixture'] })
          assert.doesNotMatch((await invoke(guarded, { ...querySchema, query })).text, /"chunk"|field_/)
          await restore()
        }
      } while (query !== null)
      assert.equal(rebuilt, clean)
      console.log(mode, policy ? 'save-token' : 'fixture', Buffer.byteLength(clean), 'bytes, restored in', pages, 'pages')
      await unhook?.()
      await policy?.dispose()
      await removeLarge()
      await removeExpand?.()
      // Append synchronously so the two roots never preselect each other's tools.
      const savedName = 'new_session_' + mode
      const unregister = ctx.tools.register(fixture(savedName))
      assert.ok(!(await step()).names.includes(savedName))
      const saved = readSelection()
      writeSelection([...saved.eager, savedName], {}, {}, {}, undefined, {}, saved.presets, saved)
      assert.ok(!(await step()).names.includes(savedName))
      const fresh = { id: mode + '-new', session: { ...agent.session, id: mode + '-new',
        header: { ...agent.session.header, id: mode + '-new' } } }
      fresh.ctx = createScope(ctx, fresh).ctx
      root.emit('agent/created', { agent: fresh })
      const visible = () => (ptc ? registry.bindings(fresh) : ctx.tools.getAll(fresh)).some(t => t.name === savedName)
      assert.ok(visible())
      const release = fresh.ctx.tools.restrict({ deny: [savedName] })
      assert.ok(!visible())
      await release()
      root.emit(scopeTarget(ctx, fresh), 'agent/disposed', { agent: fresh })
      await unregister()
      await plugin.dispose()
      const restored = await step()
      assert.ok(restored.names.includes('weather'), 'unloading restores the host tool surface')
      assert.ok(!restored.names.includes('toolbox'))
      finished = true
    }).await()
    assert.equal(finished, true)
  } finally { await root.fiber.dispose() }
}

const checks = await Promise.allSettled(['native', 'ptc'].map(verify))
rmSync(testHome, { force: true, recursive: true })
for (const result of checks) if (result.status === 'rejected') console.error(result.reason)
assert.ok(checks.every(result => result.status === 'fulfilled'))
console.log('Verified native and PTC admission, tool guidance, dynamic activation, guards, revocation and unload.')
