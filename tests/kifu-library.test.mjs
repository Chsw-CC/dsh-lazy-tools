import assert from 'node:assert/strict'
import {
  appendFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  addEdge, addUserNode, clearDirty, createGraph, deltaFromDirty, encodeDeltaFrame,
  mergeNodeInto, settleEdge, sha, toJSON,
} from '../compact/src/rooms/kifu-model.mjs'
import { sessionPaths } from '../compact/src/rooms/kifu-persist.mjs'
import { estimateFoldCostUsd, foldMarksForUi } from '../compact/src/ui.mjs'
import { readKifuLibrary } from '../lib/kifu-library.js'

async function fixture(run) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'kifu-library-'))
  try { await run(join(dir, 'chess-context'), dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}

function save(root, g, id = g.sessionId) {
  const paths = sessionPaths(root, id)
  mkdirSync(paths.dir, { recursive: true })
  const text = toJSON(g)
  writeFileSync(paths.graphFile, text)
  clearDirty(g)
  return { ...paths, hash: sha(text).slice(0, 16) }
}

function snapshot(root) {
  return readdirSync(root, { recursive: true }).sort().map(name => {
    const path = join(root, name)
    const stat = statSync(path)
    return [name, stat.mtimeMs, stat.isFile() ? sha(readFileSync(path)) : null]
  })
}

test('an absent or empty library stays empty, even when a selection fails', () => fixture(async root => {
  const empty = {
    selected: '', skipped: 0, sessions: [], latest: null, foldMarks: [],
    today: { sessions: 0, folds: 0, shadowed: 0, costKnown: 0, costUsd: 0, truncated: 0, inputTruncated: 0 },
  }
  assert.deepEqual(await readKifuLibrary(root), empty)
  await assert.rejects(readKifuLibrary(root, '../missing'), /未找到/)
  assert.equal(existsSync(root), false)
  mkdirSync(join(root, 'sessions'), { recursive: true })
  assert.deepEqual(await readKifuLibrary(root), empty)
}))

test('v1.20.1 wire format and v3 coexist, replaying real upserts, deletes, scalars and resolved failures', () => fixture(async root => {
  const g = createGraph({ sessionId: 'session-1', cwd: root })
  const from = addUserNode(g, { seq: 1, text: 'SECRET original' })
  const bad = addEdge(g, { from, action: 'SECRET action', evidence: 2 })
  settleEdge(g, bad, { result: 'failure', errorSnippet: 'SECRET failure' })
  const old = save(root, g)
  assert.equal(JSON.parse(readFileSync(old.graphFile)).version, 1)
  const at = new Date().setHours(12, 0, 0, 0)
  const usage = { inputTokens: 101, outputTokens: 5, cacheReadTokens: 50, totalTokens: 156, model: 'test-pro', raw: 'SECRET' }
  const mark = { at, usage, trigger: 'pressure', seqStart: 1, seqEnd: 5, shadowedTokens: 500, summaryChars: 42,
    finishReason: 'max_tokens', inputTruncated: true, truncated: false, summary: 'SECRET' }
  const next = addUserNode(g, { seq: 3, text: 'SECRET next' })
  const good = addEdge(g, { from: next, action: 'SECRET action', evidence: { start: 4, end: 5 } })
  settleEdge(g, good, { result: 'success' })
  writeFileSync(old.deltaFile, encodeDeltaFrame(old.hash, deltaFromDirty(g)))
  clearDirty(g)
  mergeNodeInto(g, next, from)
  Object.assign(g, { foldCount: 1, foldMarks: [mark], checkpointSeq: 6, lastFoldTotalTokens: 87, lastFoldUsage: usage })
  appendFileSync(old.deltaFile, encodeDeltaFrame(old.hash, deltaFromDirty(g)))

  const v3 = createGraph({ sessionId: 'session-3' })
  const id = addUserNode(v3, { seq: 1, text: 'SECRET' })
  v3.historyHandoffs = [{ edgeId: addEdge(v3, { from: id }), callId: 'SECRET' }]
  v3.foldCount = 2
  v3.foldMarks = [{ at: at - 86400000, shadowedTokens: 100 }, { at: at - 10, trigger: 'archive-offline', truncated: true }]
  const current = save(root, v3)
  assert.equal(JSON.parse(readFileSync(current.graphFile)).version, 3)
  utimesSync(old.deltaFile, at / 1000 + 86400, at / 1000 + 86400)
  const before = snapshot(root)
  const all = await readKifuLibrary(root)
  assert.equal(all.skipped, 0)
  assert.equal(all.latest?.session, g.sessionId)
  assert.equal(all.latest.totalAfter, 87)
  assert.equal(all.latest.checkpointSeq, 6)
  assert.equal(all.latest.lastUsage.model, usage.model)
  assert.equal(all.latest.lastFold.seqEnd, 5)
  assert.deepEqual(all.sessions[0], { id: g.sessionId, updatedAt: statSync(old.deltaFile).mtimeMs,
    nodes: 1, edges: 2, failures: 1, resolvedFailures: 1, foldCount: 1, incomplete: false })
  assert.equal(all.sessions[1].incomplete, false)
  assert.deepEqual(all.foldMarks[0], { ...foldMarksForUi([mark])[0], session: g.sessionId })
  assert.deepEqual(all.today, { sessions: 2, folds: 2, shadowed: 500, costKnown: 1,
    costUsd: estimateFoldCostUsd(usage, usage.model, { at }), truncated: 2, inputTruncated: 1 })
  assert.ok(!JSON.stringify(all).includes('SECRET') && !JSON.stringify(all).includes(JSON.stringify(root)))
  const selected = await readKifuLibrary(root, v3.sessionId)
  assert.equal(selected.selected, v3.sessionId)
  assert.equal(selected.latest.session, v3.sessionId)
  assert.deepEqual(selected.sessions, all.sessions)
  assert.deepEqual(selected.foldMarks.map(m => m.session), [v3.sessionId, v3.sessionId])
  assert.equal(selected.today.folds, 1)
  assert.equal(selected.today.costKnown, 0)
  assert.deepEqual(snapshot(root), before)
}))

test('damaged tails keep only the valid prefix, no repairs, backup, truncation or marker cleanup', () => fixture(async root => {
  for (const name of ['checksum', 'partial', 'invalid', 'unsupported', 'stale']) {
    const g = createGraph({ sessionId: name })
    const paths = save(root, g)
    addUserNode(g, { seq: 1, text: 'kept' })
    const first = encodeDeltaFrame(paths.hash, deltaFromDirty(g))
    clearDirty(g)
    addUserNode(g, { seq: 2, text: 'not applied' })
    const delta = deltaFromDirty(g)
    const next = encodeDeltaFrame(paths.hash, delta)
    const corrupt = {
      checksum: next.replace('not applied', 'bad checksum'), partial: next.slice(0, -12),
      invalid: encodeDeltaFrame(paths.hash, { ...delta, delNodes: {} }),
      unsupported: encodeDeltaFrame(paths.hash, { ...delta, v: 2 }),
      stale: encodeDeltaFrame('aaaaaaaaaaaaaaaa', delta),
    }[name]
    writeFileSync(paths.deltaFile, name === 'stale' ? corrupt : first + corrupt + '\n' + next)
  }
  for (const [id, extra] of [['pending', { historyPending: 6 }], ['boundary', { historyBoundary: { seq: 9 } }],
    ['marker', {}], ['cleanup', {}], ['mismatch', {}]]) {
    const p = save(root, { ...createGraph({ sessionId: id }), ...extra })
    if (id === 'marker') writeFileSync(p.historyIncompleteFile, '{"version":1}')
    if (id === 'cleanup' || id === 'mismatch') writeFileSync(p.historyIncompleteFile,
      JSON.stringify({ version: 1, pendingCleanup: true, baseHash: id === 'cleanup' ? p.hash : 'bad' }))
  }
  const before = snapshot(root)
  const data = await readKifuLibrary(root)
  assert.equal(data.sessions.length, 10)
  for (const row of data.sessions) {
    assert.equal(row.incomplete, !['stale', 'cleanup'].includes(row.id), row.id)
    assert.equal(row.nodes, ['checksum', 'partial', 'invalid', 'unsupported'].includes(row.id) ? 1 : 0, row.id)
  }
  assert.deepEqual(snapshot(root), before)
}))

test('unowned, invalid, oversized and linked files cannot supply graph or journal data', () => fixture(async (root, dir) => {
  const safe = save(root, createGraph({ sessionId: 'safe' }))
  const linked = save(root, createGraph({ sessionId: 'linked' }))
  const huge = save(root, createGraph({ sessionId: 'huge' }))
  truncateSync(huge.graphFile, 17 * 1024 * 1024)
  const broken = save(root, createGraph({ sessionId: 'broken' }))
  writeFileSync(broken.graphFile, '{SECRET')
  save(root, createGraph({ sessionId: 'other' }), 'wrong')
  save(root, createGraph({ sessionId: 'a/b' }), 'a_b')
  save(root, { ...createGraph({ sessionId: 'future' }), version: 2 })
  save(root, { ...createGraph({ sessionId: 'badV3' }), version: 3 })
  save(root, { ...createGraph({ sessionId: 'badShape' }), edges: [] })
  const outside = save(join(dir, 'outside'), createGraph({ sessionId: 'junction' }))
  symlinkSync(outside.dir, join(root, 'sessions', 'junction'), 'junction')
  linkSync(linked.graphFile, join(dir, 'linked-copy'))
  const delta = join(dir, 'foreign-frame')
  writeFileSync(delta, encodeDeltaFrame(safe.hash, { v: 1, scalars: { foldCount: 88 } }))
  linkSync(delta, safe.deltaFile)
  const library = await readKifuLibrary(root)
  assert.equal(library.skipped, 9)
  assert.deepEqual(library.sessions.map(s => s.id), ['safe'])
  assert.equal(library.sessions[0].incomplete, true)
  assert.equal(library.sessions[0].foldCount, 0)
  for (const id of ['wrong', 'a_b', '..', '../outside', 'junction', {}, null]) {
    await assert.rejects(readKifuLibrary(root, id), { message: '未找到所选棋谱会话' })
  }
  const alias = join(dir, 'alias')
  symlinkSync(root, alias, 'junction')
  await assert.rejects(readKifuLibrary(alias), { message: '无法安全读取棋谱目录' })
}))

test('foreign and stale frames never promote an old session, a fresh delta is visible on the next scan', () => fixture(async root => {
  const p = save(root, createGraph({ sessionId: 'old' }))
  utimesSync(p.graphFile, 100, 100)
  const current = save(root, createGraph({ sessionId: 'current' }))
  utimesSync(current.graphFile, 200, 200)
  const frame = { v: 1, scalars: { foldCount: 9 } }
  writeFileSync(p.deltaFile, encodeDeltaFrame('aaaaaaaaaaaaaaaa', frame))
  const stale = await readKifuLibrary(root)
  assert.equal(stale.latest.session, 'current')
  assert.equal(stale.sessions[1].incomplete, false)
  writeFileSync(p.deltaFile, encodeDeltaFrame(p.hash, { ...frame, sessionId: 'current' }))
  const foreign = await readKifuLibrary(root)
  assert.equal(foreign.latest.session, 'current')
  assert.equal(foreign.sessions[1].incomplete, true)
  assert.equal(foreign.sessions[1].foldCount, 0)
  writeFileSync(p.deltaFile, encodeDeltaFrame(p.hash, frame))
  appendFileSync(p.deltaFile, Buffer.from([0xff]))
  const fresh = await readKifuLibrary(root)
  assert.equal(fresh.latest.session, 'old')
  assert.equal(fresh.latest.foldCount, 9)
  assert.equal(fresh.sessions[0].incomplete, true)
}))

test('only the newest 20 redacted marks are returned, all available marks still count for today', () => fixture(async root => {
  const at = new Date().setHours(12, 0, 0, 0)
  for (const offset of [0, 1]) {
    const g = createGraph({ sessionId: `s${offset}` })
    g.lastFoldUsage = { inputTokens: 'SECRET', model: '/SECRET', provider: { secret: 'SECRET' } }
    g.foldMarks = Array.from({ length: 20 }, (_, i) => ({ at: at + i * 2 + offset,
      trigger: 'SECRET', finishReason: 'SECRET', usage: { totalTokens: 'SECRET' }, text: 'SECRET' }))
    g.foldMarks.unshift({ at: '/SECRET', usage: null })
    save(root, g)
  }
  const result = await readKifuLibrary(root)
  assert.equal(result.today.folds, 40)
  assert.equal(result.today.costKnown, 0)
  assert.deepEqual(result.foldMarks.map(mark => mark.at), Array.from({ length: 20 }, (_, i) => at + 39 - i))
  assert.equal(JSON.stringify(result).includes('SECRET'), false)
}))
