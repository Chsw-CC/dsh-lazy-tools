// Only remove lines whose role is known. Secrets, command arguments and text are
// never sent to a second model. The caller keeps the exact pre-filter text.
const shell = new Set(['bash', 'ops_bash', 'shell', 'run_terminal_command'])
const pwshTools = new Set(['pwsh'])
const native = new Map([
  ['git_status', 'status'], ['git_log', 'log'], ['git_diff', 'diff'],
  ['run_tests', 'tests'], ['pytest', 'tests'], ['eslint', 'lint'],
])
export const DEFAULT_OUTPUT_TOOLS = [...shell, ...native.keys()]

export function acceptsValue(name, value) {
  // A CLI renderer can turn structured execution metadata into plain output.
  // Other tools must explicitly return text, never arbitrary structured data.
  return typeof value === 'string' || (shell.has(name) || pwshTools.has(name)) && typeof value?.exitCode === 'number'
    && (typeof value.stdout === 'string' || typeof value.stdout?.text === 'string' || typeof value.output === 'string')
}

// A neutral segment only prepares the shell and prints nothing of its own.
const neutral = /^(?:(?:export|unset) +[^;&|]*|cd(?: +[^;&|]*)?|[A-Za-z_][A-Za-z0-9_]*=[^\s;&|]*)$/
// Only pass-through readers may follow a pipe. They must read stdin: a file
// operand would print that file instead of forwarding the piped text.
function isStdinReader(part) {
  const [name, ...args] = part.split(/\s+/)
  if (name === 'cat') return args.every(arg => arg === '-')
  if (name !== 'head' && name !== 'tail') return false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '-') continue
    if (/^-\d+$/.test(arg) || /^-(?:n|c)\d+$/.test(arg) || /^--(?:lines|bytes)=\d+$/.test(arg)) continue
    if (/^-(?:n|c)$/.test(arg) && /^\d+$/.test(args[i + 1] ?? '')) { i++; continue }
    return false
  }
  return true
}

function commandKind(input) {
  const git = /^git +(?:(?:-C|--git-dir) +(?:"[^"\n]+"|'[^'\n]+'|\S+) +)*(status|log|diff)\b/.exec(input)
  if (git) return git[1]
  if (/^(?:(?:npm|pnpm|yarn|bun) +(?:run +)?(?:test|check)(?::[\w.-]+)?|node +--test|(?:cargo|go|dotnet) +test|(?:python[\d.]* +-m +)?(?:pytest|unittest)|vitest|jest|mvn +test|playwright +test)(?: +|$)/.test(input)) return 'tests'
  if (/^(?:(?:npm|pnpm|yarn|bun) +(?:run +)?lint|(?:eslint|tsc|ruff|mypy|clippy|golangci-lint)|cargo +clippy)(?: +|$)/.test(input)) return 'lint'
  if (/^(?:(?:npm|pnpm|yarn|bun) +(?:install|ci|add|(?:run +)?build)|(?:cargo|go|dotnet) +build|pip[\d.]* +install)(?: +|$)/.test(input)) return 'build'
  if (/^(?:rg|grep|git +grep) +/.test(input)) return 'matches'
}

// ★ CodeRabbit Round 67 (minor 4): a PowerShell quoted literal (`git diff '--word-diff=plain'`)
//   passes the flag to Git unchanged, so the structured-output check must see through the quote
//   too - otherwise the diff formatter folds word-diff lines that CONTAIN changes. Quoted -C
//   path arguments are unaffected (not in the flag list; commandKind already accepts them).
// ★ CodeRabbit Round 68 (minor 3): PowerShell also treats CURLY quotes (‘’ “”) as string
//   quotes (about_Quoting_Rules), so `git diff ‘--word-diff=plain’` reaches Git unchanged -
//   the structured-output check must see through them too or word-diff lines containing
//   actual changes get folded by the diff formatter.
// Quote class as explicit escapes covering PowerShell's FULL quote set (ASCII ' " and
// curly ‘ ’ ‚ ‛ “ ” „) - escapes keep every quote byte-exact regardless of editor encoding.
const structuredFlag = /(?:^|\s)['"\u2018\u2019\u201A\u201B\u201C\u201D\u201E]?(?:--(?:json|xml|porcelain|raw|patch-with-raw|no-name|format|pretty|output|reporter|numstat|name-only|name-status|machine-readable|print0|null|textconv|binary|color-words|word-diff)|-z)\b/i
// ★ CodeRabbit Round 70 (minor): Git accepts unambiguous long-option ABBREVIATIONS
//   (api-parse-options) - `git diff --color-word=.` enables --color-words. A --token whose
//   name is a proper prefix of a structured flag is therefore conservatively unclassifiable
//   (skip compression); exact matches are already handled by structuredFlag above.
const structuredFlagNames = ['json', 'xml', 'porcelain', 'raw', 'patch-with-raw', 'no-name', 'format', 'pretty', 'output', 'reporter', 'numstat', 'name-only', 'name-status', 'machine-readable', 'print0', 'null', 'textconv', 'binary', 'color-words', 'word-diff']
// ★ CodeRabbit Round 73 (minor 1): PowerShell's quote set also includes U+201A/U+201B/
//   U+201E (engine/parser/CharTraits.cs) - ONE shared classification feeds all three
//   checkers (the structuredFlag opening quote, the splicedQuote mid-token scan and the
//   wrapped-token unwrap), so no checker recognizes a subset the others miss.
const PS_SINGLE_QUOTES = ["'", '\u2018', '\u2019', '\u201A', '\u201B']
const PS_DOUBLE_QUOTES = ['"', '\u201C', '\u201D', '\u201E']
const psQuoteSet = new Set([...PS_SINGLE_QUOTES, ...PS_DOUBLE_QUOTES])
const quoteFamily = (ch) => PS_SINGLE_QUOTES.includes(ch) ? 'single' : (PS_DOUBLE_QUOTES.includes(ch) ? 'double' : null)
// ★ CodeRabbit Round 78 (minor): whitespace INSIDE a quoted token does not separate arguments
//   (about_Quoting_Rules): `git diff '--color-word= .'` is ONE argument. A plain split(/\s+/)
//   fragmented it into `'--color-word=` + `.'`, neither looking like a wrapped --flag, and the
//   abbreviation slipped through. Scan char by char tracking the quote family; split only on
//   whitespace outside quotes. Tokens keep their quotes so the unwrap/splice checks stay exact.
const splitShellTokens = (command) => {
  const tokens = []
  let cur = ''
  let quoted = null
  for (const ch of command) {
    const family = quoteFamily(ch)
    if (quoted === null) {
      if (/\s/.test(ch)) { if (cur) { tokens.push(cur); cur = '' } continue }
      cur += ch
      if (family !== null) quoted = family
    } else {
      cur += ch
      // Same-family quote chars close the run (ASCII and curly singles mix).
      if (family === quoted) quoted = null
    }
  }
  if (cur) tokens.push(cur)
  return tokens
}
const abbreviatedStructuredFlag = (command) => splitShellTokens(command).some((token) => {
  // ★ CodeRabbit Round 71 (minor): a fully-wrapped token reaches Git with its OUTER quotes
  //   stripped, so normalize '--color-word=.' before the abbreviation check - the raw token
  //   does not start with `--` and splicedQuote only sees quotes at both token ends.
  // ★ CodeRabbit Round 73 (minor 3): PowerShell pairs quotes by FAMILY - ASCII and curly
  //   single quotes mix freely ('--color-word=.' is one string), likewise the double family.
  let bare = token
  if (bare.length >= 2) {
    const open = quoteFamily(bare[0])
    if (open !== null && open === quoteFamily(bare[bare.length - 1])) bare = bare.slice(1, -1)
  }
  if (!bare.startsWith('--')) return false
  const name = bare.slice(2).split('=')[0]
  return name.length > 0 && !structuredFlagNames.includes(name)
    && structuredFlagNames.some((flag) => flag.startsWith(name))
})
// ★ CodeRabbit Round 69 (minor): both shells SPLICE quotes into a token - PowerShell
//   (about_Parsing) and bash assemble `git diff --word'-diff=plain'` into the single
//   argument --word-diff=plain, which the raw-text structuredFlag check cannot see.
//   A token carrying a quote at any position except its first/last character is
//   conservatively unclassifiable (skip compression); fully-quoted tokens like
//   "C:\repo path" (quotes only at both ends) still pass.
// ★ CodeRabbit Round 79 (minor 2): compare in the SAME unit - `[...token]` walks Unicode
// code points, while token.length counts UTF-16 code units. An astral char (emoji) in a
// quoted path made the closing ASCII quote look like a mid-token splice and rejected a
// classifiable `git -C "C:/😀 repo" diff`. Use the spread array's own length.
const splicedQuote = (command) => splitShellTokens(command).some((token) => {
  const chars = [...token]
  return chars.some((ch, i) => psQuoteSet.has(ch) && i !== 0 && i !== chars.length - 1)
})

// PowerShell syntax expands variables, subexpressions and script blocks, so a
// dedicated tool call is only accepted as one plain command whose output shape
// matches an existing formatter. Anything else is left untouched.
function pwshOutputKind(args) {
  if (typeof args?.command !== 'string' || args.command.length > 4096) return
  const command = args.command.trim()
  if (!command || /[;<>\x60\x00$@(){}|&\r\n]/.test(command)) return
  // ★ CodeRabbit Round 73 (minor 2): the stop-parsing token --% keeps expanding %NAME%
  //   environment variables AFTER it (about_Parsing), so `git diff --% %DIFF_ARGS%` with
  //   DIFF_ARGS=--word-diff=plain really runs word-diff output - the raw-text flag check
  //   cannot see it. Conservatively unclassifiable; never try to expand the variables.
  if (command.includes('--%')) return
  if (structuredFlag.test(command)) return
  if (abbreviatedStructuredFlag(command)) return
  if (splicedQuote(command)) return
  return commandKind(command)
}

// Classify a command without ever rewriting, interpreting or re-running it. A `&&`
// list or a pipe into a pass-through reader still prints the plain output of the
// commands it chains, so every segment that prints must classify to the same kind.
export function outputKind(name, args) {
  if (pwshTools.has(name)) return pwshOutputKind(args)
  if (!shell.has(name)) return native.get(name) ?? 'logs'
  if (typeof args?.command !== 'string' || args.command.length > 4096) return
  // A literal PATH assignment selects the runner, without producing output.
  const command = args.command.replace(/^[ \t]*(?:export +)?PATH=[\w./:-]+:\$PATH[ \t]*;[ \t]*/, '')
  // Refuse redirection, substitution, backgrounding and multi-line input: the
  // rendered text would no longer be the plain output of the commands recognized.
  if (/[;<>\x60\x00]|\$\(|[\r\n]/.test(command)) return
  if (structuredFlag.test(command)) return
  if (abbreviatedStructuredFlag(command)) return
  if (splicedQuote(command)) return
  const kinds = new Set()
  for (const segment of command.split('&&')) {
    // A lone & backgrounds a job, so only the && list operator is accepted above.
    if (segment.includes('&')) return
    const [head, ...pipes] = segment.split('|').map(part => part.trim())
    if (!head || !pipes.every(part => isStdinReader(part))) return
    if (neutral.test(head)) continue
    const input = head.replace(/^(?:[A-Z_][A-Z_0-9]*=[a-zA-Z0-9./_:-]+ +)*/, '')
      .replace(/^(?:npx|bunx|pnpm exec|yarn exec) +/, '')
    const kind = commandKind(input)
    if (!kind) return
    kinds.add(kind)
  }
  return kinds.size === 1 ? [...kinds][0] : undefined
}

const diagnostic = /\b(?:fail(?:ed|ure|ures|ing)?|warn(?:ing|ings)?|err|error(?:s)?|fatal|blocked|refused|critical|timed out|exception|panic|traceback|denied|assertion|expected|received|mismatch|deprecated|timeout|cancelled|skipped|todo|not ok)\b|失败|警告|错误|异常|拒绝|超时|\[(?:stderr|exit code|signal|output truncated|timed out)\b/i
const passed = /^\s*(?:\(pass\) |PASS\s+|[✓✔√]\s+|ok \d+ - |test .+ \.\.\. ok\s*$|--- PASS: |ok\s+\S+\s+\d+(?:\.\d+)?s$|.+?::\S+\s+PASSED(?:\s+\[.*\])?\s*$)/
const progress = /^\s*(?:Compiling |Checking |Downloading |Downloaded |Fetching |Installing |Resolving |Progress: resolved |npm (?:http|timing|sill|verbose) |\[\d+\/\d+\] (?:Building|Compiling|Linking) |[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s+|\d+(?:\.\d+)?%\s+[▉█#])/i

function logs(lines, kind) {
  const out = []
  let count = 0
  let label = ''
  const flush = () => {
    if (count) out.push('[' + count + ' ' + label + ' lines collapsed]')
    count = 0
  }
  for (const line of lines) {
    const safe = line.length <= 2048 && !diagnostic.test(line)
    const trimmed = safe ? line.trimStart() : ''
    const role = (kind === 'tests' || kind === 'logs') && passed.test(trimmed) ? 'passing test'
      : progress.test(trimmed) ? 'progress' : ''
    if (role && role !== label) flush()
    if (role) { label = role; count++; continue }
    flush()
    out.push(line)
  }
  flush()
  return out
}

// Group contiguous matches by path, retaining every position and message. A
// drive-letter colon is part of the path. Unknown output breaks a group.
function grouped(lines, kind) {
  const result = []
  let previous
  for (const line of lines) {
    const match = line.length < 4096 && (kind === 'lint'
      ? /^((?:[a-z]:)?[^:\n(]+)(:\d+:|\(\d+,\d+\):)(.*)$/i
      : /^((?:[a-z]:)?[^:\n]+):(\d+:.*)$/i).exec(line)
    if (!match) { previous = undefined; result.push(line); continue }
    if (previous !== match[1]) result.push(match[1])
    previous = match[1]
    result.push('  ' + match[2] + (match[3] ?? ''))
  }
  return result
}

function gitDiff(lines) {
  // No transformed patch is presented as directly applicable. Keep every
  // changed line, hunk header and file marker, plus the adjacent context.
  const output = []
  let inHunk = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.startsWith('diff --git ')) inHunk = false
    if (line.startsWith('@@ ')) inHunk = true
    if (inHunk && line.startsWith(' ')) {
      let end = i + 1
      while (end < lines.length && lines[end].startsWith(' ')) end++
      if (end - i >= 4) {
        output.push(line, '[… ' + (end - i - 2) + ' unchanged lines …]', lines[end - 1])
        i = end - 1
        continue
      }
    }
    output.push(line)
  }
  return output
}

function gitLog(lines) {
  // Accept only Git’s default long layout. Show abbreviated hashes, author names, subjects, bodies and trailers.
  if (!/^commit [a-f0-9]{40,64}(?: |$)/.test(lines[0])) return lines
  const result = []
  for (let i = 0; i < lines.length; i++) {
    const hash = /^commit ([a-f0-9]{40,64}(?: .*)?)$/.exec(lines[i])
    if (hash && i + 4 < lines.length && /^Author: /.test(lines[i + 1]) && /^Date: /.test(lines[i + 2]) && lines[i + 3] === '' && /^    \S/.test(lines[i + 4])) {
      const author = lines[i + 1].slice(8).replace(/ <[^<>]+>$/, '')
      result.push(hash[1].slice(0, 12) + hash[1].replace(/^[a-f0-9]+/, '') + ' ' + lines[i + 4].trimStart() + ' — ' + author)
      i += 4
    } else if (lines[i].trim()) result.push(lines[i])
  }
  return result
}

// No generic tail cut. A format we cannot recognize is left untouched.
export function filterOutput(kind, text) {
  if (!kind || /\[lazy-tools:|\x00|\[output truncated[;\]]|<system-reminder>/i.test(text)) return
  // OPS can put a directory annotation before stdout, or stderr when stdout
  // is empty. Keep those headers intact, then classify the underlying payload.
  const header = /^(?:\[cwd: resolvedFrom=[^\r\n]*\]\r?\n)?(?:\[stderr\]\r?\n)?/.exec(text)[0]
  const body = text.slice(header.length).replace(/\x1b\[[0-9;]*m/g, '')
  if (/^\s*(?:[\[{"<]|---\s*$)/.test(body) && !/^\s*\[\d+\/\d+\]/.test(body)) return
  const lines = body.split(/\r?\n/)
  if (lines.length < 4 || lines.length > 30000 || lines.some(line => /^\s*(?:\{["}]|\[\{|<system-reminder>|\x60\x60\x60)/.test(line))) return
  let output
  switch (kind) {
    case 'status':
      output = lines.map(line => line.replace(/^\s+(modified|deleted|renamed|new file|both modified|copied):\s+/, (_, state) =>
        ({ modified: 'M', deleted: 'D', renamed: 'R', 'new file': 'A', 'both modified': 'UU', copied: 'C' })[state] + ' '))
      break
    case 'log': output = gitLog(lines); break
    case 'diff': output = gitDiff(lines); break
    case 'lint':
    case 'matches': output = grouped(lines, kind); break
    case 'tests':
    case 'build':
    case 'logs': output = logs(lines, kind); break
    default: return
  }
  if (output.length === lines.length && output.every((line, i) => line === lines[i])) return
  return header + output.join('\n')
}
