import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { changeSelection } from '../lib/panel-routes.js'

const inventory = () => {
  const index = new Map(['over50', 'frequent', 'rare', 'guarded'].map(name => [name, { description: '' }]))
  return { index, protectedNames: new Set(['guarded']), plugins: [], owners: () => new Map() }
}

test('quick tidy only accepts a unique, known, disjoint eager/lazy plan', () => {
  const selection = { eager: [], groups: Object.create(null), categories: Object.create(null), tools: Object.create(null) }
  changeSelection(selection, { quickTidy: { eager: ['over50'], lazy: ['rare'] } }, inventory(), 'toolbox', '')
  assert.equal(selection.tools.over50, 'eager')
  assert.equal(selection.tools.rare, 'lazy')
  for (const plan of [
    { quickTidy: { eager: ['missing'], lazy: [] } },
    { quickTidy: { eager: ['over50'], lazy: ['over50'] } },
    { quickTidy: { eager: 'over50', lazy: [] } },
    { quickTidy: null },
  ]) assert.throws(() => changeSelection(selection, plan, inventory(), 'toolbox', ''), /quick tidy/i)
  changeSelection(selection, { quickTidy: { eager: [], lazy: ['guarded'] } }, inventory(), 'toolbox', '')
  assert.equal(selection.tools.guarded, undefined, 'a protected tool is never sent to lazy storage')
})

test('quick tidy is scoped to the selected preset like other bulk edits', () => {
  const selection = { eager: [], groups: Object.create(null), categories: Object.create(null), tools: Object.create(null),
    presets: { writer: { groups: Object.create(null), tools: Object.create(null), categories: Object.create(null) } } }
  changeSelection(selection, { quickTidy: { eager: [], lazy: ['rare'] } }, inventory(), 'toolbox', 'writer')
  assert.equal(selection.presets.writer.tools.rare, 'lazy')
  assert.equal(selection.tools.rare, undefined)
})
