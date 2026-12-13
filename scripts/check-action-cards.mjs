// Run in its own process so Bun's unit-test mocks cannot replace DSH services.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import { ToolsService, defineTool } from '@deepseek-ai/dsh-tools'
import { ToolExecutionPipeline, ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import * as nativeRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ActionCards from '@deepseek-ai/dsh-action-cards'
import * as skill from '@deepseek-ai/dsh-tool-skill'
import * as lazy from '../lib/index.js'

process.env.DSH_HOME = join(tmpdir(), 'lazy-tools-cards-' + randomUUID())
const root = new Context()
const agents = new Map()
const signal = new AbortController().signal
const fixture = {
  name: 'demo-action', provider: 'demo', description: 'Fixture skill',
  invocation: { modelInvocable: true, userInvocable: true },
}
const state = { queued: 0, pendingStatus: {}, view: { proposals: {}, decisions: {} } }
let turn = 1
let sequence = 0

// Keep storage, skill content and agent boundaries local. The registry, pipeline,
// skill tool, activation predicate and card handlers are the shipped implementations.
root.provide('systemPrompt', { tools() {}, section() {} })
root.provide('remoteAccess', {})
root.provide('agents', { get: id => agents.get(id), turnBoundaryOf: () => ({ lastTurn: turn }) })
root.provide('workingDirectory', { host: () => undefined, ensure: async () => process.cwd() })
root.provide('sessionProjections', { register: async () => ({ stateOf: () => state }) })
root.provide('skills', {
  list: async () => [fixture],
  get: async name => name === fixture.name ? { ...fixture, content: 'Offer one demo card.' } : undefined,
})

let loader
async function verify(ctx) {
  const unregister = ctx.actionCards.register({
    action: 'demo', skill: fixture.name, invitation: 'Try a demo', verbs: [],
    details: z.object({ source: z.literal('fixture') }),
    act: async () => assert.fail('The fixture must never perform user actions'),
  })
  ctx.tools.register(defineTool({
    name: 'ordinary', description: 'Can be deferred.', parameters: {},
    output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
    execute: async () => 'deferred ok',
  }))
  const pipeline = new ToolExecutionPipeline(ctx, {
    get: (name, scope, toolStep) => {
      const entry = ctx.tools.get(name, scope)
      return entry !== undefined && (toolStep?.declares(entry) ?? true) ? entry : undefined
    },
  })
  function makeAgent(id, origin = 'root') {
    const agent = { id, session: { header: { origin } } }
    agents.set(id, agent)
    agent.ctx = createScope(ctx, agent).ctx
    root.emit('agent/created', { agent })
    return agent
  }
  async function names(agent) {
    return ctx.tools.getAll(agent).map(tool => tool.name).sort()
  }
  async function call(agent, name, args) {
    const toolStep = ToolStep.capture(ctx.tools, agent)
    const prep = await pipeline.prepare({ callId: 'case-' + ++sequence, agent, name, arguments: args, signal, toolStep })
    const outcome = prep.kind === 'dispatch' ? await pipeline.dispatch(prep.exec) : prep
    const result = await pipeline.complete(prep.exec, outcome)
    return { failed: !!result.isError, text: result.content?.map(c => c.text).join('') || result.error?.message || '' }
  }
  const main = makeAgent('main')
  const other = makeAgent('other')
  const child = makeAgent('child', 'subagent')
  const before = ['skill', 'toolbox']
  assert.deepEqual(await names(main), before)
  const listing = await call(main, 'toolbox', { action: 'list' })
  assert.equal(listing.failed, false, listing.text)
  assert.match(listing.text, /ordinary/)
  assert.doesNotMatch(listing.text, /propose_action|demo-action/)
  const indirect = await call(main, 'toolbox', { action: 'skill', skill: fixture.name })
  assert.ok(indirect.failed && /native.*skill/i.test(indirect.text), indirect.text)
  assert.deepEqual(await names(main), before)
  const normal = await call(main, 'toolbox', { action: 'call', tool: 'ordinary', arguments: {} })
  assert.equal(normal.text, 'deferred ok')

  const loaded = await call(main, 'skill', { name: fixture.name })
  assert.equal(loaded.failed, false, loaded.text)
  // 0.3 moved card proposals out of dsh-action-cards; the card tool exists only
  // while the host still ships it. The skill boundary is what this plugin owns.
  const cardTool = (await names(main)).includes('propose_action')
  if (cardTool) assert.deepEqual(await names(main), ['propose_action', ...before])
  else assert.deepEqual(await names(main), before)
  assert.deepEqual(await names(other), before)
  const childLoad = await call(child, 'skill', { name: fixture.name })
  assert.equal(childLoad.failed, false, childLoad.text)
  assert.deepEqual(await names(child), before)

  if (cardTool) {
    const args = { action: 'demo', title: 'Demo', brief: 'Isolated test', details: { source: 'fixture' } }
    const wrapped = await call(main, 'toolbox', { action: 'call', tool: 'propose_action', arguments: args })
    assert.ok(wrapped.failed && /direct/i.test(wrapped.text), wrapped.text)
    const invalid = await call(main, 'propose_action', { ...args, details: {} })
    assert.equal(invalid.failed, true, 'DSH should reject invalid card details')
    const accepted = await call(main, 'propose_action', args)
    assert.equal(accepted.failed, false, accepted.text)
    const duplicate = await call(main, 'propose_action', args)
    assert.ok(duplicate.failed && /one card per turn/i.test(duplicate.text), duplicate.text)
    turn++
    const stale = await call(main, 'propose_action', args)
    assert.ok(stale.failed && /load skill/i.test(stale.text), stale.text)
  }
  await loader.dispose()
  const fallback = makeAgent('fallback')
  assert.deepEqual(await names(fallback), ['toolbox'])
  const body = await call(fallback, 'toolbox', { action: 'skill', skill: fixture.name })
  assert.equal(body.failed, false, body.text)
  assert.match(body.text, /Offer one demo card/)
  assert.deepEqual(await names(fallback), ['toolbox'], 'a fallback read cannot activate a card')
  await unregister()
  assert.deepEqual(await names(main), ['toolbox'])
  console.log('DSH skill boundary passed activation, isolation, fallback and unload' + (cardTool ? ', plus card activation and turn checks.' : '; this host ships no card tool.'))
}

try {
  await root.plugin(ToolsService).await()
  await root.plugin(nativeRegistry).await()
  await root.plugin(ActionCards).await()
  loader = await root.plugin(skill).await()
  await root.plugin(lazy, { eager: false, autoEager: false }).await()
  await root.inject(['tools', 'actionCards'], verify).await()
  assert.ok(sequence > 0, 'the host never ran the integration checks')
} finally {
  await root.fiber.dispose()
}
