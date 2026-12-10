import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { declaredToolNames, resolveToolOwners, clearOwnershipCache } from '../lib/ownership.js'

test('only literal declarations are attributed and comments are ignored', () => {
  const code = [
    "// ctx.tools.register(defineTool({ name: 'commented' }))",
    "/* ctx.tools.register(defineTool({ name: 'blocked' })) */",
    "const example = \"defineTool({ name: 'quoted_tool' })\"",
    "const sample = `defineTool({ name: 'template_tool' })`",
    "ctx.tools.register(defineTool({ name: 'search_web' }))",
    "defineTool2({ name: \"search_news\" })",
    "defineTool({ name: DYNAMIC_NAME })",
  ].join('\n')
  assert.deepEqual([...declaredToolNames(code)].sort(), ['search_news', 'search_web'])
})

test('collisions stay ambiguous; manual attribution and MCP server names are preserved', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-ownership-'))
  try {
    for (const [name, code] of [
      ['plugin-a', "defineTool({ name: 'one' }); defineTool({ name: 'shared' }); const raw = {name:'raw_tool'}; ctx.tools.register(raw)"],
      ['plugin-b', "defineTool({ name: 'two' }); defineTool({ name: 'shared' })"],
    ]) {
      const dir = join(root, 'node_modules', name)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'index.js'), code)
    }
    const index = new Map(['one', 'two', 'shared', 'raw_tool', 'unmapped', 'mcp__rea__analyze'].map(name => [name, {}]))
    const plugins = [{ module: 'plugin-a', title: 'Plugin A' }, { module: 'plugin-b', title: 'Plugin B' }]
    clearOwnershipCache()
    const owners = resolveToolOwners(index, plugins, root, { shared: 'plugin-b' })
    assert.equal(owners.get('one').module, 'plugin-a')
    assert.equal(owners.get('one').evidence, 'source')
    assert.equal(owners.get('raw_tool').module, 'plugin-a')
    assert.equal(owners.get('shared').module, 'plugin-b')
    assert.equal(owners.get('shared').evidence, 'manual')
    assert.equal(owners.get('unmapped').kind, 'unknown')
    assert.equal(owners.get('mcp__rea__analyze').server, 'rea')
    assert.equal(resolveToolOwners(index, plugins, root).get('shared').kind, 'ambiguous')
  } finally { clearOwnershipCache(); rmSync(root, { recursive: true, force: true }) }
})
