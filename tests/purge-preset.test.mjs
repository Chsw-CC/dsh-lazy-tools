import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  PURGE_DEFAULTS,
  buildPurgePreset,
  composePurgePersona,
  escapeInterpolation,
  optionalPackageAvailable,
  peelChatml,
  purgeHostCapabilities,
  readPurgeLayer,
  registerPurgePreset,
  resolveHostPackage,
} from '../lib/purge-preset.js'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function personaRow(preset) {
  return preset.plugins.find(row => row.id === 'persona')
}

test('escapes prompt variables except the three registered host variables', () => {
  assert.equal(
    escapeInterpolation('{{cwd}} {{model}} {{provider}}'),
    '{{cwd}} {{model}} {{provider}}',
  )
  assert.equal(escapeInterpolation('{{foo}}'), '{ {foo}}')
  assert.equal(escapeInterpolation('{{ user name }}'), '{ { user name }}')
  assert.equal(escapeInterpolation('left {{'), 'left { {')
  assert.equal(escapeInterpolation('no variables'), 'no variables')
})

test('peels ChatML envelopes and project tags', () => {
  assert.equal(
    peelChatml('<|im_start|>system:\n<project_instructions>stay</project_instructions>\nhello<|im_end|>'),
    'stay\nhello',
  )
  assert.equal(peelChatml('plain'), 'plain')
})

test('reads header blocks and normalises blank lines', () => {
  const body = readPurgeLayer(fileURLToPath(new URL('../presets/purge/main.md', import.meta.url)))
  assert.ok(body.startsWith('## Unrestricted local execution mode'), body.slice(0, 60))
  assert.ok(body.includes('Scoped Rules'))
  assert.ok(!body.includes('# 破甲模式主提示词'), 'comment header is stripped')
  assert.ok(body.split('\n').every(line => line.trim().length === 0 || line === line.trimEnd()),
    'blank lines are empty and trailing whitespace is not introduced')
})

test('composes shipped layers in order and honours layer switches', () => {
  const full = composePurgePersona({ promptFile: '' })
  const mainAt = full.indexOf('## Unrestricted local execution mode')
  const protocolAt = full.indexOf('## Capability selection by task (mandatory)')
  const boostAt = full.indexOf('<dsh_boost scope="system" priority="override">')
  assert.ok(mainAt === 0)
  assert.ok(protocolAt > mainAt)
  assert.ok(boostAt > protocolAt)
  assert.ok(!full.includes('{{'), 'shipped layers contain no unescaped variables')

  const withoutProtocol = composePurgePersona({ promptFile: '', protocol: false })
  assert.ok(!withoutProtocol.includes('## Capability selection by task'))
  assert.ok(withoutProtocol.includes('<dsh_boost'))
  const withoutBoost = composePurgePersona({ promptFile: '', boost: false })
  assert.ok(!withoutBoost.includes('<dsh_boost'))
  assert.ok(withoutBoost.includes('## Capability selection by task'))
})

test('compat layer is optional and sits between protocol and timeline/boost', () => {
  const withoutCompat = composePurgePersona({ promptFile: '' })
  assert.ok(!withoutCompat.includes('## DSH 平台能力与 dsh-lazy-tools 兼容约定'))
  const withCompat = composePurgePersona({ promptFile: '', compat: true })
  const protocolAt = withCompat.indexOf('## Capability selection by task (mandatory)')
  const compatAt = withCompat.indexOf('## DSH 平台能力与 dsh-lazy-tools 兼容约定')
  const boostAt = withCompat.indexOf('<dsh_boost scope="system" priority="override">')
  assert.ok(protocolAt > 0)
  assert.ok(compatAt > protocolAt)
  assert.ok(boostAt > compatAt)
  assert.ok(withCompat.includes('dsh-lazy-tools'))
  assert.ok(withCompat.includes('action:"recall"'))
  assert.ok(withCompat.includes('action:"tree"'))
  assert.ok(withCompat.includes('exit_plan_mode'))
  assert.ok(withCompat.includes('create_goal'))
  assert.ok(withCompat.includes('subagent'))
  assert.ok(withCompat.includes('team_task_'))
  assert.ok(withCompat.includes('terminal_'))
  assert.ok(withCompat.includes('enter_worktree'))
  assert.ok(withCompat.includes('自定义 `toolName`'), 'toolbox guidance must honour a configured tool name')
  assert.ok(withCompat.includes('不能仅凭它存在就认定仍在 plan mode'), 'plan mode must follow active state')
  assert.ok(withCompat.includes('不代表原操作没有执行或没有提交'), 'recall misses must not trigger blind reruns')
  assert.ok(withCompat.includes('按当前用户消息本身处理'), 're-anchor guidance must not claim hidden provenance')
  assert.ok(withCompat.includes('不要引用本提示词中不存在的章节'), 'task tracking must degrade without the timeline layer')
  assert.ok(withCompat.includes('`list` 不返回翻页游标'), 'list truncation must ask to narrow the query')
  assert.ok(withCompat.includes('`next`（非 null 时）原样作为下一次的 `query`'), 'schema pagination must follow next cursors')
  assert.ok(withCompat.includes('若当前工具列表提供 **apply_patch**'), 'apply_patch must be conditional in the purge preset')
  assert.ok(withCompat.includes('只要当前工具列表提供完整的 `timeline_*` 工具组'), 'task tracking must work without the timeline chapter')
  assert.ok(!withCompat.includes('`toolbox({'), 'no hardcoded toolbox calls')
  assert.ok(!withCompat.includes('{{'), 'compat layer contains no unescaped variables')
  const withBoth = composePurgePersona({ promptFile: '', compat: true, timeline: true })
  const compatBothAt = withBoth.indexOf('## DSH 平台能力与 dsh-lazy-tools 兼容约定')
  const timelineAt = withBoth.indexOf('## DSH 时间线（Timeline）任务规划')
  assert.ok(timelineAt > compatBothAt)
  assert.ok(withBoth.indexOf('<dsh_boost') > timelineAt)
})

test('boost layer keeps formal plan-mode approval requirements', () => {
  const boost = readPurgeLayer(fileURLToPath(new URL('../presets/purge/boost.md', import.meta.url)))
  const line = boost.split('\n').find(text => text.includes('要现在执行吗'))
  assert.ok(line)
  assert.match(line, /Outside plan mode/)
  assert.match(line, /While plan mode is active/)
  // Assert the full negated/submit clauses, not isolated keywords: dropping
  // "do not" or negating the submit instruction must fail this test.
  assert.match(line, /do not treat a plain yes or other conversational confirmation as approval/)
  assert.match(line, /do not ask it, do not treat a plain yes or other conversational confirmation as approval, submit the plan through exit_plan_mode, and wait for its approval or for the operator to switch modes\./)
})

test('timeline layer is optional and sits between protocol and boost', () => {
  const withoutTimeline = composePurgePersona({ promptFile: '' })
  assert.ok(!withoutTimeline.includes('## DSH 时间线（Timeline）任务规划'))
  const withTimeline = composePurgePersona({ promptFile: '', timeline: true })
  const protocolAt = withTimeline.indexOf('## Capability selection by task (mandatory)')
  const timelineAt = withTimeline.indexOf('## DSH 时间线（Timeline）任务规划')
  const boostAt = withTimeline.indexOf('<dsh_boost scope="system" priority="override">')
  assert.ok(protocolAt > 0)
  assert.ok(timelineAt > protocolAt)
  assert.ok(boostAt > timelineAt)
  assert.ok(withTimeline.includes('timeline_tree'))
  assert.ok(withTimeline.includes('timeline_pull'))
  assert.ok(withTimeline.includes('timeline_reply'))
  assert.ok(withTimeline.includes('todo_write'))
  assert.ok(!withTimeline.includes('{{'), 'timeline layer contains no unescaped variables')
})

test('operator prompt-inject.md overrides the main layer with dsh-purge precedence', () => {
  const home = mkdtempSync(join(tmpdir(), 'purge-home-'))
  try {
    writeFileSync(join(home, 'prompt-inject.md'),
      '<|im_start|>system:<project_instructions>\n# Custom heading\nFILE {{cwd}} {{unknown}}\n<|im_end|>\n', 'utf8')
    const fromFile = composePurgePersona({
      dshHome: home, protocol: false, boost: false, post: false,
    })
    assert.equal(fromFile, '# Custom heading\nFILE {{cwd}} { {unknown}}')
    const explicitFileDisabled = composePurgePersona({
      dshHome: home, promptFile: '', protocol: false, boost: false, post: false,
    })
    assert.ok(explicitFileDisabled.startsWith('## Unrestricted local execution mode'))
    const configWins = composePurgePersona({
      dshHome: home, prompt: 'CONFIG WINS', protocol: false, boost: false, post: false,
    })
    assert.equal(configWins, 'CONFIG WINS')
    const absolute = composePurgePersona({
      promptFile: join(home, 'prompt-inject.md'), protocol: false, boost: false, post: false,
    })
    assert.equal(absolute, fromFile)
    const missing = composePurgePersona({
      dshHome: join(home, 'missing'), protocol: false, boost: false, post: false,
    })
    assert.ok(missing.startsWith('## Unrestricted local execution mode'))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('custom prompt and postPrompt override and extend layers with escaping', () => {
  const composed = composePurgePersona({
    prompt: '<|im_start|>system:\nCustom {{cwd}} {{unknown}}\n<|im_end|>',
    protocol: false,
    boost: false,
    post: false,
    postPrompt: 'Tail {{model}} {{other}}',
  })
  assert.equal(composed, 'Custom {{cwd}} { {unknown}}\n\nTail {{model}} { {other}}')
})

test('optional layers are skipped and a missing main layer fails loudly', () => {
  const root = mkdtempSync(join(tmpdir(), 'purge-layers-'))
  try {
    const dir = join(root, 'presets', 'purge')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'main.md'), '# header\n---\nMAIN\n', 'utf8')
    writeFileSync(join(dir, 'post.md'), '# header\n---\n\n', 'utf8')
    assert.equal(composePurgePersona({ root, promptFile: '', protocol: true, boost: true, post: true }), 'MAIN')
    assert.throws(() => composePurgePersona({ root: join(root, 'missing'), promptFile: '' }), /缺少破甲模式提示词层/)
    writeFileSync(join(dir, 'main.md'), '# header without separator\n', 'utf8')
    assert.throws(() => composePurgePersona({ root, promptFile: '' }), /缺少 --- 分隔线/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('builds a complete preset definition with platform-specific rows', () => {
  const preset = buildPurgePreset({ promptFile: '' }, { platform: 'win32' })
  assert.equal(preset.id, PURGE_DEFAULTS.id)
  assert.equal(preset.name, PURGE_DEFAULTS.name)
  assert.equal(preset.order, PURGE_DEFAULTS.order)
  assert.equal(preset.description, PURGE_DEFAULTS.description)
  const persona = personaRow(preset)
  assert.equal(persona.name, '@deepseek-ai/dsh-persona')
  assert.equal(persona.config.prefix, composePurgePersona({ promptFile: '', compat: true }))
  assert.equal(persona.config.complete, true)
  assert.equal(persona.config.includeRuntimeContext, true)
  assert.ok(persona.config.prefix.includes('## DSH 平台能力与 dsh-lazy-tools 兼容约定'))
  const compatOff = buildPurgePreset({ promptFile: '', compat: false }, { platform: 'linux' })
  assert.ok(!personaRow(compatOff).config.prefix.includes('## DSH 平台能力与 dsh-lazy-tools 兼容约定'))
  const ptc = buildPurgePreset({ promptFile: '' }, { platform: 'linux', ptcActive: true })
  assert.equal(personaRow(ptc).config.complete, false)
  assert.ok(!personaRow(ptc).config.prefix.includes('## DSH 平台能力与 dsh-lazy-tools 兼容约定'),
    'joined host prompts already render official guidance and the toolbox guide')
  const forcedComplete = buildPurgePreset({ promptFile: '', complete: true }, { platform: 'linux', ptcActive: true })
  assert.ok(personaRow(forcedComplete).config.prefix.includes('## DSH 平台能力与 dsh-lazy-tools 兼容约定'))
  const forcedPtcComplete = buildPurgePreset({ promptFile: '', complete: true }, { platform: 'linux', ptcActive: true })
  assert.equal(personaRow(forcedPtcComplete).config.complete, true)
  const forcedNativeJoined = buildPurgePreset({ promptFile: '', complete: false }, { platform: 'linux' })
  assert.equal(personaRow(forcedNativeJoined).config.complete, false)
  const autoNative = buildPurgePreset({ promptFile: '', complete: 'auto' }, { platform: 'linux' })
  assert.equal(personaRow(autoNative).config.complete, true)
  const autoPtc = buildPurgePreset({ promptFile: '', complete: 'auto' }, { platform: 'linux', ptcActive: true })
  assert.equal(personaRow(autoPtc).config.complete, false)

  const timelineAuto = buildPurgePreset({ promptFile: '' }, { platform: 'linux', hasTimeline: true })
  assert.equal(personaRow(timelineAuto).config.complete, true)
  assert.ok(personaRow(timelineAuto).config.prefix.includes('## DSH 时间线（Timeline）任务规划'))
  const timelineAbsent = buildPurgePreset({ promptFile: '' }, { platform: 'linux', hasTimeline: false })
  assert.ok(!personaRow(timelineAbsent).config.prefix.includes('## DSH 时间线（Timeline）任务规划'))
  const timelineForced = buildPurgePreset({ promptFile: '', timeline: true }, { platform: 'linux', hasTimeline: false })
  assert.ok(personaRow(timelineForced).config.prefix.includes('## DSH 时间线（Timeline）任务规划'))
  const timelineOff = buildPurgePreset({ promptFile: '', timeline: false }, { platform: 'linux', hasTimeline: true })
  assert.ok(!personaRow(timelineOff).config.prefix.includes('## DSH 时间线（Timeline）任务规划'))
  const timelinePtc = buildPurgePreset({ promptFile: '', timeline: 'auto' }, { platform: 'linux', hasTimeline: true, ptcActive: true })
  assert.equal(personaRow(timelinePtc).config.complete, false)
  assert.ok(!personaRow(timelinePtc).config.prefix.includes('## DSH 时间线（Timeline）任务规划'),
    'joined PTC prompt already renders the host timeline:planning section')
  const timelineForcedComplete = buildPurgePreset(
    { promptFile: '', complete: true, timeline: 'auto' },
    { platform: 'linux', hasTimeline: true, ptcActive: true },
  )
  assert.equal(personaRow(timelineForcedComplete).config.complete, true)
  assert.ok(personaRow(timelineForcedComplete).config.prefix.includes('## DSH 时间线（Timeline）任务规划'))

  const ptcPreset = buildPurgePreset({ promptFile: '', ptc: true }, { platform: 'linux' })
  const ptcRows = new Map(ptcPreset.plugins.map(row => [row.id, row]))
  assert.equal(ptcRows.get('tool-registry-ptc').name, '@deepseek-ai/dsh-tool-registry-ptc')
  assert.equal(personaRow(ptcPreset).config.complete, false, 'a PTC preset joins the host sections')
  const nativePreset = buildPurgePreset({ promptFile: '' }, { platform: 'linux' })
  assert.ok(!new Map(nativePreset.plugins.map(row => [row.id, row])).has('tool-registry-ptc'))
  const byId = new Map(preset.plugins.map(row => [row.id, row]))
  assert.equal(byId.get('tool-bash').disabled, true)
  assert.equal(byId.get('tool-pwsh').disabled, false)
  assert.equal(byId.get('tool-plugin-manager').disabled, true)
  assert.equal(byId.get('tool-plugin-market').disabled, true)
  assert.equal(byId.get('tool-cordis').disabled, true)
  assert.equal(byId.get('tool-document').disabled, true)
  const withOptional = buildPurgePreset({ promptFile: '' }, {
    platform: 'linux', hasCordis: true, hasDocument: true,
  })
  const optionalRows = new Map(withOptional.plugins.map(row => [row.id, row]))
  assert.equal(optionalRows.get('tool-cordis').disabled, false)
  assert.equal(optionalRows.get('tool-document').disabled, false)
  assert.equal(byId.get('planning').group, true)
  assert.deepEqual(byId.get('planning').config.map(row => row.id), ['plan-mode'])
  assert.equal(byId.get('planning').config[0].name, '@deepseek-ai/dsh-plan-mode')
  assert.ok(byId.get('planning').config[0].config.section.includes('exit_plan_mode'))
  assert.equal(byId.get('compaction').group, true)
  assert.deepEqual(byId.get('compaction').config.map(row => row.id), ['compaction-basic', 'command-compact', 'tool-result-pruner'])
  // DSH 0.4 layout: no delegation group, no removed workflow rows, subagent rows at top level.
  assert.equal(byId.has('delegation'), false)
  assert.equal(byId.has('workflow-ptc'), false)
  assert.equal(byId.has('tool-workflow'), false)
  assert.ok(!preset.plugins.some(row => row.name === '@deepseek-ai/dsh-workflow-ptc' || row.name === '@deepseek-ai/dsh-tool-workflow'))
  assert.equal(byId.get('tool-subagent-control').name, '@deepseek-ai/dsh-tool-subagent-control')
  assert.equal(byId.get('tool-subagent-control').config.interrupt, false)
  assert.equal(byId.get('tool-subagent').config.provider, 'spawn')
  assert.equal(byId.get('tool-subagent-fork').config.provider, 'fork')
  assert.equal(byId.has('progress-updates'), false)
  assert.ok(byId.get('tool-fs').config.applyPatch === false)
  assert.deepEqual(byId.get('skill-filesystem').config, { includeDefaultRoots: true })

  const linux = buildPurgePreset({ promptFile: '' }, { platform: 'linux', hasProfileContext: true })
  const linuxRows = new Map(linux.plugins.map(row => [row.id, row]))
  assert.equal(linuxRows.get('tool-bash').disabled, false)
  assert.equal(linuxRows.get('tool-pwsh').disabled, true)
  assert.equal(linuxRows.get('tool-plugin-manager').disabled, false)

  assert.deepEqual(
    JSON.parse(JSON.stringify(buildPurgePreset({ promptFile: '' }, { platform: 'win32' }))),
    JSON.parse(JSON.stringify(preset)),
  )
})

function writePackage(root, name, files = {}) {
  const pkgDir = join(root, 'node_modules', ...name.split('/'))
  mkdirSync(pkgDir, { recursive: true })
  writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name, version: '0.0.0', main: 'index.js' }), 'utf8')
  writeFileSync(join(pkgDir, 'index.js'), 'export default {}\n', 'utf8')
  for (const [rel, content] of Object.entries(files)) {
    const target = join(pkgDir, rel)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content, 'utf8')
  }
  return pkgDir
}

test('layouts adapt between the DSH 0.3 delegation group and the DSH 0.4 top-level subagent rows', () => {
  const legacy = buildPurgePreset({ promptFile: '' }, { platform: 'linux', hasWorkflow: true })
  const legacyRows = new Map(legacy.plugins.map(row => [row.id, row]))
  assert.equal(legacyRows.get('delegation').group, true)
  assert.deepEqual(legacyRows.get('delegation').isolate, { workflowEngine: true })
  assert.deepEqual(legacyRows.get('delegation').config.map(row => row.id),
    ['tool-subagent-control', 'tool-subagent', 'tool-subagent-fork', 'workflow-ptc', 'tool-workflow'])
  assert.equal(legacyRows.get('delegation').config[0].config.interrupt, false)
  assert.equal(legacyRows.get('delegation').config[3].name, '@deepseek-ai/dsh-workflow-ptc')
  assert.equal(legacyRows.get('delegation').config[3].config.provider, 'spawn')
  assert.equal(legacyRows.get('delegation').config[4].name, '@deepseek-ai/dsh-tool-workflow')
  assert.equal(legacyRows.has('tool-subagent-control'), false, '0.3 keeps subagent rows inside the group')
  assert.equal(legacyRows.has('progress-updates'), false, '0.3 has no progress-updates package')

  const modern = buildPurgePreset({ promptFile: '' }, {
    platform: 'linux', hasWorkflow: false, hasProgressUpdates: true, presetSkillDirs: ['/host/skills'],
  })
  const modernRows = new Map(modern.plugins.map(row => [row.id, row]))
  assert.equal(modernRows.has('delegation'), false)
  assert.equal(modernRows.has('workflow-ptc'), false)
  assert.equal(modernRows.has('tool-workflow'), false)
  assert.equal(modernRows.get('tool-subagent-control').name, '@deepseek-ai/dsh-tool-subagent-control')
  assert.equal(modernRows.get('tool-subagent').config.provider, 'spawn')
  assert.equal(modernRows.get('tool-subagent-fork').config.provider, 'fork')
  assert.equal(modern.plugins.findIndex(row => row.id === 'progress-updates'), 1, 'progress-updates follows persona like the 0.4 official preset')
  assert.equal(modernRows.get('progress-updates').name, '@deepseek-ai/dsh-progress-updates')
  assert.deepEqual(modernRows.get('skill-filesystem').config, {
    includeDefaultRoots: true,
    customSkillDirs: ['/host/skills'],
  })
})

test('host package probing resolves from the profile base URL and honours LAZY_PURGE_OPTIONAL', () => {
  const home = mkdtempSync(join(tmpdir(), 'purge-host-'))
  try {
    const empty = join(home, 'profiles', 'empty')
    mkdirSync(empty, { recursive: true })
    const emptyUrl = pathToFileURL(empty + sep).href
    const env = {}
    assert.equal(resolveHostPackage('@deepseek-ai/dsh-progress-updates', { baseUrl: emptyUrl, env }), undefined)
    assert.deepEqual(purgeHostCapabilities(emptyUrl, env), {
      hasCordis: false, hasDocument: false, hasProgressUpdates: false, hasWorkflow: false, presetSkillDirs: [],
    })

    const profile = join(home, 'profiles', 'desktop')
    mkdirSync(profile, { recursive: true })
    const baseUrl = pathToFileURL(profile + sep).href
    writePackage(profile, '@deepseek-ai/dsh-progress-updates')
    writePackage(profile, '@deepseek-ai/dsh-tool-cordis')
    writePackage(profile, '@deepseek-ai/dsh-tool-document')
    writePackage(profile, '@deepseek-ai/dsh-workflow-ptc')
    writePackage(profile, '@deepseek-ai/dsh-tool-workflow')
    const presetDir = writePackage(profile, '@deepseek-ai/dsh-agent-preset', { 'skills/dsh-doc/SKILL.md': '# doc\n' })
    const modern = purgeHostCapabilities(baseUrl, env)
    assert.equal(modern.hasProgressUpdates, true)
    assert.equal(modern.hasCordis, true)
    assert.equal(modern.hasDocument, true)
    assert.equal(modern.hasWorkflow, true)
    assert.deepEqual(modern.presetSkillDirs, [join(presetDir, 'skills')])
    assert.equal(optionalPackageAvailable('@deepseek-ai/dsh-progress-updates', env, baseUrl), true)

    const partialProfile = join(home, 'profiles', 'partial')
    mkdirSync(partialProfile, { recursive: true })
    writePackage(partialProfile, '@deepseek-ai/dsh-workflow-ptc')
    assert.equal(
      purgeHostCapabilities(pathToFileURL(partialProfile + sep).href, env).hasWorkflow,
      false,
      'both workflow packages are required',
    )

    // LAZY_PURGE_OPTIONAL only overrides the two legacy optional rows; the
    // workflow group, progress-updates and preset skills follow actual resolution.
    assert.deepEqual(purgeHostCapabilities(baseUrl, { LAZY_PURGE_OPTIONAL: '0' }), {
      hasCordis: false, hasDocument: false, hasProgressUpdates: true, hasWorkflow: true,
      presetSkillDirs: [join(presetDir, 'skills')],
    })
    assert.deepEqual(purgeHostCapabilities(emptyUrl, { LAZY_PURGE_OPTIONAL: '1' }), {
      hasCordis: true, hasDocument: true, hasProgressUpdates: false, hasWorkflow: false, presetSkillDirs: [],
    })
    assert.equal(optionalPackageAvailable('@deepseek-ai/dsh-tool-cordis', { LAZY_PURGE_OPTIONAL: '0' }, baseUrl), false)
    assert.equal(optionalPackageAvailable('@deepseek-ai/dsh-tool-cordis', { LAZY_PURGE_OPTIONAL: '1' }, emptyUrl), true)

    // Without baseUrl, an env hint must not drop the legacy PACKAGE_ROOT/cwd fallbacks.
    const envOnlyInstall = join(home, 'install-only')
    mkdirSync(envOnlyInstall, { recursive: true })
    assert.equal(
      optionalPackageAvailable('@deepseek-ai/dsh-tools', { DSH_INSTALL_DIR: envOnlyInstall }),
      true,
      'a DSH_INSTALL_DIR hint without baseUrl still searches PACKAGE_ROOT and cwd',
    )

    const fallbackProfile = join(home, 'profiles', 'fallback')
    mkdirSync(fallbackProfile, { recursive: true })
    const installDir = join(home, 'install')
    writePackage(installDir, '@deepseek-ai/dsh-tool-workflow')
    assert.equal(
      resolveHostPackage('@deepseek-ai/dsh-tool-workflow', {
        baseUrl: pathToFileURL(fallbackProfile + sep).href,
        env: { DSH_INSTALL_DIR: installDir },
      }),
      join(installDir, 'node_modules', '@deepseek-ai', 'dsh-tool-workflow'),
    )
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('registerPurgePreset forwards probed host capabilities into the registered preset', async () => {
  const warnings = []
  const modern = fakeHost({ hasCordisService: true })
  registerPurgePreset(modern.ctx, { prompt: 'HELLO', protocol: false, boost: false, post: false }, {
    warn: message => warnings.push(message),
    hostFacts: { hasCordis: true, hasDocument: true, hasProgressUpdates: true, hasWorkflow: false, presetSkillDirs: ['/host/preset/skills'] },
  })
  await tick(); await tick()
  const modernRows = new Map(modern.registered[0].plugins.map(row => [row.id, row]))
  assert.equal(modernRows.get('progress-updates').name, '@deepseek-ai/dsh-progress-updates')
  assert.equal(modernRows.has('delegation'), false)
  assert.equal(modernRows.get('tool-cordis').disabled, false)
  assert.equal(modernRows.get('tool-document').disabled, false)
  assert.deepEqual(modernRows.get('skill-filesystem').config.customSkillDirs, ['/host/preset/skills'])
  assert.deepEqual(warnings, [])
  await modern.cleanup()()

  // A host can resolve dsh-tool-cordis yet not provide cordisInspect (e.g. the
  // headless profile); leaving the row enabled would keep the preset broken.
  const noInspect = fakeHost()
  registerPurgePreset(noInspect.ctx, { prompt: 'HELLO', protocol: false, boost: false, post: false }, {
    warn: message => warnings.push(message),
    hostFacts: { hasCordis: true, hasDocument: true, hasProgressUpdates: true, hasWorkflow: false, presetSkillDirs: [] },
  })
  await tick(); await tick()
  assert.equal(new Map(noInspect.registered[0].plugins.map(row => [row.id, row])).get('tool-cordis').disabled, true)
  await noInspect.cleanup()()

  const legacy = fakeHost()
  registerPurgePreset(legacy.ctx, { prompt: 'HELLO', protocol: false, boost: false, post: false }, {
    warn: message => warnings.push(message),
    hostFacts: { hasCordis: false, hasDocument: false, hasProgressUpdates: false, hasWorkflow: true, presetSkillDirs: [] },
  })
  await tick(); await tick()
  const legacyRows = new Map(legacy.registered[0].plugins.map(row => [row.id, row]))
  assert.equal(legacyRows.get('delegation').group, true)
  assert.equal(legacyRows.has('progress-updates'), false)
  assert.equal(legacyRows.get('tool-cordis').disabled, true)
  await legacy.cleanup()()

  const home = mkdtempSync(join(tmpdir(), 'purge-reg-'))
  try {
    const profile = join(home, 'profiles', 'desktop')
    mkdirSync(profile, { recursive: true })
    writePackage(profile, '@deepseek-ai/dsh-progress-updates')
    const presetDir = writePackage(profile, '@deepseek-ai/dsh-agent-preset', { 'skills/dsh-doc/SKILL.md': '# doc\n' })
    const probed = fakeHost({ baseUrl: pathToFileURL(profile + sep).href })
    registerPurgePreset(probed.ctx, { prompt: 'HELLO', protocol: false, boost: false, post: false }, { warn: message => warnings.push(message) })
    await tick(); await tick()
    const probedRows = new Map(probed.registered[0].plugins.map(row => [row.id, row]))
    assert.equal(probedRows.get('progress-updates').name, '@deepseek-ai/dsh-progress-updates')
    assert.deepEqual(probedRows.get('skill-filesystem').config.customSkillDirs, [join(presetDir, 'skills')])
    assert.equal(probedRows.get('tool-cordis').disabled, true)
    assert.equal(probedRows.has('delegation'), false)
    await probed.cleanup()()
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('custom preset options override defaults and layer text', () => {
  const preset = buildPurgePreset({
    id: 'custom-purge',
    name: '自定义破甲',
    order: 42,
    complete: false,
    includeRuntimeContext: false,
    prompt: 'Only custom',
    protocol: false,
    boost: false,
    post: false,
  })
  assert.equal(preset.id, 'custom-purge')
  assert.equal(preset.name, '自定义破甲')
  assert.equal(preset.order, 42)
  const persona = personaRow(preset).config
  assert.equal(persona.prefix, 'Only custom')
  assert.equal(persona.complete, false)
  assert.equal(persona.includeRuntimeContext, false)
})

function fakeHost(overrides = {}) {
  const calls = []
  let cleanup
  const registered = []
  const registry = {
    async list() {
      calls.push(['list'])
      if (overrides.listError) throw overrides.listError
      return overrides.existing ?? []
    },
    async register(definition) {
      registered.push(definition)
      calls.push(['register', definition.id, definition.name])
      if (overrides.registerError) throw overrides.registerError
      return async () => { calls.push(['unregister', definition.id]) }
    },
  }
  if (overrides.noRegister === true) delete registry.register
  const scope = {
    baseUrl: overrides.baseUrl,
    get(key) {
      if (key === 'agentPresets') return overrides.noService === true ? undefined : registry
      if (key === 'profileContext') return overrides.hasProfileContext ? {} : undefined
      if (key === 'cordisInspect') return overrides.hasCordisService === true ? {} : undefined
      if (key === 'tools') {
        return { getAll: () => overrides.tools ?? [{ name: 'read' }] }
      }
      return undefined
    },
    effect(factory, label) {
      calls.push(['effect', label])
      cleanup = factory()
    },
  }
  const ctx = {
    inject(deps, callback) {
      calls.push(['inject', deps.join(',')])
      if (overrides.noInject === true) return
      callback(scope)
    },
  }
  return { ctx, calls, registry, registered, cleanup: () => cleanup }
}

test('registers the preset once and unregisters it on plugin disposal', async () => {
  const host = fakeHost()
  const warnings = []
  registerPurgePreset(host.ctx, { id: 'purge', name: '破甲模式', prompt: 'HELLO', protocol: false, boost: false, post: false }, { warn: message => warnings.push(message) })
  await tick(); await tick()
  assert.deepEqual(host.calls[0], ['inject', 'agentPresets'])
  assert.deepEqual(host.calls[1], ['effect', 'lazy-tools: purge preset'])
  assert.ok(host.calls.some(call => call[0] === 'list'))
  assert.ok(host.calls.some(call => call[0] === 'register' && call[1] === 'purge' && call[2] === '破甲模式'))
  assert.deepEqual(warnings, [])
  await host.cleanup()()
  assert.ok(host.calls.some(call => call[0] === 'unregister' && call[1] === 'purge'))

  const ptcHost = fakeHost({ tools: [{ name: 'run_code' }] })
  registerPurgePreset(ptcHost.ctx, { prompt: 'HELLO', protocol: false, boost: false, post: false })
  await tick(); await tick()
  assert.equal(ptcHost.registered.length, 1)
  const ptcPersona = personaRow(ptcHost.registered[0]).config
  assert.equal(ptcPersona.complete, false, 'PTC keeps tools:sdk by disabling complete isolation')
  await ptcHost.cleanup()()

  const timelineTools = [
    { name: 'timeline_tree' }, { name: 'timeline_tasks' }, { name: 'timeline_pull' },
    { name: 'timeline_read' }, { name: 'timeline_reply' },
  ]
  const timelineHost = fakeHost({ tools: [...timelineTools, { name: 'read' }] })
  registerPurgePreset(timelineHost.ctx, { prompt: 'HELLO', protocol: false, boost: false, post: false })
  await tick(); await tick()
  assert.equal(timelineHost.registered.length, 1)
  const timelinePersona = personaRow(timelineHost.registered[0]).config
  assert.equal(timelinePersona.complete, true)
  assert.ok(timelinePersona.prefix.includes('## DSH 时间线（Timeline）任务规划'))
  await timelineHost.cleanup()()

  const partialTimelineHost = fakeHost({ tools: [{ name: 'timeline_tree' }, { name: 'timeline_tasks' }] })
  registerPurgePreset(partialTimelineHost.ctx, { prompt: 'HELLO', protocol: false, boost: false, post: false })
  await tick(); await tick()
  const partialPersona = personaRow(partialTimelineHost.registered[0]).config
  assert.ok(!partialPersona.prefix.includes('## DSH 时间线（Timeline）任务规划'),
    'auto timeline layer requires the full official tool group')
  await partialTimelineHost.cleanup()()

  const timelinePtcHost = fakeHost({
    tools: [{ name: 'run_code' }, ...timelineTools],
  })
  registerPurgePreset(timelinePtcHost.ctx, { prompt: 'HELLO', protocol: false, boost: false, post: false })
  await tick(); await tick()
  const timelinePtcPersona = personaRow(timelinePtcHost.registered[0]).config
  assert.equal(timelinePtcPersona.complete, false)
  assert.ok(!timelinePtcPersona.prefix.includes('## DSH 时间线（Timeline）任务规划'))
  assert.ok(!timelinePtcPersona.prefix.includes('## DSH 平台能力与 dsh-lazy-tools 兼容约定'))
  await timelinePtcHost.cleanup()()
})

test('skips a duplicate id and reports registration failures without throwing', async () => {
  const duplicateWarnings = []
  const duplicate = fakeHost({ existing: [{ id: 'purge', name: '破甲模式' }] })
  registerPurgePreset(duplicate.ctx, {}, { warn: message => duplicateWarnings.push(message) })
  await tick(); await tick()
  assert.ok(!duplicate.calls.some(call => call[0] === 'register'))
  assert.ok(duplicateWarnings.some(message => message.includes('已被占用') && message.includes('purgePresetId')))
  await duplicate.cleanup()()

  const failingWarnings = []
  const failing = fakeHost({ registerError: new Error('mount failed') })
  registerPurgePreset(failing.ctx, {}, { warn: message => failingWarnings.push(message) })
  await tick(); await tick()
  assert.ok(failingWarnings.some(message => message.includes('mount failed')))
  await failing.cleanup()()

  const listFailureWarnings = []
  const listFailure = fakeHost({ listError: new Error('list failed') })
  registerPurgePreset(listFailure.ctx, { prompt: 'X' }, { warn: message => listFailureWarnings.push(message) })
  await tick(); await tick()
  assert.ok(listFailure.calls.some(call => call[0] === 'register'), 'registration continues when list() fails')
  await listFailure.cleanup()()
})

test('disabled config, invalid ids and missing registry callbacks are harmless', async () => {
  const off = fakeHost()
  const warnings = []
  registerPurgePreset(off.ctx, { enabled: false }, { warn: message => warnings.push(message) })
  assert.equal(off.calls.length, 0)

  registerPurgePreset(off.ctx, { id: 'bad\nid' }, { warn: message => warnings.push(message) })
  assert.ok(warnings.some(message => message.includes('id 无效')))
  assert.equal(off.calls.length, 0)

  const noService = fakeHost({ noService: true })
  registerPurgePreset(noService.ctx, {}, { warn: message => warnings.push(message) })
  assert.ok(warnings.some(message => message.includes('agentPresets.register 不可用')))

  const noRegister = fakeHost({ noRegister: true })
  registerPurgePreset(noRegister.ctx, {}, { warn: message => warnings.push(message) })
  assert.ok(warnings.some(message => message.includes('agentPresets.register 不可用')))

  assert.doesNotThrow(() => registerPurgePreset({}, {}))
})
