import { test } from 'bun:test'
import assert from 'node:assert/strict'
import { compareNames, scanArchive } from '../scripts/official-tool-names.mjs'

function archive(source, offset = '0') {
  const data = Buffer.from(source)
  const entry = { size: data.length, offset }
  const tree = { files: { 'index.js': entry, 'client.js': { unpacked: true } } }
  const header = ['dsh', 'node_modules', '@deepseek-ai', 'dsh-tool-example', 'lib']
    .reduceRight((node, name) => ({ files: { [name]: node } }), tree)
  const json = Buffer.from(JSON.stringify(header))
  const buffer = Buffer.alloc(16 + 4 * Math.ceil(json.length / 4))
  buffer.writeUInt32LE(4)
  buffer.writeUInt32LE(buffer.length - 8, 4)
  buffer.writeUInt32LE(buffer.length - 12, 8)
  buffer.writeUInt32LE(json.length, 12)
  json.copy(buffer, 16)
  return new Blob([buffer, data])
}

test('inspect packed declarations without executing code or flagging every tool as core', async () => {
  const result = await scanArchive(archive([
    'throw Error("must not execute")',
    'defineTool({ name: "bash" })',
    'ctx.tools.register(defineTool({ name: "fresh_tool" }))',
    'defineTool({ name: "bash" })',
  ].join('\n')))
  assert.deepEqual(result.names, ['bash', 'fresh_tool'])
  assert.deepEqual(result.review, ['fresh_tool'])
  assert.equal(result.inspected, 1)
  assert.deepEqual(compareNames(result.names, ['bash', 'old_tool']), { added: ['fresh_tool'], removed: ['old_tool'] })
})

test('broken or unknown archives cannot appear as successful empty audits', async () => {
  await assert.rejects(scanArchive(new Blob(['short'])), /truncated/)
  await assert.rejects(scanArchive(archive('defineTool({ name: "read" })', '9999')), /truncated/)
  await assert.rejects(scanArchive(archive('export const empty = true')), /No static/)
  assert.throws(() => compareNames([], {}), /names array/)
})

test('modules that register through a tools registry variable are not skipped', async () => {
  // Deliberately NO defineTool/.tools.register spelling in this module: the old
  // prefilter skipped such sources before the shared extractor could see them.
  const result = await scanArchive(archive([
    'const registry = ctx.get("tools")',
    'registry.register({ name: "fresh_tool", parameters: {}, execute() {} })',
  ].join('\n')))
  assert.deepEqual(result.names, ['fresh_tool'])
  assert.deepEqual(result.review, ['fresh_tool'])
  assert.deepEqual(compareNames(result.names, []), { added: ['fresh_tool'], removed: [] })
})
