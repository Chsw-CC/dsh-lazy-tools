// Exercise the plugin's actual pre-step and list paths with a deterministic registry.
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { apply } from '../lib/index.js'

async function measure(count, tools, rounds, install) {
  const registry = Array.from({ length: tools }, (_, i) => ({
    name: 'fixture_' + i, description: 'Look up record ' + i,
    parameters: { query: { type: 'string', required: true }, limit: { type: 'number' } },
  }))
  let scoped = 0, global = 0, installs = 0, toolbox
  const handlers = new Map()
  install({
    on: (name, fn) => handlers.set(name, fn),
    get: () => undefined, systemPrompt: { section() {} },
    tools: {
      register(entry) { toolbox = entry; registry.push(entry) },
      getAll(agent) {
        if (!agent) { global++; return registry }
        scoped++
        return registry.filter(entry => entry.name !== agent.hidden)
      },
      get: name => registry.find(entry => entry.name === name),
    },
  }, { skills: false, toolHints: false, compressOutputs: false })
  const agents = Array.from({ length: count }, (_, i) => ({
    id: 'agent-' + i, hidden: 'fixture_' + i,
    ctx: { tools: { restrict() { installs++; return () => {} } } },
  }))
  const step = () => Promise.all(agents.map(agent => handlers.get('agent/pre-step')(
    { agent, turn: 1 }, async () => ({ kind: 'enter' }))))
  const list = () => Promise.all(agents.map(agent => toolbox.execute({ action: 'list' }, { agent })))
  const times = { refresh: [], list: [], repeat: [], warm: [] }
  async function sample(key, fn) {
    const start = performance.now()
    const result = await fn()
    times[key].push(performance.now() - start)
    return result
  }
  await step()
  await list()
  scoped = global = installs = 0
  for (let i = 0; i < rounds; i++) {
    handlers.get('tools/change')()
    await sample('refresh', step)
    const results = await sample('list', list)
    const repeated = await sample('repeat', list)
    results.forEach((r, j) => {
      assert.equal(repeated[j].text, r.text)
      assert.ok(r.ok && r.text.includes('fixture_'))
      assert.doesNotMatch(r.text, new RegExp('\\b' + agents[j].hidden + '\\b'))
    })
    await sample('warm', step)
  }
  assert.equal(global, rounds)
  assert.equal(scoped, count * rounds)
  assert.equal(installs, scoped)
  const stats = { agents: count, tools, rounds, global, scoped, installs }
  for (const [key, samples] of Object.entries(times)) {
    samples.sort((a, b) => a - b)
    for (const p of [50, 95]) stats[key + 'P' + p + 'Ms'] = +samples[Math.ceil(rounds * p / 100) - 1].toFixed(3)
  }
  return stats
}

export async function benchmark(rounds = 30, install = apply) {
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = join(tmpdir(), 'lazy-bench-' + randomUUID())
  try {
    const rows = []
    for (const count of [1, 10, 16]) rows.push(await measure(count, 200, rounds, install))
    return rows
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.table(await benchmark())
