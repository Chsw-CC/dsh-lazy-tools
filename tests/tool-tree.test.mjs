import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { browseTree } from '../lib/tool-tree.js'
import { estimateTokens } from '../lib/catalog.js'

const options = { summaryChars: 96, catalogTokenBudget: 120 }
const tools = Array.from({ length: 120 }, (_, i) => ({ name: `mcp__docs__lookup${i}` }))
const project = row => ({ ...row, description: '检索文档标题和摘要', signature: 'title:str' })

test('tree pages cover the entire live group without projecting the root or unrelated rows', () => {
  const all = [...tools, { name: 'mcp__other__hidden' }]
  const root = browseTree(all, '', options, () => assert.fail('projected at root'))
  assert.match(root, /mcp__docs__\* \(120\)/)
  const seen = []
  let query = 'mcp__docs__*'
  for (let page = 0; page < tools.length && query; page++) {
    const text = browseTree(all, query, options, row => {
      assert.match(row.name, /^mcp__docs__/)
      return project(row)
    })
    assert.ok(estimateTokens(text) <= options.catalogTokenBudget)
    seen.push(...text.match(/mcp__docs__lookup\d+/g))
    const cursor = text.match(/Next query: (.+)$/)?.[1]
    query = cursor && JSON.parse(cursor)
  }
  assert.deepEqual(seen.sort(), tools.map(row => row.name).sort())
})

test('oversized tree names cannot overrun the first page or silently advance its cursor', () => {
  const rows = ['a', 'b'].map(letter => ({ name: 'mcp__docs__' + letter.repeat(100) }))
  for (const query of ['mcp__docs__*', 'mcp__docs__*#1']) {
    for (const catalogTokenBudget of [1, 5, 32]) {
      const text = browseTree(rows, query, { ...options, catalogTokenBudget }, project)
      assert.ok(estimateTokens(text) <= catalogTokenBudget)
      assert.doesNotMatch(text, /Next query/)
      if (catalogTokenBudget === 32) assert.match(text, /catalogTokenBudget/)
    }
    assert.ok(browseTree(rows, query, options, project).includes(rows[query.endsWith('#1') ? 1 : 0].name))
  }
})

test('tree cursors carry no authority and reject invalid offsets', () => {
  const text = browseTree(tools, 'mcp__docs__*', options, project)
  const cursor = JSON.parse(text.match(/Next query: (.+)$/)[1])
  assert.match(browseTree([], cursor, options, project), /^\(none\)/)
  for (const query of ['#-1', '#9007199254740992', '#1#2', 3]) {
    assert.throws(() => browseTree(tools, query, options, project), /Use a group/)
  }
})
