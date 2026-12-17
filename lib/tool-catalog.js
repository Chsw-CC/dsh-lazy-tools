import { createHash } from 'node:crypto'
import { projectToolSchema } from '@deepseek-ai/dsh-tools'
import { estimateTokens, parameterSignature } from './catalog.js'
import { toolCatalog } from './discovery.js'
import { isNativeOnly } from './tool-policy.js'

const SCHEMA_DESCRIPTION_CHARS = 600

/** One cache per registry generation. Definitions can change in place on
 * tools/change. Replace the generation as a unit, including failed projections. */
export function createToolCatalog(registry, { toolName, summaryChars, catalogTokenBudget }) {
  const definitions = new WeakMap()
  const views = new WeakMap()
  let globalIndex

  function toolIndex() {
    if (globalIndex) return globalIndex
    const index = new Map()
    try {
      for (const definition of registry.view().tools) index.set(definition.name, definition)
    } catch {
      // Never cache a partial read or poison future steps after a transient error.
      return new Map()
    }
    globalIndex = index
    return index
  }

  function entry(definition) {
    let row = definitions.get(definition)
    if (!row) {
      row = {}
      definitions.set(definition, row)
    }
    return row
  }

  function projectedSchema(definition) {
    return entry(definition).schema ??= projectToolSchema(definition, false)
  }

  function catalogRow(definition) {
    const row = entry(definition)
    if (!row.catalog) {
      let signature = ''
      try { signature = parameterSignature(projectedSchema(definition).parameters) }
      catch { /* A malformed signature must not hide the other tools. */ }
      row.catalog = { name: definition.name, description: definition.description ?? '', signature }
    }
    return row.catalog
  }

  function schemaBlock(definition) {
    const row = entry(definition)
    if (row.block !== undefined) return row.block
    const projected = projectedSchema(definition)
    const raw = typeof projected.description === 'string' ? projected.description : ''
    const description = raw.length > SCHEMA_DESCRIPTION_CHARS ? raw.slice(0, SCHEMA_DESCRIPTION_CHARS) + '…' : raw
    // Clip descriptions only. Preserve every parameter of a callable schema.
    row.block = JSON.stringify({ name: projected.name, description, parameters: projected.parameters }, null, 2)
    return row.block
  }

  // A deferred map is created anew on every permission, preset or project
  // change. Never cache a query, a partial step intersection or a fallback view.
  function listing(deferred, snapshot, query, rows) {
    const reusable = deferred && (!snapshot || snapshot === deferred)
    const cached = reusable ? views.get(deferred) : undefined
    const full = query == null || (typeof query === 'string' && !query.trim())
    if (full && cached?.tools) return cached
    const tools = toolCatalog(rows(), { maxChars: summaryChars, budgetTokens: catalogTokenBudget, query, exclude: [toolName] })
    let withheld = cached?.withheld
    if (withheld === undefined) {
      withheld = 0
      for (const [name, definition] of deferred ?? []) {
        if (name === toolName || isNativeOnly(name) || (snapshot && snapshot.get(name) !== definition)) continue
        try {
          const row = entry(definition)
          withheld += (row.cost ??= estimateTokens(JSON.stringify(projectedSchema(definition))))
        } catch { /* Unprojectable definitions have no measurable cost. */ }
      }
    }
    const result = { tools, withheld }
    if (reusable && (full || !cached)) views.set(deferred, full ? result : { withheld })
    return result
  }

  // A cursor identifies content only. The caller resolves the definition again
  // on every read. No per-session copy or unredacted execution result is stored.
  function schemaPage(definition, query) {
    const block = schemaBlock(definition)
    const sha256 = entry(definition).sha256 ??= createHash('sha256').update(block).digest('hex')
    let offset = 0
    if (query !== 'page') {
      const cursor = /^page:([a-f0-9]{64}):([1-9]\d{0,9})$/.exec(query)
      if (!cursor || cursor[1] !== sha256 || Number(cursor[2]) >= block.length
        || /[\uDC00-\uDFFF]/.test(block[Number(cursor[2])])) {
        throw new Error('Invalid or stale schema cursor. Restart with query:"page".')
      }
      offset = Number(cursor[2])
    }
    // Bound the JSON-escaped UTF-8 body, including CJK, quotes and backslashes.
    // Iterating by code point keeps surrogate pairs together at page boundaries.
    let end = offset, bytes = 0
    for (const char of block.slice(offset, offset + 1025)) {
      bytes += Buffer.byteLength(JSON.stringify(char)) - 2
      if (bytes > 1024) break
      end += char.length
    }
    const next = end < block.length ? `page:${sha256}:${end}` : null
    return JSON.stringify({ sha256, offset, next, chunk: block.slice(offset, end) })
  }

  return { toolIndex, projectedSchema, catalogRow, schemaBlock, schemaPage, listing }
}
