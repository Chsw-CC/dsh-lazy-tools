// Exercise actual Cordis scopes, prompt assembly, admission, and nested dispatch.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { createScope, scopeTarget } from '@deepseek-ai/dsh-scope'
import SystemPrompt, { renderContextSnapshot, renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import { ToolsService, defineTool, projectToolSchema } from '@deepseek-ai/dsh-tools'
import { ToolExecutionPipeline } from '@deepseek-ai/dsh-tools/pipeline'
import * as lazy from '../lib/index.js'

process.env.DSH_HOME = join(tmpdir(), 'lazy-tools-discovery-' + randomUUID())
const root = new Context()
const signal = new AbortController().signal
let completed = false

async function verify(ctx) {
  ctx.tools.setExecutor({ describe: definitions => ({ schemas: definitions.map(def => projectToolSchema(def, true)) }) })
  const pipeline = new ToolExecutionPipeline(ctx)
  const seen = []
  let active = false, sequence = 0
  function register(name, options) {
    return ctx.tools.register(defineTool({
      name, description: 'For the local fixture only.', parameters: { city: { type: 'string', required: true } },
      output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
      execute: async ({ city }, exec) => {
        seen.push({ agent: exec.agent.id, name, nested: exec.parent !== undefined })
        return 'fixture ' + city
      },
    }), options)
  }
  const drop = register('weather')
  register('gate_check', { when: () => active })
  register('guarded_tool')
  register('pre_denied')
  let dropOld = register('replace_in_guard')
  ctx.tools.guard(exec => {
    if (exec.name === 'replace_in_guard' && dropOld) {
      dropOld()
      dropOld = undefined
      register('replace_in_guard')
    }
  })
  ctx.tools.guard(exec => exec.name === 'guarded_tool' ? 'declined by a guard' : undefined)

  function agentFor(id) {
    const agent = { id }
    agent.ctx = createScope(ctx, agent).ctx
    agent.ctx.tools.restrict({ deny: ['pre_denied'] })
    root.emit('agent/created', { agent })
    return agent
  }
  async function step(agent, text, turn = 1) {
    const messages = text ? [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] }] : []
    await ctx.waterfall(scopeTarget(ctx, agent), 'agent/pre-step', { agent, turn, step: 1, messages, signal },
      () => Promise.resolve({ kind: 'continue', messages }))
    const toolSet = await ctx.tools.resolve({ agent, signal })
    try {
      const prompt = await ctx.systemPrompt.assemble({ scope: agent, signal, toolSet })
      return { hint: renderContextSnapshot(prompt), prefix: renderPrompt(prompt), tools: prompt.tools.map(t => t.name).sort() }
    } finally { toolSet.dispose() }
  }
  async function call(agent, args) {
    const toolSet = await ctx.tools.resolve({ agent, signal })
    try {
      const prep = await pipeline.prepare({ callId: 'test-' + ++sequence, agent, name: 'toolbox', arguments: args, signal, toolSet })
      const outcome = prep.kind === 'dispatch' ? await pipeline.dispatch(prep.exec) : prep
      const result = await pipeline.complete(prep.exec, outcome)
      return { failed: !!result.isError, text: result.content?.map(c => c.text).join('') || result.error?.message || '' }
    } finally { toolSet.dispose() }
  }
  const first = agentFor('first'), second = agentFor('second')
  const request = await step(first, '请帮我查北京天气')
  assert.deepEqual(request.tools, ['toolbox'])
  assert.match(request.hint, /weather\(city:str\)/)
  assert.doesNotMatch(request.hint, /北京|pre_denied|gate_check/)
  assert.equal((await step(first)).hint, request.hint)
  assert.equal((await step(second, '你好')).hint, '')
  assert.deepEqual(seen, [])
  const lookup = await call(first, { action: 'list', query: '天气' })
  assert.match(lookup.text, /weather\(city:str\)/)
  const args = tool => ({ action: 'call', tool, arguments: { city: 'Beijing' } })
  const replaced = await call(first, args('replace_in_guard'))
  assert.equal(replaced.failed, true, 'a different implementation must require a fresh call')
  await step(first, 'guarded_tool')
  const denied = await call(first, args('guarded_tool'))
  assert.ok(denied.failed && /declined by a guard/.test(denied.text), denied.text)
  assert.doesNotMatch(denied.text, /Parameters of|retry/i)
  assert.equal((await step(first)).hint, '', 'never suggest repeating a denial')
  for (const name of ['pre_denied', 'gate_check']) {
    assert.ok((await call(first, args(name))).failed, name)
    assert.doesNotMatch((await call(first, { action: 'list' })).text, new RegExp(name))
  }
  await step(first, '天气')
  const invalid = await call(first, { ...args('weather'), arguments: {} })
  assert.ok(invalid.failed && /Parameters of weather/.test(invalid.text), invalid.text)
  assert.deepEqual(seen, [])
  assert.deepEqual(await call(first, args('weather')), { failed: false, text: 'fixture Beijing' })
  assert.deepEqual(seen, [{ agent: 'first', name: 'weather', nested: true }])
  assert.equal((await step(first)).hint, '', 'a successful action needs no repeated suggestion')
  active = true
  const updated = await step(first, '你好', 2)
  assert.equal(updated.hint, '')
  assert.equal(updated.prefix, request.prefix)
  assert.deepEqual(updated.tools, ['gate_check', 'toolbox'])
  assert.ok((await call(first, args('gate_check'))).failed, 'an active direct tool must be used directly')
  const undo = first.ctx.tools.restrict({ deny: ['weather'] })
  assert.ok((await call(first, args('weather'))).failed, 'a late host restriction must take precedence')
  assert.doesNotMatch((await step(first, '天气', 3)).hint, /weather/)
  assert.doesNotMatch((await call(first, { action: 'list' })).text, /weather/)
  await undo()
  assert.match((await step(first, '天气', 4)).hint, /weather/)
  assert.equal((await call(first, args('weather'))).failed, false)
  const dropLate = register('late_forecast')
  assert.match((await step(first, 'late_forecast', 5)).hint, /late_forecast/)
  assert.match((await call(first, { action: 'list', query: 'late_forecast' })).text, /late_forecast/)
  await dropLate()
  assert.ok((await call(first, args('late_forecast'))).failed)
  await drop()
  assert.ok((await call(first, args('weather'))).failed)
  assert.equal(seen.length, 2, 'only two explicitly authorized calls reach the body')
  completed = true
  console.log('Verified contextual discovery, stable schemas, policy changes, guards, validation and exact dispatch.')
}

try {
  await root.plugin(SystemPrompt).await()
  await root.plugin(ToolsService).await()
  await root.plugin(lazy, { eager: false, autoEager: false, skills: false }).await()
  await root.inject(['tools', 'systemPrompt'], verify).await()
  assert.equal(completed, true)
} finally { await root.fiber.dispose() }
