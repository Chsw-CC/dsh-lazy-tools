import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'bun:test'
import { createPersistStore } from '../compact/src/rooms/kifu-persist.mjs'
import { addUserNodeId, createGraph } from '../compact/test/graph-fixtures.mjs'

test('an engine holding a stale graph cannot replace a baseline committed by another instance', () => {
  const root = mkdtempSync(join(tmpdir(), 'kifu-conflict-'))
  try {
    const first = createPersistStore({ root })
    const graph = createGraph({ sessionId: 's1' })
    addUserNodeId(graph, { seq: 1, text: 'first' })
    assert.equal(first.flush({ id: 's1', cwd: '' }, graph, { tree: true }).ok, true)

    const stale = createPersistStore({ root })
    const staleGraph = stale.load({ id: 's1', cwd: '' }).graph
    addUserNodeId(graph, { seq: 2, text: 'newer' })
    assert.equal(first.flush({ id: 's1', cwd: '' }, graph, { tree: true, full: true }).ok, true)

    const refused = stale.flush({ id: 's1', cwd: '' }, staleGraph, { tree: true, full: true })
    assert.equal(refused.ok, false)
    assert.match(String(refused.error), /其他实例/)
    assert.equal(refused.baselineReplaced, false)
    assert.equal(Object.keys(createPersistStore({ root }).load({ id: 's1', cwd: '' }).graph.nodes).length, 2)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
