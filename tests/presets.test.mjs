import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { agentPreset, availablePresets, knownPresets, validPreset } from '../lib/presets.js'
import { categoryOf } from '../lib/categories.js'
import { applyGroupChoices } from '../lib/panel.js'

test('prefer live composition over the recorded preset, then the initial session header', async () => {
  const agent = { ctx: {}, session: { header: { agentPreset: 'header' } } }
  const registry = { composedPreset: () => 'live', presetForSession: () => 'logged',
    list: async () => [{ id: 'unused', name: '未启动', description: 'not public' }, { id: 'live' }] }
  const ctx = { get: k => k === 'agentPresets' ? registry : { list: () => [agent] } }
  assert.equal(agentPreset(ctx, agent), 'live')
  assert.deepEqual([...(await availablePresets(ctx))], [['unused', '未启动'], ['live', 'live']])
  registry.list = async () => [{ id: 'broken', broken: { reason: 'failed' } }, { id: 'bad ' }, null,
    { id: 'disabled', enabled: false }, { id: 'off', disabled: true }, { id: 'fresh', name: '生效中' }]
  const choices = await availablePresets(ctx)
  assert.deepEqual([...choices], [['fresh', '生效中']])
  assert.deepEqual([...knownPresets(ctx, choices, { saved: {} }, [{ preset: 'old' }]).keys()], ['fresh', 'live', 'saved', 'old'])
  registry.composedPreset = () => undefined
  assert.equal(agentPreset(ctx, agent), 'logged')
  registry.presetForSession = () => { throw new Error('unavailable') }
  assert.equal(agentPreset(ctx, agent), 'header')
  assert.equal(agentPreset({}, {}), '')
  assert.equal(validPreset('x\n'), false)
})

test('a stalled optional roster does not disable access management for active presets', async () => {
  const live = { session: { header: { agentPreset: 'observed' } } }
  const ctx = { get: key => key === 'agentPresets' ? { list: () => new Promise(() => {}) } : { list: () => [live] } }
  const unavailable = await availablePresets(ctx, 5)
  assert.equal(unavailable, undefined)
  assert.deepEqual([...knownPresets(ctx, unavailable, {}, [])], [['observed', 'observed']])
  assert.equal(await availablePresets({}), undefined)
})

test('classify tool functions and keep direct tools protected across overlapping rules', () => {
  for (const [name, category] of Object.entries({ ops_bash: 'code', pwsh: 'code', ops_read_files: 'files',
    ui_render: 'interface', ego_click: 'browser', edit_image: 'media', session_create: 'session',
    mcp__deepwiki__read_wiki_contents: 'research', 'mcp__tencent-docs__sheet.add_sheet': 'office',
    ops_load_sdk: 'host', sql_query: 'data', unrelated: 'other' })) assert.equal(categoryOf(name), category, name)
  assert.equal(categoryOf('plugin_xyz', null), 'host')
  assert.equal(categoryOf('service_xyz', '查询天气'), 'research')
  const index = new Map(['weather_now', 'weather_forecast', 'web_search'].map(name => [name, {}]))
  const allowed = applyGroupChoices(index, ['web_search'], { weather: 'eager' }, new Set(['web_search']),
    { weather_now: 'lazy' }, { research: 'lazy' })
  assert.deepEqual(allowed, ['web_search', 'weather_forecast'])
})
