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

  return { toolIndex, projectedSchema, catalogRow, schemaBlock, listing }
}
