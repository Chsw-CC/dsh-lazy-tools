import { createHash, randomBytes } from 'node:crypto'
import { estimateTokens, matchesPattern } from './catalog.js'
import { stepOf } from './compat.js'
import { acceptsValue, DEFAULT_OUTPUT_TOOLS, filterOutput, outputKind } from './output-filters.js'
import { createRecallStore } from './recall-store.js'

export const DEFAULT_MIN_CHARS = 1200
const MAX_CHARS = 256 * 1024
const CACHE_BYTES = 4 * 1024 * 1024
export const MAX_RECALL_REFS = 8
const TTL = 15 * 60 * 1000
const digest = text => createHash('sha256').update(text.trimEnd(), 'utf16le').digest('hex')
const parentKey = exec => exec.parent?.token ?? exec.parent

function names(list, wildcard) {
  if (!Array.isArray(list) || list.length > 100) throw new Error('Expected up to 100 tool names')
  const pattern = wildcard ? /^[\w.:-][\w.:-]*\*?$|^\*$/ : /^[\w.:-]+$/
  if (list.some(name => typeof name !== 'string' || name.length > 180 || !pattern.test(name))) {
    throw new Error('Expected exact tool names. Only exclusions may end in *')
  }
  return [...new Set(list)]
}

// Panel state is deliberately small and holds neither tool arguments nor output.
export function compressionSettings(value) {
  if (typeof value?.enabled !== 'boolean' || !Number.isInteger(value.minChars)
    || value.minChars < 256 || value.minChars > 65536) throw new Error('Expected an enabled flag and 256–65536 characters')
  return { enabled: value.enabled, minChars: value.minChars, include: names(value.include, false), exclude: names(value.exclude, true) }
}

function singleText(result) {
  if (result.isError || result.concludesTurn || result.content?.length !== 1) return
  const block = result.content[0]
  if (block?.type === 'text' && typeof block.text === 'string') return block.text
}

/**
 * Single-line footer appended to compressed output. Kept as a shared formatter
 * so the companion context-compaction plugin can preserve recall references
 * verbatim when it folds older messages.
 */
export function recallFooter({ sourceName, kind, toolName, id, nested = false }) {
  return '[lazy-tools: ' + sourceName + ' · ' + kind
    + ' · full output: ' + (nested ? 'tools.' : '') + toolName
    + '({action:"recall",query:"' + id + '"})]'
}

/** Compress only the final model-facing text. A nested call's value and its
 * inspection rendering stay intact for a program or a composite tool to use. */
export function createCompression({ toolName, config, saved, resolve, protectedTool }) {
  let defaults
  try {
    defaults = compressionSettings({
      enabled: config?.compressOutputs !== false, minChars: config?.compressionMinChars ?? DEFAULT_MIN_CHARS,
      include: config?.compressionTools ?? [], exclude: config?.compressionExclude ?? [],
    })
  } catch {
    // Malformed optional policy must never prevent toolbox registration.
    defaults = { enabled: false, minChars: DEFAULT_MIN_CHARS, include: [], exclude: [] }
  }
  // pwsh joins the built-in adapters only when the deployment opts in; the
  // conservative classifier itself also covers an explicit include list.
  const builtinList = Object.freeze(config?.compressionPwsh === true
    ? [...DEFAULT_OUTPUT_TOOLS, 'pwsh'] : [...DEFAULT_OUTPUT_TOOLS])
  let settings = defaults
  if (saved) {
    try { settings = compressionSettings(saved) } catch { /* Ignore invalid preferences. */ }
  }
  let disposed = false
  const active = () => !disposed && defaults.enabled && settings.enabled
  const store = createRecallStore({ maxPerAgent: MAX_RECALL_REFS, maxBytes: CACHE_BYTES, ttl: TTL })
  const stats = new Map()
  const identities = new WeakMap()
  const identity = object => {
    if (!identities.has(object)) identities.set(object, Symbol())
    return identities.get(object)
  }
  let children = new WeakMap()
  let pending = new WeakMap()
  // Once a summary is offered to DSH, its IDs must survive ordinary setting
  // edits. Only the exact final render can commit them to the readable store.
  let offered = new WeakMap()
  function invalidate() {
    pending = new WeakMap()
    children = new WeakMap()
    if (!active()) {
      offered = new WeakMap()
      store.clear()
    }
  }
  function allowed(name) {
    const list = settings.include.length ? settings.include : builtinList
    return name !== toolName && name !== 'run_code' && list.includes(name)
      && !/^(?:ops_(?!bash$)|read$|write$|edit$|glob$|grep$|apply_patch$|(?:read|write|edit)_file$|skill$|propose_action$)/.test(name)
      && !settings.exclude.some(pattern => matchesPattern(name, pattern))
  }
  function prepare(exec, value) {
    if (exec.name === toolName || exec.name === 'run_code') {
      if (exec.name === toolName && exec.arguments?.action !== 'call') return
      if (children.has(exec.token)) return {}
      return
    }
    if (!allowed(exec.name) || !acceptsValue(exec.name, value)) return
    const kind = outputKind(exec.name, exec.arguments)
    if (!kind) return
    // New hosts capture the actual dispatch definition. On older hosts take
    // its identity before another listener can replace it during next().
    const def = exec.definition ?? resolve(exec.name, exec.agent, stepOf(exec))
    if (def) return { source: { name: exec.name, kind, agent: identity(exec.agent),
      session: exec.agent.session?.id, definition: identity(def) } }
  }
  function sourceOf(exec, text, value) {
    const direct = pending.get(exec.token)?.source
    if (direct) return acceptsValue(direct.name, value) ? direct : undefined
    // A program may have printed a subset, a transformed object or nothing.
    // Accept only an exact copy of a known, finalized text result.
    const source = children.get(exec.token)?.get(digest(text))
    if (exec.name === toolName && source?.name !== exec.arguments.tool?.trim()) return
    return source
  }
  function available(exec, record) {
    if (!exec.agent || !record || record.agent !== identity(exec.agent)
      || record.session !== exec.agent.session?.id || !allowed(record.name)) return false
    const definition = resolve(record.name, exec.agent, stepOf(exec))
    return definition && identity(definition) === record.definition
      && !definition.finalizeContent && !protectedTool(record.name, definition.description)
  }
  function toolboxIdentity(exec) {
    const definition = resolve(toolName, exec.agent, stepOf(exec))
    if (exec.name === toolName && exec.definition && exec.definition !== definition) return
    if (definition) return identity(definition)
  }
  function eligibleText(exec, result, minChars = settings.minChars) {
    if (!active() || !exec.agent || !exec.token || exec.signal?.aborted) return
    const value = result.value
    if (value?.aborted || value?.cancelled || value?.timedOut || value?.stopped || value?.signal || value?.permission || value?.restriction
      || value?.outputTruncated || value?.sandbox?.denied || value?.kind === 'background' || value?.kind === 'promoted'
      || value?.stdout?.truncated || value?.stderr?.truncated) return
    const text = singleText(result)
    if (!text || text.length < minChars || text.length > MAX_CHARS) return
    return text
  }
  function compactPart(exec, value, text, changes) {
    if (changes.length >= MAX_RECALL_REFS || text.length < settings.minChars) return text
    const source = sourceOf(exec, text, value)
    if (!available(exec, source)) return text
    const compact = filterOutput(source.kind, text)
    if (!compact || compact.length >= text.length) return text
    const id = randomBytes(12).toString('hex')
    const summary = compact.trimEnd() + '\n' + recallFooter({
      sourceName: source.name, kind: source.kind, toolName, id, nested: exec.name === 'run_code',
    }) + (text.endsWith('\n') ? '\n' : '')
    const input = estimateTokens(text), output = estimateTokens(summary)
    if (output > input * 0.8) return text
    changes.push({ id, source, input, output, original: text })
    return summary
  }
  async function post(exec, result, next) {
    let candidate, text
    try {
      text = eligibleText(exec, result)
      if (text) candidate = prepare(exec, result.value)
      if (candidate && (exec.parent === undefined || exec.name === toolName)) {
        candidate.toolbox = toolboxIdentity(exec)
        if (!candidate.toolbox) candidate = undefined
      }
      if (candidate) pending.set(exec.token, candidate)
    } catch { return next() }
    if (!candidate || exec.parent !== undefined) return next()
    // Respect every other policy. In particular, never cache pre-redaction text.
    const decision = await next()
    if (pending.get(exec.token) !== candidate
      || decision?.kind !== 'accept' || Object.hasOwn(decision, 'content') || Object.hasOwn(decision, 'value')) return decision
    try {
      if (eligibleText(exec, result) !== text) return decision
      const logs = exec.name === 'run_code' ? result.value?.logs : undefined
      // PTC joins successive inspect() calls into a single text block. Only
      // trust the supplied boundaries when they reproduce the entire rendering.
      if (logs && (!Array.isArray(logs) || !logs.every(s => typeof s === 'string') || logs.join('') !== text)) return decision
      const changes = []
      const summary = (logs ?? [text]).map(part => compactPart(exec, result.value, part, changes)).join('')
      if (!changes.length || toolboxIdentity(exec) !== candidate.toolbox) return decision
      // Revalidate the complete batch before publishing any footer. The
      // combined original is bounded by MAX_CHARS and MAX_PER_AGENT above.
      if (pending.get(exec.token) !== candidate || changes.some(({ source }) => !available(exec, source))) return decision
      offered.set(exec.token, { changes, summary, toolbox: candidate.toolbox })
      return { ...decision, content: [{ type: 'text', text: summary }] }
    } catch { return decision }
  }
  function observe(exec, result) {
    const proposed = offered.get(exec.token)
    const candidate = pending.get(exec.token)
    try {
      if (!active() || result.isError || exec.signal?.aborted || !exec.agent) return
      if (proposed) {
        // tools/result is read-only. Bind all accepted IDs to their original
        // identities. Access is checked again on every recall, including after
        // a temporary revocation, without discarding one part of a PTC batch.
        if (eligibleText(exec, result, 0) !== proposed.summary) return
        for (const { source, id, input, output, original } of proposed.changes) {
          if (!store.save(id, { ...source, toolbox: proposed.toolbox, original, input })) continue
          const totals = stats.get(source.name) ?? { tool: source.name, count: 0, input: 0, output: 0, recalls: 0, recovered: 0 }
          totals.count++
          totals.input += input
          totals.output += output
          stats.set(source.name, totals)
        }
      } else if (exec.name === toolName && exec.arguments?.action === 'recall') {
        const record = store.get(exec.arguments.query)
        const totals = record && stats.get(record.name)
        if (totals && available(exec, record) && singleText(result) === record.original) {
          totals.recalls++
          totals.recovered += record.input
        }
      } else if (candidate && exec.parent !== undefined) {
        const text = eligibleText(exec, result)
        if (!text) return
        const value = result.value
        const source = sourceOf(exec, text, value)
        if (!available(exec, source) || (candidate.toolbox && toolboxIdentity(exec) !== candidate.toolbox)) return
        const key = parentKey(exec)
        const sources = children.get(key) ?? new Map()
        const remember = part => {
          if (sources.size < 32 && part.length >= settings.minChars) sources.set(digest(part), source)
        }
        remember(text)
        // Bun and other runners write passing tests to stderr. Only recognize
        // complete streams present in the final render of a successful command.
        if (exec.name === 'ops_bash' && value.status === 'completed' && value.exitCode === 0 && !value.error && !value.failure) {
          const { stdout, stderr } = value
          for (const part of [stdout?.text, stderr?.text]) {
            if (typeof part === 'string' && part.length >= settings.minChars && text.includes(part)) remember(part)
          }
        }
        children.set(key, sources)
      }
    } catch { /* Optional bookkeeping must never change a tool outcome. */ }
    finally { offered.delete(exec.token); pending.delete(exec.token); children.delete(exec.token) }
  }
  return {
    post, observe,
    dispose() {
      disposed = true
      invalidate()
    },
    configure(value) {
      settings = value ? compressionSettings(value) : defaults
      invalidate()
    },
    snapshot: () => ({ ...settings, include: [...settings.include], exclude: [...settings.exclude], enabled: active(), locked: !defaults.enabled,
      builtins: [...builtinList], rows: [...stats.values()].map(row => ({ ...row })) }),
    recall(exec, id) {
      const record = typeof id === 'string' && active() ? store.get(id) : undefined
      if (exec.signal?.aborted || !available(exec, record) || toolboxIdentity(exec) !== record.toolbox) {
        throw new Error('Original output unavailable in this session. Check the recall ID, expiry and current tool access.')
      }
      return { ok: true, text: record.original }
    },
  }
}
