/**
 * Optional folding of the PTC SDK's `ToolOutputMap`.
 *
 * DSH 0.3 renders every visible tool's return type into a `ToolOutputMap`
 * interface inside the `tools:sdk` system prompt section. When many tools stay
 * resident, those return types can add thousands of characters even though the
 * plugin already deferred the long tail. Folding replaces just the generated
 * interface with an `unknown` mapped type; argument types, tool descriptions,
 * call signatures and runtime behaviour stay unchanged.
 *
 * DSH 0.4+ renders compact per-tool declarations instead (no `ToolOutputMap`),
 * so this transform naturally returns `changed: false` there.
 *
 * @module dsh-lazy-tools/ptc-slim
 */

/** Supported `ptcSlim` modes. */
export const PTC_SLIM_MODES = Object.freeze(['off', 'dry', 'on'])

const OUTPUT_MAP_HEADER = 'interface ToolOutputMap {'
const OUTPUT_MAP_REPLACEMENT = 'type ToolOutputMap = { [K in keyof ToolArgsMap]: unknown };'
const ARGS_MAP = /(?:^|\r?\n)[ \t]*interface ToolArgsMap \{/
const TOOL_NAME = /(?:^|\r?\n)[ \t]*type ToolName = keyof ToolOutputMap\b/
const TOOLS_DECLARATION = /(?:^|\r?\n)[ \t]*declare const tools: \{/

/** Return the effective mode; unknown values leave the prompt untouched. */
export function normalizePtcSlim(value) {
  return value === 'dry' || value === 'on' ? value : 'off'
}

function skipQuoted(text, start) {
  const quote = text[start]
  let index = start + 1
  while (index < text.length) {
    const char = text[index]
    if (char === '\\') {
      index += 2
      continue
    }
    if (char === quote) return index + 1
    if (char === '\n' || char === '\r') return -1
    index += 1
  }
  return -1
}

function skipTemplate(text, start) {
  let index = start + 1
  while (index < text.length) {
    const char = text[index]
    if (char === '\\') {
      index += 2
      continue
    }
    if (char === '`') return index + 1
    if (char === '$' && text[index + 1] === '{') {
      const end = findClosingBrace(text, index + 1)
      if (end < 0) return -1
      index = end + 1
      continue
    }
    index += 1
  }
  return -1
}

/**
 * Find the `}` matching the `{` at `open`. Braces inside comments, quoted
 * strings and template literals are skipped, including nested template
 * interpolations. A malformed or truncated block returns -1.
 */
function findClosingBrace(text, open) {
  if (text[open] !== '{') return -1
  let depth = 0
  let index = open
  while (index < text.length) {
    const char = text[index]
    if (char === '/' && text[index + 1] === '/') {
      index += 2
      while (index < text.length && text[index] !== '\n' && text[index] !== '\r') index += 1
      continue
    }
    if (char === '/' && text[index + 1] === '*') {
      const end = text.indexOf('*/', index + 2)
      if (end < 0) return -1
      index = end + 2
      continue
    }
    if (char === '"' || char === "'") {
      index = skipQuoted(text, index)
      if (index < 0) return -1
      continue
    }
    if (char === '`') {
      index = skipTemplate(text, index)
      if (index < 0) return -1
      continue
    }
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return index
    }
    index += 1
  }
  return -1
}

/** Walk a template literal, validating delimiter pairs inside ${...} too. */
function balancedTemplate(text, start) {
  let index = start + 1
  while (index < text.length) {
    const char = text[index]
    if (char === '\\') { index += 2; continue }
    if (char === '`') return index + 1
    if (char === '$' && text[index + 1] === '{') {
      const end = findClosingBrace(text, index + 1)
      if (end < 0 || !balancedDelimiters(text.slice(index + 2, end))) return -1
      index = end + 1
      continue
    }
    index += 1
  }
  return -1
}

/** Check (), [] and {} are paired, skipping strings, comments and templates. */
function balancedDelimiters(text) {
  const stack = []
  let index = 0
  while (index < text.length) {
    const char = text[index]
    if (char === '/' && text[index + 1] === '/') {
      index += 2
      while (index < text.length && text[index] !== '\n' && text[index] !== '\r') index += 1
      continue
    }
    if (char === '/' && text[index + 1] === '*') {
      const end = text.indexOf('*/', index + 2)
      if (end < 0) return false
      index = end + 2
      continue
    }
    if (char === '"' || char === "'") {
      index = skipQuoted(text, index)
      if (index < 0) return false
      continue
    }
    if (char === '`') {
      index = balancedTemplate(text, index)
      if (index < 0) return false
      continue
    }
    if (char === '(' || char === '[' || char === '{') stack.push(char)
    else if (char === ')' || char === ']' || char === '}') {
      const open = stack.pop()
      if ((char === ')' && open !== '(') || (char === ']' && open !== '[') || (char === '}' && open !== '{')) return false
    }
    index += 1
  }
  return stack.length === 0
}

function findOutputMapBlock(text) {
  let search = 0
  while (search < text.length) {
    const start = text.indexOf(OUTPUT_MAP_HEADER, search)
    if (start < 0) return undefined
    search = start + OUTPUT_MAP_HEADER.length
    if (start > 0 && text[start - 1] !== '\n' && text[start - 1] !== '\r') continue
    let lineEnd = start + OUTPUT_MAP_HEADER.length
    while (text[lineEnd] === ' ' || text[lineEnd] === '\t') lineEnd += 1
    if (text[lineEnd] !== '\n' && text[lineEnd] !== '\r') continue
    const open = start + OUTPUT_MAP_HEADER.length - 1
    const end = findClosingBrace(text, open)
    if (end < 0) return undefined
    if (!balancedDelimiters(text.slice(open, end + 1))) return undefined
    const before = text.slice(0, start)
    const after = text.slice(end + 1)
    const args = ARGS_MAP.exec(before)
    if (!args) return undefined
    const argsOpen = before.indexOf('{', args.index)
    const argsEnd = argsOpen < 0 ? -1 : findClosingBrace(before, argsOpen)
    if (argsEnd < 0 || !balancedDelimiters(before.slice(args.index, argsEnd + 1))) return undefined
    if (!TOOL_NAME.test(after)) return undefined
    const tools = TOOLS_DECLARATION.exec(after)
    if (!tools) return undefined
    const toolsOpen = after.indexOf('{', tools.index)
    const toolsEnd = toolsOpen < 0 ? -1 : findClosingBrace(after, toolsOpen)
    if (toolsEnd < 0 || !balancedDelimiters(after.slice(tools.index, toolsEnd + 1))) return undefined
    return { start, end }
  }
  return undefined
}

/**
 * Fold one `tools:sdk` text. Only the complete generated interface followed by
 * `type ToolName = keyof ToolOutputMap` and the `tools` declaration is changed.
 * Anything else, including truncated text or an already folded declaration,
 * returns `changed: false` with the original text.
 *
 * @param {unknown} text - the rendered `tools:sdk` section text.
 * @returns {{ changed: boolean, text: string, beforeChars: number, afterChars: number, savedChars: number }}
 */
export function foldToolOutputMap(text) {
  if (typeof text !== 'string') {
    return { changed: false, text: '', beforeChars: 0, afterChars: 0, savedChars: 0 }
  }
  const block = findOutputMapBlock(text)
  if (block === undefined) {
    return { changed: false, text, beforeChars: text.length, afterChars: text.length, savedChars: 0 }
  }
  const next = text.slice(0, block.start) + OUTPUT_MAP_REPLACEMENT + text.slice(block.end + 1)
  return {
    changed: next !== text,
    text: next,
    beforeChars: text.length,
    afterChars: next.length,
    savedChars: text.length - next.length,
  }
}

/**
 * Build a prompt presentation transformer. `dry` only collects potential
 * savings; `on` applies the replacement. A complete prompt section wins over
 * the waterfall in the host, so it is left untouched and not counted.
 *
 * @param {unknown} value - configured mode (`off`, `dry` or `on`).
 */
export function createPtcSlim(value) {
  const mode = normalizePtcSlim(value)
  const stats = { mode, inspected: 0, foldable: 0, applied: 0, savedChars: 0 }

  function transform(presentation) {
    if (mode === 'off' || presentation === null || typeof presentation !== 'object'
      || !Array.isArray(presentation.sections)) return presentation
    if (presentation.sections.some(section => section?.complete === true)) return presentation
    let sections
    let changed = false
    for (let index = 0; index < presentation.sections.length; index += 1) {
      const section = presentation.sections[index]
      if (section === null || typeof section !== 'object'
        || section.name !== 'tools:sdk' || typeof section.text !== 'string' || section.text.length === 0) continue
      stats.inspected += 1
      const folded = foldToolOutputMap(section.text)
      if (!folded.changed) continue
      stats.foldable += 1
      stats.savedChars += folded.savedChars
      if (mode !== 'on') continue
      stats.applied += 1
      if (sections === undefined) sections = presentation.sections.slice()
      sections[index] = { ...section, text: folded.text }
      changed = true
    }
    return changed ? { ...presentation, sections } : presentation
  }

  return { mode, transform, snapshot: () => ({ ...stats }) }
}

/**
 * Register the `system-prompt/assemble` waterfall listener when enabled.
 * `off` registers nothing. The listener runs after the remaining waterfall
 * chain, so later prompt providers cannot be overwritten by an earlier view.
 */
export function installPtcSlim(ctx, value) {
  const slim = createPtcSlim(value)
  if (slim.mode === 'off' || typeof ctx?.on !== 'function') return slim
  ctx.on('system-prompt/assemble', async (assembly, _context, next) => {
    const presentation = typeof next === 'function' ? await next() : assembly
    return slim.transform(presentation)
  })
  return slim
}
