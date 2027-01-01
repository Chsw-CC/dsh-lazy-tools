import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { createCompression, compressionSettings } from '../lib/compression.js'
import { outputKind, filterOutput } from '../lib/output-filters.js'
import { estimateTokens } from '../lib/catalog.js'

const many = (fn, count = 90) => Array.from({ length: count }, (_, i) => fn(i)).join('\n')
const tests = many(i => '(pass) formats number ' + i + ' in the UI [1.23ms]') + '\n90 pass\n0 fail'
const result = text => ({ isError: false, content: [{ type: 'text', text }], value: text })
const accepted = { kind: 'accept', additionalContexts: [{ role: 'user', content: 'retained' }] }
const ticket = text => text.match(/query:"([a-f\d]{24})"/)?.[1]
function fixture(config, saved) {
  const agent = { session: { id: 's1' } }
  const scope = new Map(['bash', 'pwsh', 'ops_bash', 'toolbox', 'run_tests', 'weather', 'read', 'ui_render', 'build_log'].map(name => [name, { name }]))
  const policy = createCompression({ toolName: 'toolbox', config, saved,
    resolve: name => scope.get(name), protectedTool: name => name === 'ui_render' })
  const exec = (name = 'bash', extra) => ({ name, agent, token: Symbol('dispatch'), arguments: { command: 'bun test' }, ...extra })
  async function emit(call, original, downstream = accepted) {
    const decision = await policy.post(call, original, async () => downstream)
    const final = decision.content ? { ...original, content: decision.content } : original
    policy.observe(call, final)
    return { decision, text: final.content?.[0]?.text, value: final.value }
  }
  return { agent, scope, policy, exec, emit }
}

test('command classification respects structured modes, chained output and unknown flags', () => {
  for (const [command, kind] of [
    ['git -C "path with spaces" diff', 'diff'], ['git status', 'status'], ['git log -12', 'log'],
    ['CI=true npm test', 'tests'], ['bun test tests/', 'tests'], ['npx vitest run', 'tests'],
    ['python3 -m pytest', 'tests'], ['go test ./...', 'tests'], ['cargo test', 'tests'],
    ['PATH=/c/Program/node/bin:$PATH; bun test tests/', 'tests'], ['export PATH=/usr/local/bin:$PATH; git diff', 'diff'],
    ['pnpm run lint', 'lint'], ['npx eslint src', 'lint'], ['pnpm install', 'build'], ['npm ci', 'build'],
    ['rg hello src', 'matches'], ['git grep test', 'matches'],
    // A directory change or an exported variable prints nothing, so the chain
    // still renders the plain output of the one command that does.
    ['cd lib && git log -5', 'log'], ['cd /tmp && git status', 'status'], ['export CI=1 && bun test', 'tests'],
    // A pipe into a pass-through reader forwards the same text.
    ['git log | head -n 40', 'log'], ['git diff | tail -50', 'diff'], ['rg foo src | head', 'matches'],
    ['cd lib && git log | head -20', 'log'], ['bun test | cat', 'tests'],
  ]) assert.equal(outputKind('ops_bash', { command }), kind, command)
  for (const command of ['cat data.log', 'echo bun test', 'git log --format=%H', 'git status --porcelain=v2',
    'rg --json foo', 'npm test -- --reporter=json', 'git diff --numstat',
    // Two commands that print different shapes cannot share one filter.
    'bun test && git status', 'cd lib && git log && bun test',
    // Anything that rewrites the text, backgrounds a job or spans lines is refused.
    'PATH=/bin:$PATH; bun test; echo result', 'PATH=$(whoami); bun test', 'npm test\ncat file',
    'git diff $(echo arg)', 'npm test > out', 'git diff | head > out', 'npm test &', 'git log | grep fix',
    'git log | head | wc -l', 'git log --format=%H | head']) {
    assert.equal(outputKind('bash', { command }), undefined, command)
  }
})

test('pwsh classifies only plain single commands into the known formatters', () => {
  for (const [command, kind] of [
    ['git status', 'status'], ['git log -12', 'log'], ['git -C "C:\\repo path" diff', 'diff'],
    ['  bun test tests/  ', 'tests'], ['npm test', 'tests'], ['cargo test', 'tests'],
    ['go test ./...', 'tests'], ['pnpm run lint', 'lint'], ['npm run build', 'build'],
    ['rg hello src', 'matches'], ['git grep test', 'matches'],
  ]) assert.equal(outputKind('pwsh', { command }), kind, command)
  for (const command of [
    '', 'Get-ChildItem', 'Select-String foo src', 'git log | Select-Object -First 20',
    'git log | head -n 40', 'cd lib && git log -5', 'Set-Location lib; git status',
    '$env:CI=1; bun test', 'bun test > out.txt', 'git diff $(echo arg)',
    'npm test &', 'npm test\ngit status', 'git log --format=%H', 'rg --json foo',
    'Get-Content a.txt | ForEach-Object { $_ }', '@("a","b")',
    // ★ CodeRabbit Round 67 (minor 4): a PowerShell quoted literal reaches Git unchanged -
    //   the structured-output check must see through the quote or the diff formatter would
    //   fold word-diff lines that contain actual changes.
    "git diff '--word-diff=plain'", 'git diff "--word-diff=plain"', 'git log \'--format=medium\'',
    // ★ CodeRabbit Round 68 (minor 3): PowerShell treats CURLY quotes as string quotes too.
    'git diff ‘--word-diff=plain’', 'git diff “--word-diff=plain”',
    // ★ CodeRabbit Round 69 (minor): quote SPLICING inside a token assembles the flag
    //   (--word'-diff=plain' becomes --word-diff=plain) - conservatively unclassifiable.
    "git diff --word'-diff=plain'",
    // ★ CodeRabbit Round 70 (minor): Git accepts unambiguous long-option ABBREVIATIONS -
    //   --color-word=. enables --color-words, so a proper prefix of a structured flag is
    //   conservatively unclassifiable.
    'git diff --color-word=.', 'git log --for=medium',
    // ★ CodeRabbit Round 71 (minor): a FULLY-WRAPPED token reaches Git with its outer quotes
    //   stripped - normalize before the abbreviation check (single, double and curly pairs).
    "git diff '--color-word=.'", 'git diff "--color-word=."',
    'git diff ‘--color-word=.’', 'git diff “--color-word=.”',
    // ★ CodeRabbit Round 72 (minor 6): PowerShell accepts the SAME quote char on both ends
    //   for every quote character (’…’ is a valid string) - same-category wraps normalize too.
    'git diff ’--color-word=.’',
    // ★ CodeRabbit Round 73 (minor 1): PowerShell's quote set also includes U+201A/U+201B/
    //   U+201E - same-char „…„ wraps are valid strings.
    'git diff „--word-diff=plain„',
    // ★ CodeRabbit Round 73 (minor 3): quotes pair by FAMILY - ASCII and curly singles mix.
    "git diff '--color-word=.'",
    // ★ CodeRabbit Round 73 (minor 2): the stop-parsing token --% keeps expanding %NAME%
    //   environment variables after it - conservatively unclassifiable.
    'git diff --% %DIFF_ARGS%',
    // ★ CodeRabbit Round 78 (minor): whitespace INSIDE a quoted token does not split the
    //   argument - '--color-word= .' is one wrapped abbreviation of --color-words.
    "git diff '--color-word= .'",
  ]) assert.equal(outputKind('pwsh', { command }), undefined, command)
})

test('bash also refuses mid-token quote splicing that can assemble structured flags', () => {
  for (const command of [
    "git diff --word'-diff=plain'",
    'git diff --color-word=.',
  ]) assert.equal(outputKind('bash', { command }), undefined, command)
  // A quote that OPENS a token stays supported.
  assert.equal(outputKind('bash', { command: 'git -C "C:/repo path" diff' }), 'diff')
  // ★ CodeRabbit Round 79 (minor 2): a quoted path containing an astral char (emoji) must
  //   not look like a mid-token splice - code-point scan vs UTF-16 length mismatch.
  assert.equal(outputKind('bash', { command: 'git -C "C:/😀 repo" diff' }), 'diff')
  assert.equal(outputKind('pwsh', { command: 'git -C "C:/😀 repo" diff' }), 'diff')
  // Exact non-flag long options and unrelated prefixes stay classifiable.
  assert.equal(outputKind('bash', { command: 'git diff --stat' }), 'diff')
})

test('pwsh stays out of the built-ins by default and compresses plain commands when opted in', async () => {
  const off = fixture({})
  assert.equal(off.policy.snapshot().builtins.includes('pwsh'), false)
  assert.equal((await off.emit(off.exec('pwsh', { arguments: { command: 'bun test tests/' } }), result(tests))).decision, accepted)
  off.policy.dispose()
  const manual = fixture({}, { enabled: true, minChars: 256, include: ['pwsh'], exclude: [] })
  assert.match((await manual.emit(manual.exec('pwsh', { arguments: { command: 'bun test tests/' } }), result(tests))).text,
    /\[90 passing test lines collapsed\]/)
  manual.policy.dispose()
  const on = fixture({ compressionPwsh: true })
  assert.equal(on.policy.snapshot().builtins.includes('pwsh'), true)
  const out = await on.emit(on.exec('pwsh', { arguments: { command: 'bun test tests/' } }), result(tests))
  assert.match(out.text, /\[90 passing test lines collapsed\]/)
  const id = ticket(out.text)
  assert.ok(id)
  assert.equal(on.policy.recall(on.exec('pwsh'), id).text, tests)
  assert.equal(on.policy.snapshot().rows[0].tool, 'pwsh')
  on.policy.dispose()
  const structured = { isError: false, content: [{ type: 'text', text: tests }], value: { exitCode: 0, stdout: { text: tests } } }
  const withExit = fixture({ compressionPwsh: true })
  assert.match((await withExit.emit(withExit.exec('pwsh', { arguments: { command: 'bun test tests/' } }), structured)).text,
    /\[90 passing test lines collapsed\]/)
  withExit.policy.dispose()
})

test('test runners collapse passes only and retain failures, locations, warnings and exits', () => {
  const important = ['FAIL src/a.test.ts:9', 'AssertionError: bad', '  Expected true, received false', '  at Runner (runner.ts:11)',
    '[stderr]', 'npm ERR! missing file', 'Downloading warning: unavailable', '检查失败', '11 passed, 1 failed', '[exit code: 1]']
  const samples = ['\x1b[32m(pass) first\x1b[0m', 'PASS tests/a.js', '✓ addition returns four', 'test works ... ok',
    'ok 2 - arithmetic', '--- PASS: TestBind', 'tests/a.py::test_add PASSED [ 40%]']
  const filtered = filterOutput('tests', [...samples, ...important].join('\r\n'))
  assert.equal(filtered, '[7 passing test lines collapsed]\n' + important.join('\n'))
})

test('git contexts retain every changed line, headers, staged state and commit subjects', () => {
  const diff = ['diff --git a/x b/x', '--- a/x', '+++ b/x', '@@ -1,7 +1,7 @@', ' first', ' a', ' b', ' last', '-old', '+new'].join('\n')
  const summary = filterOutput('diff', diff)
  assert.ok(summary.includes(' first\n[… 2 unchanged lines …]\n last\n-old\n+new'))
  assert.ok(summary.startsWith('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@'))
  const state = filterOutput('status', 'On branch main\nChanges to be committed:\n\tmodified:   file.js\n\tnew file:   x.txt\nChanges not staged:\n\tdeleted:    old.txt')
  assert.equal(state, 'On branch main\nChanges to be committed:\nM file.js\nA x.txt\nChanges not staged:\nD old.txt')
  const log = 'commit ' + 'a'.repeat(40) + '\nAuthor: Alice <demo@example.net>\nDate:   today\n\n    fix the parser\n\n    body'
  assert.match(filterOutput('log', log), /aaaaaaaaaaaa fix the parser — Alice\n    body/)
})

test('path grouping retains match positions, drive letters and all diagnostic messages', () => {
  const m = many(i => 'C:/project/lib/local/module.ts:' + i + ':12:text ' + i, 16)
  const compact = filterOutput('matches', m)
  assert.equal(compact.split('C:/project/lib/local/module.ts').length, 2)
  assert.ok(compact.endsWith('  15:12:text 15'))
  const lint = many(i => 'src/file.ts(' + i + ',4): error TS123: message ' + i, 10)
  const diagnostics = filterOutput('lint', lint)
  assert.equal(diagnostics.split('error TS123').length, 11)
  assert.match(diagnostics, /\(9,4\): error TS123: message 9/)
  const build = filterOutput('build', 'Compiling package\nFetching dependencies\nnpm http fetch GET\nWarning: missing option\nBuild complete')
  assert.equal(build, '[3 progress lines collapsed]\nWarning: missing option\nBuild complete')
})

test('rendering and recall preserve original CRLF and structured shell data and count only actual results', async () => {
  const { exec, policy, emit } = fixture()
  const raw = tests.replaceAll('\n', '\r\n')
  const value = { kind: 'foreground', status: 'completed', exitCode: 0, stdout: { text: raw, truncated: false }, stderr: { text: '' } }
  const out = await emit(exec('ops_bash'), { ...result(raw), value })
  assert.equal(out.value, value)
  assert.equal(out.decision.additionalContexts, accepted.additionalContexts)
  const id = ticket(out.text)
  assert.ok(id)
  assert.deepEqual(policy.snapshot().rows, [{ tool: 'ops_bash', count: 1, input: estimateTokens(raw), output: estimateTokens(out.text), recalls: 0, recovered: 0 }])
  assert.ok(!JSON.stringify(policy.snapshot()).includes('formats number'))
  const call = exec('toolbox', { arguments: { action: 'recall', query: id } })
  const original = policy.recall(call, id)
  assert.deepEqual(original, { ok: true, text: raw })
  const recalled = await emit(call, { ...result(raw), value: original })
  assert.equal(recalled.text, raw)
  assert.equal(policy.snapshot().rows[0].recovered, estimateTokens(raw))
  assert.equal(policy.snapshot().rows[0].recalls, 1)
  policy.dispose()
})

test('never project failed, structured, truncated, protected, tiny, oversized or low-gain text', async () => {
  const { policy, exec, emit, scope } = fixture({ compressionTools: ['bash', 'weather', 'read', 'ui_render'] })
  const raw = result(tests)
  for (const candidate of [
    { ...raw, isError: true }, { ...raw, concludesTurn: true }, { ...raw, value: { status: 'cancelled', cancelled: true } },
    { ...raw, content: [...raw.content, { type: 'image', attachment: 'image' }] },
    { ...raw, value: { permission: {}, exitCode: 1, stdout: tests } },
    { ...raw, value: { exitCode: 0, stdout: { text: tests, truncated: true } } },
    result(JSON.stringify({ details: tests }, null, 2)), result('[\n' + JSON.stringify(tests) + '\n]'), result('<system-reminder>\n' + tests),
    result(tests + '\n[lazy-tools: placeholder]'), result(tests + '\n[output truncated; full output: /temp/log]'),
    result('PASS one\nPASS two\nPASS three\nPASS four'), result(tests.repeat(100)),
    result('ordinary\ncontent\nwith\nno\nknown\nformat\n'.repeat(90)), result('PASS x\n' + 'long line\n'.repeat(160)),
  ]) assert.equal((await emit(exec(), candidate)).decision, accepted)
  for (const call of [exec('weather'), exec('ui_render'), exec('read'), exec('bash', { signal: { aborted: true } }),
    exec('bash', { agent: undefined }), exec('run_code'), exec('toolbox', { arguments: { action: 'schema' } })]) {
    const original = call.name === 'weather' ? { ...raw, value: { data: tests } } : raw
    assert.equal((await emit(call, original)).decision, accepted)
  }
  scope.get('bash').finalizeContent = () => []
  assert.equal((await emit(exec(), raw)).decision, accepted)
  assert.deepEqual(policy.snapshot().rows, [])
})

test('PTC consumes exact child values and only a matching final print is compacted once', async () => {
  const { policy, exec, emit } = fixture()
  for (const altered of [true, false]) {
    const outer = exec('run_code'), nested = exec('toolbox', { parent: { token: outer.token }, arguments: { action: 'call', tool: 'run_tests' } })
    const child = await emit(exec('run_tests', { parent: nested.token }), result(tests))
    assert.equal(child.decision, accepted)
    const forwarded = await emit(nested, { ...result(tests), value: { ok: true, text: tests } })
    assert.equal(forwarded.text, tests)
    const print = altered ? 'custom output\n' + tests : tests + '\n'
    const top = await emit(outer, { ...result(print), value: { logs: [print] } })
    assert.deepEqual(top.value, { logs: [print] })
    if (altered) assert.equal(top.decision, accepted)
    else {
      assert.equal(top.text.split('[lazy-tools:').length, 2)
      assert.equal(policy.recall(exec(), ticket(top.text)).text, print)
    }
  }
  assert.equal(policy.snapshot().rows[0].count, 1)
  assert.equal(policy.snapshot().rows[0].tool, 'run_tests')
  policy.dispose()
})

test('PTC matches independently printed OPS streams, preserving other logs and per-print recall', async () => {
  const { policy, exec, emit } = fixture()
  const outer = exec('run_code')
  const stdout = 'bun test v1.4.4\n', stderr = '\ntests/catalog.test.mjs:\n' + tests + '\n'
  const value = { kind: 'foreground', status: 'completed', exitCode: 0, stdout: { text: stdout }, stderr: { text: stderr } }
  const full = '[cwd: resolvedFrom="main"; cwdSource="explicit"]\n' + stdout + '[stderr]\n' + stderr + '\n[exit code: 0]'
  const child = exec('ops_bash', { parent: { token: outer.token } })
  assert.equal((await emit(child, { ...result(full), value })).decision, accepted)
  const second = tests.replaceAll('formats', 'checks') + '\n'
  await emit(exec('run_tests', { parent: { token: outer.token } }), result(second))
  const logs = ['start\n', stderr + '\n', 'untouched\n', second, 'done\n']
  const printed = await emit(outer, { ...result(logs.join('')), value: { logs } })
  assert.deepEqual(printed.value.logs, logs)
  assert.ok(printed.text.startsWith('start\n\ntests/catalog.test.mjs:\n['))
  assert.ok(printed.text.includes(']\nuntouched\n['))
  assert.ok(printed.text.endsWith(']\ndone\n'))
  const ids = Array.from(printed.text.matchAll(/query:"([a-f\d]{24})"/g), match => match[1])
  assert.deepEqual(ids.map(id => policy.recall(exec(), id).text), [logs[1], logs[3]])
  assert.deepEqual(policy.snapshot().rows.map(row => [row.tool, row.count, row.input]),
    [['ops_bash', 1, estimateTokens(logs[1])], ['run_tests', 1, estimateTokens(logs[3])]])
  policy.dispose()
})

test('PTC skips transformed, truncated, redacted and superseded output, including individual streams', async () => {
  const { policy, exec, emit } = fixture()
  for (const mode of ['transformed', 'redacted', 'truncated', 'overridden', 'failed', 'modified logs']) {
    const outer = exec('run_code')
    const child = exec('ops_bash', { parent: { token: outer.token } })
    const value = { kind: 'foreground', status: 'completed', exitCode: mode === 'failed' ? 1 : 0,
      stdout: { text: 'running' }, stderr: { text: tests } }
    const rendered = mode === 'redacted' ? 'withheld'.repeat(500) : 'running\n[stderr]\n' + tests + '\n[exit code: ' + value.exitCode + ']'
    await emit(child, { ...result(rendered), value })
    const logs = ['start\n', (mode === 'transformed' ? 'extra ' : '') + tests + '\n']
    const printed = { ...result(mode === 'modified logs' ? 'hidden' + logs.join('') : logs.join('')),
      value: { logs, outputTruncated: mode === 'truncated' } }
    const decision = await policy.post(outer, printed, async () => accepted)
    if (mode === 'overridden') {
      const id = ticket(decision.content[0].text)
      policy.observe(outer, result('changed by host'))
      assert.throws(() => policy.recall(outer, id), /unavailable/)
    } else {
      assert.equal(decision, accepted, mode)
      policy.observe(outer, printed)
    }
  }
  assert.deepEqual(policy.snapshot().rows, [])
  policy.dispose()
})

test('downstream policy changes win and an overridden proposal is never retrievable', async () => {
  const { policy, exec, emit } = fixture()
  const changed = result(tests)
  assert.equal(await policy.post(exec(), changed, async () => {
    changed.content[0].text = tests.replaceAll('formats', 'redacts')
    return accepted
  }), accepted)
  for (const decision of [{ kind: 'block', feedback: [] }, { kind: 'accept', content: [] }, { kind: 'accept', value: 'private' }]) {
    assert.equal((await emit(exec(), result(tests), decision)).decision, decision)
  }
  const call = exec()
  const proposal = await policy.post(call, result(tests), async () => accepted)
  const id = ticket(proposal.content[0].text)
  policy.observe(call, result('redacted'))
  assert.throws(() => policy.recall(call, id), /unavailable/)
  assert.equal(policy.snapshot().rows.length, 0)
  await assert.rejects(policy.post(exec(), result(tests), async () => { throw new Error('guard refused') }), /guard refused/)
})

test('compression and recall use the current admission object on each host line', async () => {
  for (const key of ['toolSet', 'toolStep']) {
    const agent = { session: { id: 'a' } }, step = {}, bash = { name: 'bash' }
    const policy = createCompression({ toolName: 'toolbox', protectedTool: () => false,
      resolve: (name, scope, admission) => scope === agent && admission === step ? bash : undefined })
    const exec = { agent, name: 'bash', token: Symbol(), arguments: { command: 'bun test' }, [key]: step }
    const incoming = result(tests)
    const decision = await policy.post(exec, incoming, async () => accepted)
    const id = ticket(decision.content?.[0]?.text ?? '')
    assert.ok(id, key)
    policy.observe(exec, { ...incoming, content: decision.content })
    assert.equal(policy.recall(exec, id).text, tests)
    assert.throws(() => policy.recall({ ...exec, [key]: {} }, id), /unavailable/)
    policy.dispose()
  }
})

test('an ID is scoped to the same live agent, session, definition, access and expiry', async () => {
  const { policy, agent, exec, emit, scope } = fixture()
  const id = ticket((await emit(exec(), result(tests))).text)
  const denied = call => assert.throws(() => policy.recall(call, id), /unavailable/)
  denied(exec('bash', { agent: { session: agent.session } }))
  agent.session.id = 'changed'
  denied(exec())
  agent.session.id = 's1'
  const original = scope.get('bash')
  scope.set('bash', { name: 'bash' })
  denied(exec())
  scope.delete('bash')
  denied(exec())
  scope.set('bash', original)
  assert.equal(policy.recall(exec(), id).text, tests)
  const now = Date.now
  try {
    Date.now = () => now() + 16 * 60 * 1000
    denied(exec())
  } finally { Date.now = now; policy.dispose() }
})

test('OPS headers do not hide eligible output or turn structured JSON into log text', async () => {
  const { policy, exec, emit } = fixture()
  const header = '[cwd: resolvedFrom="main"; cwdSource="explicit"]\n'
  const raw = header + '[stderr]\n' + tests + '\n[exit code: 1]'
  const summary = filterOutput('tests', raw)
  assert.ok(summary.startsWith(header + '[stderr]\n'))
  assert.ok(summary.endsWith('[exit code: 1]'))
  assert.equal(filterOutput('tests', header + JSON.stringify([tests])), undefined)
  for (const fail of [true, false]) {
    const outer = exec('run_code')
    const value = { kind: 'foreground', status: fail ? 'failed' : 'completed', exitCode: fail ? 1 : 0,
      stdout: { text: tests }, stderr: { text: fail ? 'extra error' : '' } }
    await emit(exec('ops_bash', { parent: outer.token }), { ...result(header + tests + '\n[exit code: ' + value.exitCode + ']'), value })
    const printed = await emit(outer, { ...result(tests), value: { logs: [tests] } })
    if (fail) assert.equal(printed.decision, accepted)
    else assert.ok(printed.text.includes('tools.toolbox({action:"recall"'))
  }
  assert.equal(policy.snapshot().rows[0].count, 1)
  policy.dispose()
})

test('savings include the recall hint and the original must still be accessible', async () => {
  const { policy, exec, emit, scope } = fixture()
  const raw = '(pass) A small test case\n'.repeat(14) + 'z'.repeat(1050)
  assert.ok(filterOutput('tests', raw).length < raw.length * 0.8)
  assert.equal((await emit(exec(), result(raw))).decision, accepted)
  scope.delete('toolbox')
  assert.equal((await emit(exec(), result(tests))).decision, accepted)
  assert.deepEqual(policy.snapshot().rows, [])
})

test('storage stays bounded across live sessions without leaking per-agent records', async () => {
  const { policy, exec, emit } = fixture()
  const ids = []
  for (let i = 0; i < 65; i++) {
    const call = exec('bash', { agent: { session: { id: 'agent-' + i } } })
    ids.push([call, ticket((await emit(call, result(tests))).text)])
  }
  assert.throws(() => policy.recall(...ids[0]), /unavailable/)
  assert.equal(policy.recall(...ids[1]).text, tests)
  assert.throws(() => policy.recall(ids[1][0], ids[64][1]), /unavailable/)
  policy.dispose()
  assert.throws(() => policy.recall(...ids[64]), /unavailable/)
})

test('the ninth output evicts only the oldest item of this agent and disabling clears the cache', async () => {
  const { policy, exec, emit } = fixture()
  const keys = []
  for (let i = 0; i < 9; i++) keys.push(ticket((await emit(exec(), result(tests))).text))
  assert.equal(new Set(keys).size, 9)
  assert.throws(() => policy.recall(exec(), keys[0]), /unavailable/)
  assert.equal(policy.recall(exec(), keys[1]).text, tests)
  policy.configure({ ...policy.snapshot(), enabled: false })
  assert.equal((await emit(exec(), result(tests))).decision, accepted)
  policy.configure(null)
  assert.throws(() => policy.recall(exec(), keys.at(-1)), /unavailable/)
})

test('the 4 MiB UTF-16 budget is shared, inclusive and independent of agent counts', async () => {
  const { policy, exec, emit } = fixture()
  const raw = ('PASS ' + 'x'.repeat(250) + '\n').repeat(1024)
  assert.equal(raw.length, 256 * 1024)
  const first = exec()
  const id = ticket((await emit(first, result(raw))).text)
  const other = { session: { id: 's2' } }
  const keys = []
  for (let i = 0; i < 7; i++) keys.push(ticket((await emit(exec('bash', { agent: other }), result(raw))).text))
  assert.equal(policy.recall(first, id).text, raw)
  const next = ticket((await emit(exec(), result(tests))).text)
  assert.throws(() => policy.recall(first, id), /unavailable/)
  assert.equal(policy.recall(first, next).text, tests)
  assert.equal(policy.recall(exec('bash', { agent: other }), keys[0]).text, raw)
  policy.dispose()
})

test('enabled edits invalidate unfinished work but keep IDs already offered to DSH', async () => {
  for (const mode of ['threshold', 'exclusion', 'disable', 'dispose']) {
    const { policy, exec, emit } = fixture()
    const previous = ticket((await emit(exec(), result(tests))).text)
    const before = policy.snapshot()
    const call = exec(), outer = exec('run_code'), nested = exec('run_code')
    const decision = await policy.post(call, result(tests), async () => accepted)
    const id = ticket(decision.content[0].text)
    await emit(exec('bash', { parent: outer.token }), result(tests))
    const child = exec('bash', { parent: nested.token })
    await policy.post(child, result(tests), async () => accepted)
    const interrupted = await policy.post(exec(), result(tests), async () => {
      if (mode === 'threshold') policy.configure({ ...before, minChars: 65536 })
      if (mode === 'exclusion') policy.configure({ ...before, exclude: ['bash'] })
      if (mode === 'disable') policy.configure({ ...before, enabled: false })
      if (mode === 'dispose') policy.dispose()
      policy.configure(null)
      return accepted
    })
    assert.equal(interrupted, accepted, mode)
    policy.observe(call, { ...result(tests), content: decision.content })
    policy.observe(child, result(tests))
    for (const parent of [outer, nested]) assert.equal((await emit(parent, result(tests))).decision, accepted, mode)
    if (mode === 'disable' || mode === 'dispose') {
      assert.deepEqual(policy.snapshot().rows, before.rows)
      for (const key of [id, previous]) assert.throws(() => policy.recall(call, key), /unavailable/, mode)
    } else {
      assert.equal(policy.snapshot().rows[0].count, 2)
      for (const key of [id, previous]) assert.equal(policy.recall(call, key).text, tests)
    }
    assert.equal(Boolean(ticket((await emit(exec(), result(tests))).text)), mode !== 'dispose')
    policy.dispose()
  }
})

test('the same named registration cannot take over a dispatch or a pending footer', async () => {
  const { policy, exec, emit, scope } = fixture()
  for (const name of ['bash', 'toolbox']) {
    const original = scope.get(name)
    const call = exec()
    const decision = await policy.post(call, result(tests), async () => {
      scope.set(name, { name })
      return accepted
    })
    assert.equal(decision, accepted)
    if (name === 'bash') {
      assert.equal((await emit(exec('bash', { definition: original }), result(tests))).decision, accepted)
      const outer = exec('run_code')
      await emit(exec('bash', { definition: original, parent: outer.token }), result(tests))
      assert.equal((await emit(outer, result(tests))).decision, accepted)
    }
    scope.set(name, original)
  }
  assert.deepEqual(policy.snapshot().rows, [])
  policy.dispose()
})

test('accepted IDs remain bound to their original access and session, aborted or truncated results are dropped', async () => {
  const { policy, exec, agent, scope } = fixture()
  const bash = scope.get('bash'), toolbox = scope.get('toolbox')
  let committed = 0
  for (const mode of ['source revoked', 'source replaced', 'toolbox revoked', 'toolbox replaced', 'finalizer', 'session', 'excluded', 'aborted', 'truncated']) {
    const call = exec(), raw = result(tests)
    const decision = await policy.post(call, raw, async () => accepted)
    const id = ticket(decision.content[0].text)
    if (mode === 'source revoked') scope.delete('bash')
    if (mode === 'source replaced') scope.set('bash', { name: 'bash' })
    if (mode === 'toolbox revoked') scope.delete('toolbox')
    if (mode === 'toolbox replaced') scope.set('toolbox', { name: 'toolbox' })
    if (mode === 'finalizer') bash.finalizeContent = () => []
    if (mode === 'session') agent.session.id = 'changed'
    if (mode === 'excluded') policy.configure({ ...policy.snapshot(), exclude: ['bash'] })
    if (mode === 'aborted') call.signal = { aborted: true }
    if (mode === 'truncated') raw.value = { outputTruncated: true }
    policy.observe(call, { ...raw, content: decision.content })
    assert.throws(() => policy.recall(exec(), id), /unavailable/, mode)
    policy.configure(null)
    scope.set('bash', bash)
    scope.set('toolbox', toolbox)
    delete bash.finalizeContent
    agent.session.id = 's1'
    if (mode === 'aborted' || mode === 'truncated') assert.throws(() => policy.recall(exec(), id), /unavailable/, mode)
    else {
      assert.equal(policy.recall(exec(), id).text, tests, mode)
      committed++
    }
    assert.equal(policy.snapshot().rows[0].count, committed, mode)
  }
  policy.dispose()
})

test('a temporary revocation blocks access without breaking accepted PTC footer IDs', async () => {
  const { policy, exec, emit, scope } = fixture()
  const outer = exec('run_code'), bash = scope.get('bash')
  const logs = [tests, tests.replaceAll('formats', 'checks')]
  await emit(exec('bash', { parent: outer.token }), result(logs[0]))
  await emit(exec('run_tests', { parent: outer.token }), result(logs[1]))
  const input = { ...result(logs.join('')), value: { logs } }
  const proposal = await policy.post(outer, input, async () => accepted)
  const ids = Array.from(proposal.content[0].text.matchAll(/query:"([a-f\d]{24})"/g), match => match[1])
  assert.equal(ids.length, 2)
  scope.delete('bash')
  policy.observe(outer, { ...input, content: proposal.content })
  assert.throws(() => policy.recall(outer, ids[0]), /unavailable/)
  assert.equal(policy.recall(outer, ids[1]).text, logs[1])
  scope.set('bash', bash)
  assert.equal(policy.recall(outer, ids[0]).text, logs[0])
  assert.deepEqual(policy.snapshot().rows.map(row => row.tool), ['bash', 'run_tests'])
  policy.dispose()
})

test('include lists are exact, exclusions win and invalid settings do not break the plugin', async () => {
  const saved = { enabled: true, minChars: 256, include: ['build_log', 'ops_bash'], exclude: ['ops_*'] }
  const { policy, exec, emit } = fixture({}, saved)
  assert.equal((await emit(exec('ops_bash'), result(tests))).decision, accepted)
  assert.equal((await emit(exec('bash'), result(tests))).decision, accepted)
  assert.ok(ticket((await emit(exec('build_log'), result(tests))).text))
  assert.throws(() => compressionSettings({ ...saved, include: ['*'] }))
  assert.throws(() => compressionSettings({ ...saved, minChars: 255 }))
  assert.equal(fixture({ compressOutputs: false }, saved).policy.snapshot().enabled, false)
  assert.equal(fixture({ compressionMinChars: -1 }).policy.snapshot().locked, true)
  policy.dispose()
})
