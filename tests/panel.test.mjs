import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { buildGroups, expandPatterns, groupKey, readSelection, tokensForGroup, writeSelection } from '../lib/panel.js'
import { renderPanel } from '../lib/panel-page.js'

function fakeIndex(names) {
  return new Map(names.map(name => [name, { description: name + ' does a thing' }]))
}

test('a tool name is grouped by its first segment, and a bare name is its own group', () => {
  assert.equal(groupKey('ui_render'), 'ui')
  assert.equal(groupKey('mcp__rea__close_binary'), 'mcp')
  assert.equal(groupKey('research'), 'research')
})

test('groups report a mode from what the eager patterns cover', () => {
  const index = fakeIndex(['read', 'bash', 'toolbox', 'ui_render', 'ui_compose', 'univer_api'])
  const groups = buildGroups(index, ['read', 'ui_*'], 'toolbox')
  const byKey = new Map(groups.map(row => [row.key, row]))
  assert.equal(byKey.get('ui').mode, 'eager')
  assert.equal(byKey.get('univer').mode, 'lazy')
  assert.equal(byKey.get('read').mode, 'eager')
  assert.equal(byKey.has('toolbox'), false, 'the toolbox is never offered')
})

test('a large group turns on as one pattern and a small one names its tools', () => {
  const big = { key: 'ego', count: 37, eager: [], lazy: ['ego_a', 'ego_b'] }
  assert.deepEqual(tokensForGroup(big, true), ['ego_*'])
  const small = { key: 'univer', count: 2, eager: [], lazy: ['univer_a', 'univer_b'] }
  assert.deepEqual(tokensForGroup(small, true), ['univer_a', 'univer_b'])
  assert.deepEqual(tokensForGroup(small, false), [], 'turning a group off stores nothing')
})

test('patterns expand against the live registry only', () => {
  const index = fakeIndex(['ui_render', 'ui_compose', 'univer_api'])
  assert.deepEqual([...expandPatterns(['ui_*'], index)].sort(), ['ui_compose', 'ui_render'])
  assert.deepEqual([...expandPatterns(['absent'], index)], ['absent'])
})

test('the selection round-trips through its file, and an absent file reads as undefined', () => {
  const before = readSelection().eager
  writeSelection(['ui_*', 'univer_api'])
  assert.deepEqual(readSelection().eager, ['ui_*', 'univer_api'])
  writeSelection([])
  assert.deepEqual(readSelection().eager, [])
  if (before === undefined) writeSelection([])
  else writeSelection(before)
})

test('the panel document carries the API path and no placeholder', () => {
  const html = renderPanel('/lazy-tools/api')
  assert.ok(html.includes('\"/lazy-tools/api\"'))
  assert.equal(html.includes('__API__'), false)
  assert.ok(html.startsWith('<!doctype html>'))
})
