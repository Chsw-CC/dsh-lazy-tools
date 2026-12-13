// Run outside the mocked unit suite against DSH's actual execution pipeline.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { ToolsService, defineTool } from '@deepseek-ai/dsh-tools'
import { ToolExecutionPipeline, ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import * as nativeRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as lazy from '../lib/index.js'

process.env.DSH_HOME = join(tmpdir(), 'lazy-compression-' + randomUUID())
const root = new Context()
const signal = new AbortController().signal
const raw = Array.from({ length: 150 }, (_, i) => '(pass) formats the fixture ' + i + ' [1.24ms]').join('\r\n')
  + '\r\nFAIL billing.test.ts:7\r\nExpected 2, received 3\r\n149 pass, 1 fail\r\n[exit code: 1]'
let done = false

async function verify(ctx) {
  const pipeline = new ToolExecutionPipeline(ctx, {
    get: (name, scope, toolStep) => {
      const entry = ctx.tools.get(name, scope)
      return entry !== undefined && (toolStep?.declares(entry) ?? true) ? entry : undefined
    },
  })
  let sequence = 0, count = 0
  const register = name => ctx.tools.register(defineTool({
    name, description: 'Print test output', parameters: { command: { type: 'string', required: true } },
    output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
    execute: async () => { count++; return raw },
  }))
  register('bash')
  const header = '[cwd: resolvedFrom="package"; cwdSource="explicit"]\n[stderr]\n'
  const shellResult = { kind: 'foreground', status: 'failed', stdout: { text: '' }, stderr: { text: raw }, exitCode: 1 }
  ctx.tools.register(defineTool({
    name: 'ops_bash', description: 'Return foreground output', parameters: { command: { type: 'string', required: true } },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: {} },
      render: (_, value) => [{ type: 'text', text: header + value.stderr.text }],
    },
    execute: async () => shellResult,
  }))
  const remove = register('run_tests')
  function scoped(id) {
    const agent = { id }
    agent.ctx = createScope(ctx, agent).ctx
    root.emit('agent/created', { agent })
    return agent
  }
  const first = scoped('first'), second = scoped('second')
  async function call(agent, name, args, parent) {
    const toolStep = ToolStep.capture(ctx.tools, agent)
    const step = await pipeline.prepare({ callId: 'compression-' + ++sequence, agent, name, arguments: args, signal, toolStep, parent })
    const outcome = step.kind === 'dispatch' ? await pipeline.dispatch(step.exec) : step
    const result = await pipeline.complete(step.exec, outcome)
    return { failed: result.isError, text: result.content.map(c => c.text).join(''), value: result.value }
  }
  const shellArgs = { command: 'bun test' }
  const recall = (agent, query) => call(agent, 'toolbox', { action: 'recall', query })
  function checkSummary(result) {
    assert.equal(result.failed, false, result.text.slice(0, 120))
    assert.match(result.text, /150 passing test lines collapsed/)
    assert.match(result.text, /FAIL billing.test.ts:7\nExpected 2, received 3/)
    assert.match(result.text, /\[exit code: 1\]/)
    assert.equal(result.text.split('[lazy-tools:').length, 2)
    return result.text.match(/query:"([a-f0-9]{24})"/)[1]
  }
  const direct = await call(first, 'bash', shellArgs)
  assert.equal(direct.value, raw)
  const id = checkSummary(direct)
  assert.equal((await recall(first, id)).text, raw)
  assert.equal((await recall(second, id)).failed, true)
  assert.equal(count, 1, 'recall must not re-execute the command')
  const ops = await call(first, 'ops_bash', shellArgs)
  const opsId = checkSummary(ops)
  assert.ok(ops.text.startsWith(header))
  assert.deepEqual(ops.value, shellResult)
  assert.equal((await recall(first, opsId)).text, header + raw)
  const delegated = { action: 'call', tool: 'run_tests', arguments: shellArgs }
  const lazyResult = await call(first, 'toolbox', delegated)
  const other = checkSummary(lazyResult)
  assert.equal(lazyResult.value.text, raw)
  assert.equal((await recall(first, other)).text, raw)
  const program = await call(first, 'toolbox', delegated, { token: 'program', host: undefined })
  assert.equal(program.text, raw)
  assert.equal(program.value.text, raw)
  const nested = await call(first, 'bash', shellArgs, { token: 'parent', host: undefined })
  assert.equal(nested.text, raw)
  assert.equal((await call(first, 'bash', { command: 'bun test --reporter=json' })).text, raw)
  const unhook = ctx.on('tools/post-execute', (exec, _result, next) => exec.name === 'bash'
    ? { kind: 'accept', content: [{ type: 'text', text: 'redacted' }] } : next())
  assert.equal((await call(first, 'bash', shellArgs)).text, 'redacted')
  unhook()
  first.ctx.tools.restrict({ deny: ['bash'] })
  assert.equal((await recall(first, id)).failed, true, 'revoked access invalidates recall')
  remove()
  register('run_tests')
  assert.equal((await recall(first, other)).failed, true, 'registering a new implementation invalidates recall')
  done = true
  console.log('DSH compression passed direct, deferred, nested, redaction, recall and access checks.', raw.length, '→', direct.text.length, 'chars')
}

try {
  root.provide('sessionProjections', { register: async () => ({ stateOf: () => undefined }) })
  await root.plugin(SystemPrompt).await()
  await root.plugin(ToolsService).await()
  await root.plugin(nativeRegistry).await()
  await root.plugin(lazy, { eager: ['bash', 'ops_bash'], skills: false }).await()
  await root.inject(['tools', 'systemPrompt'], verify).await()
  assert.equal(done, true)
} finally { await root.fiber.dispose() }
