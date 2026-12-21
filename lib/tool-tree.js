import { estimateTokens, groupOf, summarize } from './catalog.js'

// Use only the caller's live rows. A cursor names a position, never a cached
// permission view. Only the toolbox entry point can outlive the current step.
export function browseTree(rows, query, { summaryChars, catalogTokenBudget }, project) {
  const match = typeof query === 'string' || query == null ? /^([^#]*)(?:#(\d+))?$/.exec(query?.trim() ?? '') : null
  const offset = Number(match?.[2] ?? 0)
  if (!match || !Number.isSafeInteger(offset)) throw new Error('Use a group or next query from tree')
  const group = match[1]
  const groups = new Map()
  for (const row of rows) {
    const key = groupOf(row.name)
    if (group && key !== group) continue
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  const items = group ? (groups.get(group) ?? []).sort((a, b) => a.name.localeCompare(b.name)) : [...groups.keys()].sort()
  const limit = Math.min(12000, catalogTokenBudget)
  const message = (...choices) => choices.find(text => estimateTokens(text) <= limit) ?? '!'
  if (!items.length || offset >= items.length) return message('(none) Refresh with {action:"tree"}.', '(none)', '0')
  const lines = [group ? 'Tools → {action:"schema",tools:["name"]}' : 'Groups → {action:"tree",query:"group"}']
  const next = index => 'Next query: ' + JSON.stringify(group + '#' + index)
  let budget = limit - estimateTokens(lines[0]) - 1
  let i = offset
  for (; i < items.length; i++) {
    const item = items[i]
    const name = group ? item.name : item + ' (' + groups.get(item).length + ')'
    const reserve = i + 1 < items.length ? estimateTokens(next(i + 1)) + 1 : 0
    if (estimateTokens(name) + 1 + reserve > budget) {
      if (i > offset) break
      // No cursor advancement: callers can retry the same page at a higher budget.
      return message('Increase catalogTokenBudget and retry this query.', 'Budget too small.', 'Budget')
    }
    // Project signatures only for rows on this page, never for the root.
    const row = group ? project(item) : null
    let line = row ? name + '(' + row.signature + ') ' + summarize(row.description, Math.min(summaryChars, 160)) : name
    if (estimateTokens(line) + 1 + reserve > budget) {
      if (i > offset) break
      line = name
    }
    lines.push(line.trimEnd())
    budget -= estimateTokens(line) + 1
  }
  if (i < items.length) lines.push(next(i))
  return lines.join('\n')
}
