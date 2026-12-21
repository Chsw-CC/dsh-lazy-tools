import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { declaredToolNames, resolveToolOwners, scanToolOwnership, clearOwnershipCache } from '../lib/ownership.js'

test('tool declarations can use a unique constant name and ignore quoted code', () => {
  const code = [
    "// ctx.tools.register(defineTool({ name: 'commented' }))",
    "/* ctx.tools.register(defineTool({ name: 'blocked' })) */",
    "const example = \"defineTool({ name: 'quoted_tool' })\"",
    "const sample = `defineTool({ name: 'template_tool' })`",
    "ctx.tools.register(defineTool({ name: 'search_web' }))",
    "defineTool2({ name: \"search_news\" })",
    "defineTool({ name: DYNAMIC_NAME })",
    "const STATIC_NAME = 'static_tool'; defineTool({ name: STATIC_NAME })",
    "let MUTABLE_NAME = 'mutable_tool'; defineTool({ name: MUTABLE_NAME })",
    "const SHADOWED = 'outer_tool'; function options() { const SHADOWED = 'inner_tool'; return defineTool({ name: SHADOWED }) }",
  ].join('\n')
  assert.deepEqual([...declaredToolNames(code)].sort(), ['search_news', 'search_web', 'static_tool'])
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

test('matches only live declarations, computed tool names and bundle servers', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-live-ownership-'))
  const description = 'The exact registered description of a dynamically named remote tool.'
  const execute = { async execute(args) { return { files: args.targets ?? [], source: 'example' } } }.execute
  const namedExecute = async (input) => ({ count: input.commands?.length ?? 0, origin: 'named tool' })
  try {
    for (const name of ['source-package', 'mcp-package', 'installed-only']) {
      const dir = join(root, 'node_modules', name)
      mkdirSync(dir, { recursive: true })
      const manifest = { name, main: 'server.mjs' }
      if (name === 'mcp-package') manifest.dsh = { bundle: { patch: './bundle.yml' } }
      writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
      if (name === 'source-package') {
        writeFileSync(join(dir, 'server.mjs'), [
          'const quoted = /defineTool.*quoted_tool/',
          'const text = `ignored ${`nested`}`',
          'const forward = tool => ctx.tools.register(tool)',
          'forward(factory({ parameters: {}, get description() { return localized() }, name: "factory_tool" }))',
          'const scoped = (name) => ({ name, parameters: {}, output: {}, ' + String(execute) + ' })',
          'const declared = { name: "named_tool", parameters: {}, output: {}, execute: ' + String(namedExecute) + ' }',
          'const metadata = { computed_tool: { parameters: {}, description: ' + JSON.stringify(description) + ' } }',
          'defineTool({ name: "declared_only" })',
        ].join('\n'))
      } else if (name === 'installed-only') {
        writeFileSync(join(dir, 'server.mjs'), 'defineTool({ name: "factory_tool" }); defineTool({ name: "inactive_tool" })')
      } else {
        writeFileSync(join(dir, 'bundle.yml'), [
          '- insert:', '    - id: test-server', '      name: "@deepseek-ai/dsh-mcp-client"',
          '      config:', '        serverName: server_with_underscores', '        command: !!js "process.exit(99)"',
        ].join('\n'))
      }
    }
    const plugins = ['source-package', 'mcp-package', 'installed-only'].map(module => ({ module, title: module, configured: module !== 'installed-only' }))
    const index = new Map([
      ['factory_tool', {}], ['scoped_tool', { execute }], ['computed_tool', { description }],
      ['named_tool', { execute: namedExecute }], ['same_callback', { execute: namedExecute }],
      ['inactive_tool', {}], ['mcp__server_with_underscores__read', {}], ['mcp__other__read', {}],
    ])
    const owners = scanToolOwnership(index, plugins, root)()
    assert.equal(owners.get('factory_tool').module, 'source-package')
    assert.equal(owners.get('scoped_tool').kind, 'unknown')
    assert.equal(owners.get('named_tool').evidence, 'runtime')
    assert.equal(owners.get('same_callback').kind, 'unknown')
    assert.equal(owners.get('computed_tool').evidence, 'runtime')
    assert.equal(owners.get('inactive_tool').kind, 'unknown')
    assert.equal(owners.has('declared_only'), false)
    assert.deepEqual(owners.get('mcp__server_with_underscores__read'), {
      kind: 'mcp', module: 'mcp-package', title: 'mcp-package', evidence: 'bundle', server: 'server_with_underscores',
    })
    assert.deepEqual(owners.get('mcp__other__read'), { kind: 'mcp', server: 'other' })
    const renamed = scanToolOwnership(index, plugins, root, new Map([['test-server', 'other']]))()
    assert.equal(renamed.get('mcp__server_with_underscores__read').module, undefined)
    assert.equal(renamed.get('mcp__other__read').module, 'mcp-package')
    const disabled = scanToolOwnership(index, plugins, root, new Map([['test-server', null]]))()
    assert.equal(disabled.get('mcp__server_with_underscores__read').module, undefined)
  } finally { clearOwnershipCache(); rmSync(root, { recursive: true, force: true }) }
})
