// Exercise the real DSH PTC SDK renderer and the SystemPrompt waterfall.
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { renderToolsSdk } from '@deepseek-ai/dsh-tool-registry-ptc'
import { foldToolOutputMap, installPtcSlim } from '../lib/ptc-slim.js'

const tools = [
  {
    name: 'bash',
    description: 'Run a shell command with {braces} and `ticks`.',
    parameters: {
      type: 'object',
      properties: { command: { type: 'string' }, description: { type: 'string' } },
      required: ['command'],
    },
    output: {
      type: 'object',
      additionalProperties: false,
      properties: {
        exitCode: { type: 'integer' },
        stdout: { type: 'string' },
        stderr: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      },
      required: ['exitCode'],
    },
  },
  {
    name: 'my-mcp.tool',
    description: 'Exotic // not a comment.',
    parameters: { type: 'object', properties: {} },
    output: { type: 'array', items: { type: 'string' } },
  },
  {
    name: 'read_image',
    description: 'An image result.',
    parameters: { type: 'object', properties: {} },
    output: { type: 'string' },
  },
]

const sdk = renderToolsSdk(tools)
const hasOutputMap = sdk.includes('interface ToolOutputMap {')
const folded = foldToolOutputMap(sdk)
if (hasOutputMap) {
  assert.equal(folded.changed, true)
  assert.ok(folded.savedChars > 0)
  assert.equal(folded.text.includes('interface ToolOutputMap'), false)
  assert.equal(folded.text.includes('type ToolOutputMap = { [K in keyof ToolArgsMap]: unknown };'), true)
  assert.equal(folded.text.includes('interface ToolArgsMap {'), true)
  assert.equal(folded.text.includes('declare class Image {'), true)
  assert.equal(folded.text.includes('type ToolName = keyof ToolOutputMap'), true)
  assert.equal(folded.text.startsWith(sdk.slice(0, sdk.indexOf('interface ToolOutputMap'))), true)
  assert.equal(foldToolOutputMap(folded.text).changed, false)
} else {
  // DSH 0.4+ renders concise per-tool signatures (Promise<unknown> etc.) and no
  // ToolOutputMap interface, so folding must be a safe no-op.
  assert.equal(folded.changed, false)
  assert.equal(folded.text, sdk)
  assert.equal(folded.beforeChars, sdk.length)
  assert.equal(folded.afterChars, sdk.length)
  assert.equal(folded.savedChars, 0)
}

async function boot(mode) {
  const ctx = new Context()
  try {
    ctx.provide('sessionProjections', { register: async () => ({ stateOf: () => undefined }) })
    await ctx.plugin(SystemPrompt, {}).await()
    ctx.systemPrompt.section({ name: 'tools:sdk', order: 5000, interpolate: false, text: sdk })
    await ctx.plugin({ name: 'ptc-slim-check', inject: ['systemPrompt'], apply(child) { installPtcSlim(child, mode) } }).await()
    return ctx
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }
}

const on = await boot('on')
const dry = await boot('dry')
const off = await boot('off')
try {
  const text = async ctx => (await ctx.systemPrompt.assemble({})).sections.find(row => row.name === 'tools:sdk')?.text ?? ''
  assert.equal(await text(on), hasOutputMap ? folded.text : sdk)
  assert.equal(await text(dry), sdk)
  assert.equal(await text(off), sdk)
} finally {
  for (const ctx of [on, dry, off]) await ctx.fiber.dispose()
}

const complete = new Context()
try {
  complete.provide('sessionProjections', { register: async () => ({ stateOf: () => undefined }) })
  await complete.plugin(SystemPrompt, {}).await()
  complete.systemPrompt.section({ name: 'tools:sdk', order: 5000, interpolate: false, text: sdk })
  complete.systemPrompt.section({ name: 'persona', order: 0, text: 'Complete persona only.', complete: true })
  await complete.plugin({ name: 'ptc-slim-check-complete', inject: ['systemPrompt'], apply(child) { installPtcSlim(child, 'on') } }).await()
  const assembly = await complete.systemPrompt.assemble({})
  assert.deepEqual(assembly.sections.map(row => row.name), ['persona'])
  assert.equal(assembly.sections[0].text, 'Complete persona only.')
} finally {
  await complete.fiber.dispose()
}

console.log(hasOutputMap
  ? `Verified PTC tools:sdk folding through the host waterfall: ${sdk.length} -> ${folded.text.length} chars; dry/off unchanged; complete persona untouched.`
  : `DSH renders compact tools:sdk without ToolOutputMap; ptcSlim is a safe no-op (${sdk.length} chars), dry/off/on unchanged; complete persona untouched.`)
