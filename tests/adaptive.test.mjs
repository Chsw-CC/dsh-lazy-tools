import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { test } from 'bun:test'
import {
  adaptiveProjectKey, adaptiveStorePath, createAdaptiveTuning, decodeSessionLog,
  evaluateAdaptiveProject, normalizeAdaptiveConfig, scanAdaptiveHistory, scanZstdFrames,
} from '../lib/adaptive.js'
import { createVisibility } from '../lib/visibility.js'
import { sessionDirectory } from '../lib/workspaces.js'

const DAY = 86_400_000

test('UNC project keys match the workspace session directory normalisation', () => {
  for (const path of ['//HOST/share/project', 'C:/work/alpha', '/home/user/project']) {
    assert.equal(adaptiveProjectKey(path), sessionDirectory({ get: () => undefined }, { header: { cwd: path } }), path)
  }
})

function fixture(now) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-lazy-adaptive-'))
  mkdirSync(join(home, 'sessions'), { recursive: true })
  return home
}

function putSession(home, bucket, id, records, { compressed = true, extra = '' } = {}) {
  const dir = join(home, 'sessions', bucket, id)
  mkdirSync(dir, { recursive: true })
  const text = records.map(record => JSON.stringify(record)).join('\n') + '\n' + extra
  const path = join(dir, compressed ? 'session.v4.jsonl.zstd' : 'session.v4.jsonl')
  writeFileSync(path, compressed ? zstdCompressSync(Buffer.from(text)) : text)
  return path
}

function sessionHeader(id, cwd, createdAt) {
  return { type: 'session', version: 4, id, createdAt, cwd, isSeeded: false, delegationDepth: 0, agentPreset: 'standard' }
}

function toolCall(time, name, extra = {}) {
  return { type: 'tool/call', seq: 1, time, data: { callId: 'call_' + Math.random().toString(36).slice(2), name, arguments: '{}', ...extra } }
}

function usageFixture(now) {
  const home = fixture(now)
  const cwd = 'C:\\work\\alpha'
  putSession(home, 'alpha', 's1', [
    sessionHeader('s1', cwd, now - 30 * DAY),
    toolCall(now - 1 * DAY, 'read'),
    toolCall(now - 1 * DAY, 'read'),
    toolCall(now - 1 * DAY, 'run_code'),
    { type: 'tool/ptc-dispatch-start', seq: 2, time: now - DAY, data: { subCallId: 's1:ptc:1', rootCallId: 'c', parentCallId: 'c', name: 'cua', arguments: {} } },
    { type: 'tool/ptc-dispatch', seq: 3, time: now - DAY + 2, data: { subCallId: 's1:ptc:1', rootCallId: 'c', parentCallId: 'c', name: 'cua', arguments: {}, isError: false, content: [] } },
    { type: 'tool/ptc-dispatch-start', seq: 4, time: now - DAY, data: { subCallId: 's1:ptc:2', name: 'cua', arguments: {} } },
    toolCall(now - DAY, 'toolbox', { arguments: JSON.stringify({ action: 'call', tool: 'grep', arguments: {} }) }),
    toolCall(now - DAY, 'defer_execute_tool', { arguments: JSON.stringify({ tool: 'weather_now' }) }),
    toolCall(now - DAY, 'mcp__x__load_tools'),
    toolCall(now - 20 * DAY, 'read'),
  ], { extra: 'not json\n' })
  putSession(home, 'alpha', 's2', [
    sessionHeader('s2', cwd, now - 2 * DAY),
    toolCall(now - 2 * DAY, 'read'),
  ])
  putSession(home, 'beta', 's3', [
    sessionHeader('s3', 'D:/elsewhere', now - 2 * DAY),
    toolCall(now - 2 * DAY, 'bash'),
  ])
  return { home, cwd, now }
}

test('scans native calls, toolbox targets, legacy defer targets and deduplicates PTC start/settle events', async () => {
  const now = 1_800_000_000_000
  const { home, cwd } = usageFixture(now)
  try {
    const result = await scanAdaptiveHistory({ home, now })
    const key = adaptiveProjectKey(cwd)
    assert.equal(result.files, 3)
    assert.equal(result.badLines, 1)
    const project = result.projects[key]
    assert.ok(project)
    assert.equal(project.tools.read.recent, 3, 'two in s1 plus one in s2; the 20-day read is outside the recent window')
    assert.equal(project.tools.read.history, 4)
    assert.equal(project.tools.read.recentSessions, 2)
    assert.equal(project.tools.cua.recent, 2, 'two distinct subCallIds; the start and settle of s1:ptc:1 count once')
    assert.equal(project.tools.cua.history, 2)
    assert.equal(project.tools.grep.recent, 1)
    assert.equal(project.tools.weather_now.recent, 1)
    assert.equal(project.tools.run_code, undefined)
    assert.equal(project.tools.toolbox, undefined)
    assert.equal(project.tools.mcp__x__load_tools, undefined)
    assert.equal(result.projects[adaptiveProjectKey('D:/elsewhere')].tools.bash.recent, 1)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('autoScan defaults to false and a single-pass scan keeps skipped-header accounting', async () => {
  assert.equal(normalizeAdaptiveConfig().autoScan, false)
  assert.equal(normalizeAdaptiveConfig({ autoScan: true }).autoScan, true)
  assert.equal(normalizeAdaptiveConfig({ autoScan: 1 }).autoScan, false)
  const now = 1_800_000_000_000
  const home = fixture(now)
  try {
    // No session header: the file is skipped and its own unparseable lines
    // are not reported as badLines, matching the previous two-pass scan.
    putSession(home, 'lost', 'l1', [toolCall(now - DAY, 'read')], { extra: 'broken\n' })
    // A non-absolute cwd never forms a project key: skipped with the same
    // badLines rollback.
    putSession(home, 'odd', 'o1', [sessionHeader('o1', 'relative/path', now - DAY), toolCall(now - DAY, 'bash')], { extra: 'bad line\n' })
    // Garbage before the header still counts, and the later header wins.
    putSession(home, 'plain', 'p1', [], { compressed: false,
      extra: 'not json\n' + JSON.stringify(sessionHeader('p1', 'C:/plain', now - DAY)) + '\n' + JSON.stringify(toolCall(now - DAY, 'read')) + '\n' })
    const result = await scanAdaptiveHistory({ home, now })
    assert.equal(result.files, 3)
    assert.equal(result.skippedFiles, 2)
    assert.equal(result.badLines, 1)
    assert.equal(result.complete, false)
    assert.equal(result.projects[adaptiveProjectKey('C:/plain')].tools.read.recent, 1)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('reads plain jsonl logs and tolerates torn or corrupt zstd frames', async () => {
  const now = 1_800_000_000_000
  const home = fixture(now)
  try {
    putSession(home, 'plain', 'p1', [sessionHeader('p1', 'C:/plain', now), toolCall(now - DAY, 'read')], { compressed: false })
    putSession(home, 'bad', 'b1', [sessionHeader('b1', 'C:/bad', now)], { compressed: true })
    writeFileSync(join(home, 'sessions', 'bad', 'b1', 'session.v4.jsonl.zstd'), Buffer.from([1, 2, 3, 4, 5]))
    const result = await scanAdaptiveHistory({ home, now })
    assert.equal(result.files, 2)
    assert.equal(result.projects[adaptiveProjectKey('C:/plain')].tools.read.recent, 1)
    assert.equal(result.badFrames, 1)
    assert.ok(result.skippedFiles >= 1)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('zstd frame scan and decode agree with node zstd on concatenated frames', async () => {
  const a = zstdCompressSync(Buffer.from('{"type":"x"}\n'))
  const b = zstdCompressSync(Buffer.from('{"type":"y"}\n'))
  const both = Buffer.concat([a, b])
  const scan = scanZstdFrames(both)
  assert.equal(scan.frames.length, 2)
  const decoded = await decodeSessionLog(both)
  assert.equal(decoded.text, '{"type":"x"}\n{"type":"y"}\n')
  assert.equal(decoded.badFrames, 0)
  assert.equal((await decodeSessionLog(both.subarray(0, both.length - 2))).text, '{"type":"x"}\n')
})

test('a corrupt frame after valid frames still decodes the valid prefix', async () => {
  const good = zstdCompressSync(Buffer.from('{"type":"x"}\n'))
  const mixed = Buffer.concat([good, Buffer.from([0, 0, 0, 0, 0])])
  const decoded = await decodeSessionLog(mixed)
  assert.equal(decoded.text, '{"type":"x"}\n')
  assert.equal(decoded.badFrames, 1)
  const scan = scanZstdFrames(mixed)
  assert.equal(scan.frames.length, 1)
  assert.ok(scan.error)
})

test('a torn trailing frame keeps valid prefix counts but marks the scan incomplete', async () => {
  const now = 1_800_000_000_000
  const home = fixture(now)
  try {
    const cwd = 'C:/torn'
    const dir = join(home, 'sessions', 'torn', 't1')
    mkdirSync(dir, { recursive: true })
    const prefix = zstdCompressSync(Buffer.from(JSON.stringify(sessionHeader('t1', cwd, now)) + '\n'
      + JSON.stringify(toolCall(now - DAY, 'read')) + '\n'))
    const torn = zstdCompressSync(Buffer.from('{"type":"tool/call"}\n')).subarray(0, 6)
    writeFileSync(join(dir, 'session.v4.jsonl.zstd'), Buffer.concat([prefix, torn]))
    const decoded = await decodeSessionLog(Buffer.concat([prefix, torn]))
    assert.equal(decoded.torn, true)
    assert.equal(decoded.badFrames, 0)
    const result = await scanAdaptiveHistory({ home, now })
    assert.equal(result.torn, 1)
    assert.equal(result.complete, false)
    const project = result.projects[adaptiveProjectKey(cwd)]
    assert.equal(project.tools.read.recent, 1, 'complete frames before the torn frame are still counted')
    assert.equal(project.complete, false)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('output budget stops a high-ratio decompression instead of materialising it', async () => {
  const big = zstdCompressSync(Buffer.from('x'.repeat(10_000)))
  const decoded = await decodeSessionLog(big, { maxOutputBytes: 100 })
  assert.equal(decoded.oversized, true)
  assert.equal(decoded.text, '')
})

test('the file limit is applied after filtering stale logs and prefers newer logs', async () => {
  const now = 1_800_000_000_000
  const home = fixture(now)
  try {
    const oldPath = putSession(home, 'a-old', 's1', [sessionHeader('s1', 'C:/old', now), toolCall(now - DAY, 'read')])
    utimesSync(oldPath, new Date(now - 100 * DAY), new Date(now - 100 * DAY))
    putSession(home, 'z-new', 's2', [sessionHeader('s2', 'C:/new', now), toolCall(now - DAY, 'read')])
    const result = await scanAdaptiveHistory({ home, now, maxFiles: 1 })
    assert.equal(result.files, 1)
    assert.ok(result.projects[adaptiveProjectKey('C:/new')])
    assert.equal(result.projects[adaptiveProjectKey('C:/old')], undefined)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('PTC dispatch of a toolbox target counts the target name, not toolbox', async () => {
  const now = 1_800_000_000_000
  const home = fixture(now)
  try {
    const cwd = 'C:/ptc-toolbox'
    putSession(home, 'ptc', 's1', [
      sessionHeader('s1', cwd, now),
      { type: 'tool/ptc-dispatch-start', time: now - DAY, data: { subCallId: 't1', name: 'toolbox', arguments: { action: 'call', tool: 'target_tool', arguments: {} } } },
      { type: 'tool/ptc-dispatch', time: now - DAY + 1, data: { subCallId: 't1', name: 'toolbox', arguments: { action: 'call', tool: 'target_tool', arguments: {} } } },
    ])
    const result = await scanAdaptiveHistory({ home, now })
    const project = result.projects[adaptiveProjectKey(cwd)]
    assert.equal(project.tools.target_tool.recent, 1)
    assert.equal(project.tools.toolbox, undefined)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('a lookback older than the count window still measures demote idle days', async () => {
  const now = 1_800_000_000_000
  const home = fixture(now)
  try {
    const cwd = 'C:/lookback'
    const oldPath = putSession(home, 'lb', 's1', [sessionHeader('s1', cwd, now), toolCall(now - 45 * DAY, 'old_tool')])
    utimesSync(oldPath, new Date(now - 45 * DAY), new Date(now - 45 * DAY))
    const scan = await scanAdaptiveHistory({ home, now, settings: { windows: [7, 30], demoteIdleDays: 60 } })
    const project = scan.projects[adaptiveProjectKey(cwd)]
    assert.equal(project.tools.old_tool.lastAt, now - 45 * DAY)
    assert.equal(project.tools.old_tool.history, 0)
    const settings = { ...normalizeAdaptiveConfig({ enabled: true, dryRun: false }), minSamples: 0, minSessions: 0, demoteIdleDays: 60 }
    const kept = evaluateAdaptiveProject({ ...project, promoted: ['old_tool'] }, settings, now)
    assert.ok(kept.promoted.includes('old_tool'))
    assert.ok(!kept.decisions.some(d => d.action === 'demote'))
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('a readdir failure marks the scan incomplete', async () => {
  const now = 1_800_000_000_000
  const home = join(tmpdir(), 'dsh-lazy-adaptive-missing-' + now)
  const result = await scanAdaptiveHistory({ home, now })
  assert.equal(result.readErrors, 1)
  assert.equal(result.complete, false)
})

test('dual-window policy promotes only recent hot tools and demotes only idle automatic promotions', () => {
  const now = 1_800_000_000_000
  const settings = normalizeAdaptiveConfig({ enabled: true, dryRun: false })
  const stats = {
    calls: { recent: 12, history: 260 }, sessions: { recent: 4, history: 8 },
    promoted: ['old_idle', 'old_active'],
    tools: {
      hot_tool: { recent: 5, recentSessions: 2, history: 10, historySessions: 3, lastAt: now - DAY },
      warm_tool: { recent: 1, recentSessions: 1, history: 300, historySessions: 8, lastAt: now - DAY },
      old_idle: { recent: 0, recentSessions: 0, history: 0, historySessions: 0, lastAt: 0 },
      old_active: { recent: 0, recentSessions: 0, history: 5, historySessions: 2, lastAt: now - 10 * DAY },
      always_block: { recent: 9, recentSessions: 3, history: 9, historySessions: 3, lastAt: now - DAY },
    },
  }
  const result = evaluateAdaptiveProject(stats, { ...settings, neverPromote: ['always_block'] }, now)
  assert.deepEqual(result.promoted, ['hot_tool', 'old_active'])
  assert.ok(result.decisions.some(d => d.tool === 'hot_tool' && d.action === 'promote'))
  assert.ok(result.decisions.some(d => d.tool === 'old_idle' && d.action === 'demote' && d.reason === 'idle'))
  assert.ok(!result.decisions.some(d => d.tool === 'always_block' && d.action === 'promote'), 'neverPromote wins')
  assert.ok(!result.decisions.some(d => d.tool === 'warm_tool' && d.action === 'promote'), 'below threshold stays as is')
  assert.equal(result.eligible, true)
  const blockedPrevious = evaluateAdaptiveProject({ ...stats, promoted: [...stats.promoted, 'always_block'] }, { ...settings, neverPromote: ['always_block'] }, now)
  assert.ok(!blockedPrevious.promoted.includes('always_block'), 'neverPromote also withdraws a cached promotion')
  assert.ok(blockedPrevious.decisions.some(d => d.tool === 'always_block' && d.action === 'demote' && d.reason === 'never-promote'))
})

test('a project below minSamples has no new promotion candidates and keeps previous promotions', () => {
  const now = 1_800_000_000_000
  const settings = normalizeAdaptiveConfig({ enabled: true, dryRun: false })
  const stats = {
    calls: { recent: 2, history: 2 }, sessions: { recent: 1, history: 1 },
    promoted: ['kept_tool'],
    tools: {
      hot: { recent: 2, recentSessions: 1, history: 2, historySessions: 1, lastAt: now },
      kept_tool: { recent: 0, recentSessions: 0, history: 0, historySessions: 0, lastAt: 0 },
    },
  }
  const result = evaluateAdaptiveProject(stats, settings, now)
  assert.equal(result.eligible, false)
  assert.deepEqual(result.promoted, ['kept_tool'])
  assert.ok(!result.decisions.some(d => d.action === 'promote'))
})

test('a cap keeps active previous promotions before new candidates and an incomplete scan never demotes', () => {
  const now = 1_800_000_000_000
  const settings = normalizeAdaptiveConfig({ enabled: true, dryRun: false, maxPromoted: 1 })
  const stats = {
    calls: { recent: 20, history: 260 }, sessions: { recent: 4, history: 8 }, promoted: ['a'],
    tools: {
      a: { recent: 5, recentSessions: 2, history: 10, historySessions: 2, lastAt: now - DAY },
      z: { recent: 9, recentSessions: 3, history: 20, historySessions: 3, lastAt: now - DAY },
    },
  }
  const capped = evaluateAdaptiveProject(stats, settings, now)
  assert.deepEqual(capped.promoted, ['a'], 'the active existing promotion keeps its slot')
  assert.ok(!capped.decisions.some(d => d.action === 'promote' && d.tool === 'z'))
  const incomplete = evaluateAdaptiveProject({ ...stats, complete: false }, settings, now)
  assert.ok(incomplete.promoted.includes('a'))
  assert.ok(incomplete.decisions.some(d => d.tool === 'a' && d.action === 'keep' && d.reason === 'incomplete-scan'))
})

test('previous promotions dropped by maxPromoted are recorded as cap-exceeded demotions', () => {
  const now = 1_800_000_000_000
  const settings = normalizeAdaptiveConfig({ enabled: true, dryRun: false, maxPromoted: 1 })
  const stats = {
    calls: { recent: 20, history: 260 }, sessions: { recent: 4, history: 8 }, promoted: ['a', 'b'],
    tools: {
      a: { recent: 5, recentSessions: 2, history: 10, historySessions: 2, lastAt: now - DAY },
      b: { recent: 8, recentSessions: 3, history: 20, historySessions: 3, lastAt: now - DAY },
    },
  }
  const result = evaluateAdaptiveProject(stats, settings, now)
  assert.deepEqual(result.promoted, ['b'], 'only one previous promotion fits the cap')
  assert.ok(result.decisions.some(d => d.tool === 'b' && d.action === 'keep' && d.reason === 'active'))
  assert.ok(result.decisions.some(d => d.tool === 'a' && d.action === 'demote' && d.reason === 'cap-exceeded'))
  assert.ok(!result.decisions.some(d => d.tool === 'a' && d.action === 'keep'), 'a dropped item is not displayed as kept')
})

test('a cached overlay applies the current neverPromote and maxPromoted limits', () => {
  const now = 1_800_000_000_000
  const home = fixture(now)
  try {
    const key = adaptiveProjectKey('C:/capped')
    const path = adaptiveStorePath(home)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify({ version: 1, updatedAt: 1, scan: null,
      projects: { [key]: { key, cwd: 'C:/capped', promoted: ['alpha', 'beta'], decisions: [] } } }))
    const capped = createAdaptiveTuning({ enabled: true, dryRun: false, maxPromoted: 1 }, { home, now: () => now })
    assert.deepEqual(capped.overlayMap()[key].promote, ['alpha'], 'cached promotions are capped before use')
    const filtered = createAdaptiveTuning({ enabled: true, dryRun: false, maxPromoted: 1, neverPromote: ['alpha'] }, { home, now: () => now })
    assert.deepEqual(filtered.overlayMap()[key].promote, ['beta'], 'neverPromote is filtered before applying the cap')
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('refresh persists an atomic overlay, a fresh instance reads it, and clear rolls it back', async () => {
  const now = 1_800_000_000_000
  const { home, cwd } = usageFixture(now)
  try {
    const tuning = createAdaptiveTuning({ enabled: true, dryRun: false, minSamples: 5, minSessions: 1, promoteMinCalls: 2, promoteMinSessions: 1 }, { home, now: () => now })
    assert.equal(tuning.overlayMap(), undefined, 'no cache before the first refresh')
    const after = await tuning.refresh()
    const key = adaptiveProjectKey(cwd)
    assert.ok(after.projects.some(p => p.key === key))
    assert.deepEqual(tuning.overlayMap()[key].promote, ['cua', 'read'])
    const saved = JSON.parse(readFileSync(adaptiveStorePath(home), 'utf8'))
    assert.equal(saved.version, 1)
    assert.ok(Array.isArray(saved.projects[key].promoted))
    assert.ok(typeof saved.projects[key].toolHash === 'string')
    assert.ok(saved.projects[key].window.from < saved.projects[key].window.to)
    rmSync(join(home, 'sessions'), { recursive: true, force: true })
    const afterMissing = await tuning.refresh()
    assert.ok(afterMissing.projects.some(p => p.key === key), 'a project absent from scan keeps its old overlay')
    assert.deepEqual(tuning.overlayMap()[key].promote, ['cua', 'read'])

    const fresh = createAdaptiveTuning({ enabled: true, dryRun: false, minSamples: 5, minSessions: 1, promoteMinCalls: 2, promoteMinSessions: 1 }, { home, now: () => now })
    assert.equal(fresh.snapshot().updatedAt, now)
    assert.deepEqual(fresh.overlayMap(), tuning.overlayMap(), 'cache is read before any new scan')
    assert.deepEqual(fresh.clear().projects, [])
    assert.equal(fresh.overlayMap(), undefined)

    // A refresh started before a clear must not swallow the next refresh.
    putSession(home, 'again', 's3', [sessionHeader('s3', cwd, now), toolCall(now - DAY, 'read'), toolCall(now - DAY, 'read')])
    const first = fresh.refresh()
    fresh.clear()
    const second = fresh.refresh()
    assert.notEqual(first, second, 'a new refresh starts instead of reusing the pre-clear in-flight scan')
    const results = await Promise.all([first, second])
    assert.match(results[0].error ?? '', /superseded/, 'a superseded refresh is reported as a failure')
    assert.ok(fresh.snapshot().projects.length > 0)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('dry run records the candidates but never produces an overlay; corrupt JSON falls back safely', async () => {
  const now = 1_800_000_000_000
  const { home } = usageFixture(now)
  try {
    const dry = createAdaptiveTuning({ enabled: true, dryRun: true, minSamples: 5, minSessions: 1, promoteMinCalls: 2, promoteMinSessions: 1 }, { home, now: () => now })
    const state = await dry.refresh()
    assert.equal(state.mode, 'dry')
    assert.equal(dry.overlayMap(), undefined)
    const key = adaptiveProjectKey('C:\\work\\alpha')
    assert.ok(state.projects.find(p => p.key === key).decisions.some(d => d.action === 'promote' && d.tool === 'read'))

    const path = adaptiveStorePath(home)
    writeFileSync(path, '{ not json')
    const broken = createAdaptiveTuning({ enabled: true, dryRun: false }, { home, now: () => now })
    assert.match(broken.snapshot().error, /profile/)
    assert.deepEqual(broken.snapshot().projects, [])
    assert.equal(broken.overlayMap(), undefined)
    await broken.refresh()
    assert.equal(readFileSync(path, 'utf8'), '{ not json', 'a read error never gets overwritten by a refresh')
    writeFileSync(path, JSON.stringify({ version: 1, updatedAt: 1, scan: null, projects: {} }))
    const recovered = await broken.refresh()
    assert.equal(recovered.error, undefined, 'a recovered profile can be scanned again')
    assert.equal(recovered.updatedAt, now)
    writeFileSync(path, JSON.stringify({ version: 1, updatedAt: 1, scan: null, projects: { '/work/': null } }))
    const invalidProject = createAdaptiveTuning({ enabled: true, dryRun: false }, { home, now: () => now })
    assert.match(invalidProject.snapshot().error, /profile/)
    assert.deepEqual(invalidProject.snapshot().projects, [])
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('an adaptive overlay applies only to its own project and a snapshot is frozen for the session', () => {
  const index = new Map(['toolbox', 'read', 'weather'].map(name => [name, { name, description: name }]))
  const registry = { conditionalNames: () => new Set() }
  let overlays = { 'c:\\work\\': { promote: ['weather'] } }
  const visibility = createVisibility({ get: () => undefined }, registry,
    { toolName: 'toolbox', eager: [], autoEager: true, hideOthers: true }, {}, { overlayMap: () => overlays })
  const selection = { eager: [], groups: {}, tools: {}, categories: {}, presets: {} }
  const snapshot = visibility.snapshot(selection, '')
  assert.ok(visibility.resolve(snapshot, index, undefined, undefined, 'c:\\work\\').has('weather'))
  assert.ok(!visibility.resolve(snapshot, index, undefined, undefined, 'd:\\other\\').has('weather'))
  overlays = { 'c:\\work\\': { promote: ['bash'] } }
  assert.ok(visibility.resolve(snapshot, index, undefined, undefined, 'c:\\work\\').has('weather'), 'existing snapshot stays frozen')
  assert.ok(!visibility.resolve(snapshot, index, undefined, undefined, 'c:\\work\\').has('bash'))
  assert.ok(!visibility.resolve(visibility.snapshot(selection, ''), index, undefined, undefined, 'c:\\work\\').has('weather'), 'a later snapshot sees the next overlay')
  overlays = { 'c:\\work\\': { promote: ['weather'] } }
  const autoOnly = visibility.snapshot(selection, '')
  assert.ok(visibility.resolve(autoOnly, index, undefined, undefined, 'c:\\work\\').has('weather'),
    'an auto promotion is visible without manual rules')
  const lazy = visibility.snapshot({ ...selection, tools: { weather: 'lazy' } }, '')
  assert.ok(!visibility.resolve(lazy, index, undefined, undefined, 'c:\\work\\').has('weather'),
    'a manual lazy choice keeps priority over the overlay')
})
