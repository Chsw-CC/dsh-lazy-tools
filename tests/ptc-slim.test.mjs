import assert from 'node:assert/strict'
import { test } from 'bun:test'
import {
  PTC_SLIM_MODES,
  createPtcSlim,
  foldToolOutputMap,
  installPtcSlim,
  normalizePtcSlim,
} from '../lib/ptc-slim.js'

const sdk = [
  'Use tools inside run_code.',
  '```ts',
  'type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }',
  '',
  'declare class Image { private constructor(); readonly attachmentId: string; readonly path: string; readonly width: number; readonly height: number; }',
  '',
  'interface ToolArgsMap {',
  '  /** Read {a path}. */',
  '  read: { path: string; nested?: { flag: boolean } };',
  '}',
  '',
  'interface ToolOutputMap {',
  '  /** output has } and { braces */',
  '  read: { text: string; note: "a } \\"quoted\\" brace"; literal: \'}\'; };',
  '  // } line comment',
  '  /* } block comment */',
  '  templated: `prefix ${"}" | { a: "}" }} suffix`;',
  '  nested: { a: { b: { c: string } } };',
  '}',
  '',
  'type ToolName = keyof ToolOutputMap',
  '',
  'declare class ToolCallError extends Error {',
  '  readonly name: "ToolCallError";',
  '  readonly toolName: ToolName;',
  '}',
  '',
  'declare const tools: {',
  '  [K in ToolName]: (args: ToolArgsMap[K]) => Promise<ToolOutputMap[K]>;',
  '}',
  '```',
].join('\n')

test('normalizes the three supported modes and leaves unknown values off', () => {
  assert.deepEqual([...PTC_SLIM_MODES], ['off', 'dry', 'on'])
  assert.equal(normalizePtcSlim('off'), 'off')
  assert.equal(normalizePtcSlim('dry'), 'dry')
  assert.equal(normalizePtcSlim('on'), 'on')
  for (const value of [undefined, null, true, 'enforce', 'bad', 1]) assert.equal(normalizePtcSlim(value), 'off')
})

test('folds only a complete generated ToolOutputMap and preserves all surrounding declarations', () => {
  const outputStart = sdk.indexOf('interface ToolOutputMap {')
  const outputEnd = sdk.indexOf('\n}', outputStart) + 2
  const result = foldToolOutputMap(sdk)
  assert.equal(result.changed, true)
  assert.equal(result.beforeChars, sdk.length)
  assert.equal(result.afterChars, result.text.length)
  assert.equal(result.savedChars, sdk.length - result.text.length)
  assert.ok(result.savedChars > 100)
  assert.equal(result.text.slice(0, outputStart), sdk.slice(0, outputStart))
  assert.equal(result.text.slice(outputStart, outputStart + 'type ToolOutputMap = { [K in keyof ToolArgsMap]: unknown };'.length),
    'type ToolOutputMap = { [K in keyof ToolArgsMap]: unknown };')
  assert.equal(result.text.slice(outputStart + 'type ToolOutputMap = { [K in keyof ToolArgsMap]: unknown };'.length),
    sdk.slice(outputEnd))
  assert.doesNotMatch(result.text, /interface ToolOutputMap/)
  assert.match(result.text, /interface ToolArgsMap/)
  assert.match(result.text, /type ToolName = keyof ToolOutputMap/)
  assert.match(result.text, /declare const tools: \{/)
})

test('is idempotent: an already folded prompt reports no further change', () => {
  const first = foldToolOutputMap(sdk)
  const second = foldToolOutputMap(first.text)
  assert.equal(second.changed, false)
  assert.equal(second.text, first.text)
  assert.equal(second.savedChars, 0)
})

test('leaves truncated, unterminated and unexpected structures unchanged', () => {
  const inside = sdk.indexOf('  nested:')
  const cases = [
    sdk.slice(0, inside),
    sdk.replace('  nested: { a: { b: { c: string } } };\n}', '  nested: { a: { b: { c: string } } };\n  /* no end'),
    sdk.replace('  nested: { a: { b: { c: string } } };\n}', '  nested: { a: { b: { c: "no end } };\n}'),
    sdk.replace('type ToolName = keyof ToolOutputMap', 'type ToolName = string'),
    sdk.replace('declare const tools: {', 'declare const other: {'),
    sdk.replace('interface ToolArgsMap {', 'interface OtherArgsMap {'),
    sdk.replace('interface ToolOutputMap {', 'interface ToolOutputMap { /*'),
    sdk.replace('interface ToolOutputMap {\n', 'interface ToolOutputMap { trailing\n'),
    sdk.slice(0, sdk.indexOf('declare const tools: {') + 'declare const tools: {'.length),
    sdk.slice(0, sdk.indexOf('interface ToolArgsMap {') + 'interface ToolArgsMap {'.length + 10),
    sdk.replace('  nested: { a: { b: { c: string } } };', '  nested: [string;'),
    sdk.replace('  nested: { a: { b: { c: string } } };', '  nested: `${Foo[}`;'),
    'prefix interface ToolOutputMap {\n  a: { b: string };\n}\n\ntype ToolName = keyof ToolOutputMap\n\ndeclare const tools: {\n}\n',
    '',
    'no interfaces here',
  ]
  for (const value of cases) {
    const result = foldToolOutputMap(value)
    assert.equal(result.changed, false, value.slice(0, 80))
    assert.equal(result.text, value)
    assert.equal(result.savedChars, 0)
  }
  assert.deepEqual(foldToolOutputMap(undefined), {
    changed: false, text: '', beforeChars: 0, afterChars: 0, savedChars: 0,
  })
  const tuples = sdk.replace('  nested: { a: { b: { c: string } } };', '  nested: [string, { c: number }];')
  assert.equal(foldToolOutputMap(tuples).changed, true, 'valid tuple types still fold')
})

test('dry mode counts potential savings without returning a modified presentation', () => {
  const slim = createPtcSlim('dry')
  const other = { name: 'lazy-tools:guide', text: 'guide' }
  const sdkSection = { name: 'tools:sdk', order: 5000, interpolate: false, text: sdk }
  const presentation = { sections: [other, sdkSection], contexts: [], variables: {} }
  assert.equal(slim.transform(presentation), presentation)
  const stats = slim.snapshot()
  assert.equal(stats.mode, 'dry')
  assert.equal(stats.inspected, 1)
  assert.equal(stats.foldable, 1)
  assert.equal(stats.applied, 0)
  assert.equal(stats.savedChars, sdk.length - foldToolOutputMap(sdk).text.length)
  slim.transform(presentation)
  assert.equal(slim.snapshot().foldable, 2, 'counts accumulate across assemblies')
  assert.equal(presentation.sections[1].text, sdk)
})

test('on mode replaces only the SDK section and keeps the original objects immutable', () => {
  const slim = createPtcSlim('on')
  const other = { name: 'lazy-tools:guide', text: 'guide' }
  const sdkSection = { name: 'tools:sdk', order: 5000, interpolate: false, text: sdk }
  const presentation = { sections: [other, sdkSection], contexts: ['x'], variables: { a: 1 } }
  const result = slim.transform(presentation)
  assert.notEqual(result, presentation)
  assert.equal(result.contexts, presentation.contexts)
  assert.equal(result.variables, presentation.variables)
  assert.equal(result.sections[0], other)
  assert.equal(result.sections[1].name, 'tools:sdk')
  assert.equal(result.sections[1].order, 5000)
  assert.equal(result.sections[1].interpolate, false)
  assert.equal(result.sections[1].text, foldToolOutputMap(sdk).text)
  assert.equal(sdkSection.text, sdk)
  assert.equal(slim.snapshot().applied, 1)
  assert.equal(slim.snapshot().foldable, 1)

  const noSdk = { sections: [other] }
  assert.equal(slim.transform(noSdk), noSdk)
  const emptySdk = { sections: [{ name: 'tools:sdk', text: '' }] }
  assert.equal(slim.transform(emptySdk), emptySdk)
  assert.equal(slim.snapshot().applied, 1)
  assert.equal(slim.snapshot().inspected, 1)
})

test('a complete prompt section wins over the waterfall and is not counted', () => {
  for (const mode of ['dry', 'on']) {
    const slim = createPtcSlim(mode)
    const presentation = {
      sections: [
        { name: 'persona', text: 'complete', complete: true },
        { name: 'tools:sdk', text: sdk },
      ],
    }
    assert.equal(slim.transform(presentation), presentation)
    assert.deepEqual(slim.snapshot(), { mode, inspected: 0, foldable: 0, applied: 0, savedChars: 0 })
  }
})

test('installPtcSlim skips off and runs after the remaining waterfall for enabled modes', async () => {
  const handlers = new Map()
  const ctx = { on: (event, handler) => { handlers.set(event, handler); return () => {} } }
  assert.equal(installPtcSlim(ctx, 'off').mode, 'off')
  assert.equal(handlers.size, 0)

  const dry = installPtcSlim(ctx, 'dry')
  const dryHandler = handlers.get('system-prompt/assemble')
  assert.equal(typeof dryHandler, 'function')
  let called = false
  const original = { sections: [{ name: 'tools:sdk', text: sdk }] }
  const dryResult = await dryHandler(original, {}, async () => {
    called = true
    return original
  })
  assert.equal(called, true)
  assert.equal(dryResult, original)
  assert.equal(dry.snapshot().foldable, 1)

  const on = installPtcSlim(ctx, 'on')
  const onHandler = handlers.get('system-prompt/assemble')
  const downstream = { sections: [{ name: 'tools:sdk', text: sdk }, { name: 'other', text: 'later' }] }
  const onResult = await onHandler(original, {}, async () => downstream)
  assert.notEqual(onResult, downstream)
  assert.equal(onResult.sections[1], downstream.sections[1], 'downstream sections survive')
  assert.equal(onResult.sections[0].text, foldToolOutputMap(sdk).text)
  assert.equal(on.snapshot().applied, 1)

  const failure = new Error('downstream failed')
  await assert.rejects(onHandler(original, {}, async () => { throw failure }), error => error === failure)
  const directResult = await onHandler(original, {}, undefined)
  assert.notEqual(directResult, original)
  assert.equal(directResult.sections[0].text, foldToolOutputMap(sdk).text, 'a host without next still gets the transformed presentation')
})
