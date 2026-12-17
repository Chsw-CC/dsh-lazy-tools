// Exercise the official rc.4 Bash definition and DSH dispatch without starting a process.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as bash from '@deepseek-ai/dsh-tool-bash'
import * as lazy from '../lib/index.js'
import { createCaller, mountTools } from './test-host.mjs'

const home = mkdtempSync(join(tmpdir(), 'lazy-bash-'))
process.env.DSH_HOME = home
const root = new Context()
const text = Array.from({ length: 150 }, (_, i) => `(pass) fixture ${i} [1.00ms]`).join('\n') + '\n150 pass, 0 fail'
const command = 'bun test'
let runs = 0
try {
  root.provide('sessionProjections', { register: async () => ({ stateOf: () => undefined }) })
  root.provide('shellEnv', { collect: () => ({}) })
  root.provide('workingDirectory', { ensure: async () => home, get: () => home })
  root.provide('shell', {
    resolve: request => request,
    async execute(request) {
      assert.equal(request.command, command)
      runs++
      return { result: async () => ({ stdout: { text, truncated: false }, stderr: { text: '', truncated: false },
        exitCode: 0, signal: null, aborted: false, timedOut: false, timeoutMs: 3000 }) }
    },
  })
  await root.plugin(SystemPrompt).await()
  await mountTools(root)
  await root.plugin(bash).await()
  await root.plugin(lazy, { skills: false, kifuTools: true }).await()
  const agent = { id: 'rc4' }
  agent.ctx = createScope(root, agent).ctx
  root.emit('agent/created', { agent })
  const call = createCaller(root, new AbortController().signal, { batch: true })
  const definition = root.get('tools').get('bash', agent)
  assert.deepEqual(definition.parameters.required, ['description', 'command'])
  assert.equal(Object.hasOwn(definition.presentCall({ command }), 'description'), false)
  assert.equal(Object.hasOwn(definition.presentCall({ command, run_in_background: true }), 'content'), false)
  for (const args of [{ command }, { command, description: 'Run the fixture tests' }]) {
    const result = await call(agent, 'bash', args)
    assert.equal(result.failed, false, result.text.slice(0, 160))
    assert.match(result.text, /150 passing test lines collapsed/)
    const query = result.text.match(/query:"([a-f0-9]{24})"/)?.[1]
    assert.ok(query)
    const recalled = await call(agent, 'toolbox', { action: 'recall', query })
    assert.equal(recalled.text.trim(), text)
  }
  for (const args of [{ command, description: ' ' }, { command: '' }, {}]) {
    assert.equal((await call(agent, 'bash', args)).failed, true)
  }
  assert.equal(runs, 2)
  console.log('Bash rc.4 schema, cards, omitted description, compression, recall and rejection passed.')
} finally {
  await root.fiber.dispose()
  rmSync(home, { recursive: true, force: true })
}
