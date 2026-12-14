/** DSH 0.3 separates the model's root entries from the tools a program can call. */
import { createScope } from '@deepseek-ai/dsh-scope'
import * as pipeline from '@deepseek-ai/dsh-tools/pipeline'
import { executableTool, isRegistryV2, listDefinitions } from './compat.js'

// Only the official single-entry root exposes all scope registrations as SDK
// bindings. A custom or mixed root remains authoritative for its own entries.
function programEntry(entries) {
  return entries?.length === 1 && entries[0].name === 'run_code' ? entries[0] : undefined
}

// A private native root receives the live registrations from ToolsService. It
// never becomes an agent's root. All reads still pass the actual viewing scope
// so DSH applies its restrictions, provider activation and local overrides.
export function createRegistryReader(ctx) {
  const modern = isRegistryV2(ctx.tools)
  let registrations, probe
  const bindings = new WeakMap()
  if (modern && typeof ctx.tools.setRoot === 'function' && typeof ctx.plugin === 'function') {
    try {
      const key = {}
      const source = new pipeline.NativeToolRegistry('lazy-tools catalog')
      createScope(ctx, key).ctx.tools.setRoot(source)
      registrations = source
      probe = key
    } catch (error) {
      ctx.logger?.warn?.('lazy-tools: native catalog unavailable', error)
    }
  }

  function view(scope, step) {
    const entries = listDefinitions(ctx, scope, step)
    const program = programEntry(entries)
    const tools = program && registrations ? registrations.getAll(scope) : entries
    return { program, tools }
  }

  // AgentToolRegistry lists all its candidates globally, but only providers'
  // unconditional registrations are present in a fresh, non-agent scope.
  function conditionalNames(index) {
    if (!modern) {
      return new Set([...index.keys()].filter(name => typeof ctx.tools.get === 'function'
        && executableTool(ctx, name, undefined) === undefined))
    }
    if (!registrations) return new Set()
    const stable = new Set(registrations.getAll(probe))
    return new Set([...index.values()].filter(tool => !stable.has(tool)).map(tool => tool.name))
  }

  // A ToolStep declares only run_code in PTC mode. Pin its visible bindings
  // when the host renders the prompt, then intersect them with live access.
  function capture(scope, step) {
    if (!registrations || bindings.has(step) || !programEntry(step.declarations)) return
    bindings.set(step, new Set(registrations.getAll(scope)))
  }

  function admitted(tool, step) {
    if (!modern || !step) return true
    return step.declares(tool) || bindings.get(step)?.has(tool) === true
  }

  function get(name, scope, step) {
    if (!modern) return executableTool(ctx, name, scope, step)
    if (step?.agent && step.agent !== scope) return undefined
    const entry = ctx.tools.get(name, scope)
    if (entry) return !step || step.declares(entry) ? entry : undefined
    if (!registrations) return undefined
    const program = ctx.tools.get('run_code', scope)
    if (!program || (step && programEntry(step.declarations) !== program)) return undefined
    if (programEntry(listDefinitions(ctx, scope)) !== program) return undefined
    const tool = registrations.get(name, scope)
    return tool && (!bindings.has(step) || admitted(tool, step)) ? tool : undefined
  }

  // On 0.2 get() also sees an inactive local definition. It must block
  // fallback to a global namesake, even when executable() returns nothing.
  const lookup = (name, scope) => modern ? get(name, scope) : ctx.tools.get?.(name, scope)
  return { view, get, lookup, capture, admitted, conditionalNames, hasSource: !!registrations }
}
