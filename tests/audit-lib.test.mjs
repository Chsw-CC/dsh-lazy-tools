import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { outputKind } from '../lib/output-filters.js'
import { mergeKifuMemberConfig } from '../lib/kifu.js'
import { createChineseTranslator } from '../lib/translation.js'

test('piped readers with file operands are not treated as pass-through stdin readers', () => {
  for (const command of [
    'bun test | cat /tmp/reference.txt',
    'bun test | cat -n',
    'bun test | head -n 40 results.txt',
    'bun test | head results.txt',
    'bun test | tail results.txt',
    'bun test | tail -n 20 results.txt',
    'bun test | cat *.json',
  ]) assert.equal(outputKind('ops_bash', { command }), undefined, command)
  for (const [command, kind] of [
    ['bun test | cat', 'tests'],
    ['bun test | cat -', 'tests'],
    ['bun test | head -n 40', 'tests'],
    ['bun test | tail -50', 'tests'],
    ['bun test | head -20', 'tests'],
    ['rg foo src | head', 'matches'],
  ]) assert.equal(outputKind('ops_bash', { command }), kind, command)
})

test('Kifu overrides clear an inherited absolute retainTokens when retainRatio is configured', () => {
  assert.deepEqual(mergeKifuMemberConfig({ retainTokens: 20000, maxTokens: 4096 }, { retainRatio: 0.3, maxTokens: 8192 }),
    { retainRatio: 0.3, maxTokens: 8192 })
  assert.deepEqual(mergeKifuMemberConfig({ retainTokens: 20000 }, { retainTokens: 12000, retainRatio: 0.3 }),
    { retainTokens: 12000, retainRatio: 0.3 })
  assert.deepEqual(mergeKifuMemberConfig({ retainTokens: 20000 }, {}), { retainTokens: 20000 })
})

test('translation requires a stop finish chunk before returning or caching text', async () => {
  let streams = 0
  let mode = 'none'
  const llm = {
    stream() {
      streams += 1
      return (async function* () {
        yield { type: 'text-delta', text: '部分译文', index: 0 }
        if (mode === 'stop') yield { type: 'finish', reason: { kind: 'stop' } }
        if (mode === 'max-tokens') yield { type: 'finish', reason: { kind: 'max-tokens' } }
      })()
    },
  }
  const translate = createChineseTranslator({
    get: key => key === 'llm' ? llm
      : key === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'p', model: 'm' }) } : undefined,
  })
  assert.deepEqual(await translate('Current weather'), { code: 'translationFailed' })
  assert.equal(streams, 1)
  mode = 'max-tokens'
  assert.deepEqual(await translate('Current weather'), { code: 'translationFailed' })
  assert.equal(streams, 2)
  mode = 'stop'
  assert.deepEqual(await translate('Current weather'), { text: '部分译文', truncated: false })
  assert.equal(streams, 3)
  assert.deepEqual(await translate('Current weather'), { text: '部分译文', truncated: false })
  assert.equal(streams, 3, 'only a completed translation is cached')
})
