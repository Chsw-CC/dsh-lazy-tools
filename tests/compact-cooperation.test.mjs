import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { MAX_RECALL_REFS, recallFooter } from '../lib/compression.js'
import {
  LAZY_RECALL_MAX_REFS,
  extractLazyRecallRecords,
  renderLazyRecallBlock,
  appendLazyRecallBlock,
} from '../compact/src/rooms/lazy-recall.mjs'

const id = n => n.toString(16).padStart(24, '0')
const line = (n, nested = false) => recallFooter({
  sourceName: 'ops_bash', kind: 'command', toolName: 'toolbox', id: id(n), nested,
})

test('compaction parser accepts the exact footer emitted by lazy-tools', () => {
  const direct = line(1)
  const nested = line(2, true)
  const extracted = extractLazyRecallRecords([
    { role: 'tool', content: [{ type: 'text', text: `condensed summary\n${direct}` }] },
    { role: 'tool', content: [{ type: 'text', text: `${nested}\n` }] },
  ])
  assert.equal(extracted.records.length, 2)
  assert.equal(extracted.records[0].line, direct)
  assert.equal(extracted.records[0].sourceName, 'ops_bash')
  assert.equal(extracted.records[0].kind, 'command')
  assert.equal(extracted.records[0].queryId, id(1))
  assert.equal(extracted.records[1].line, nested)
  assert.equal(extracted.records[1].queryId, id(2))
})

test('both plugins share the same per-agent recall bound and keep the newest references', () => {
  assert.equal(LAZY_RECALL_MAX_REFS, MAX_RECALL_REFS)
  const messages = Array.from({ length: MAX_RECALL_REFS + 3 }, (_, i) => ({ content: line(i + 1) }))
  const extracted = extractLazyRecallRecords(messages)
  assert.equal(extracted.records.length, MAX_RECALL_REFS)
  assert.equal(extracted.omitted, 3)
  assert.equal(extracted.records.at(-1).queryId, id(MAX_RECALL_REFS + 3))
  const block = renderLazyRecallBlock(extracted)
  assert.ok(block.includes(`- ${line(MAX_RECALL_REFS + 3)}`))
  assert.ok(block.includes('另有 3 条'))
})

test('summary append is mechanical, deduplicated and a no-op without lazy footers', () => {
  const extracted = extractLazyRecallRecords([{ content: line(9) }])
  assert.equal(appendLazyRecallBlock('plain summary', { records: [], omitted: 0 }), 'plain summary')
  const appended = appendLazyRecallBlock('plain summary', extracted)
  assert.ok(appended.startsWith('plain summary\n\n## lazy-tools'))
  assert.ok(appended.includes(`- ${line(9)}`))
  assert.equal(renderLazyRecallBlock(extracted, appended), '')
})
