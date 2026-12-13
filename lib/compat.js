/**
 * Tool-registry reads that differ between DSH 0.2 and DSH 0.3.
 *
 * 0.3 renamed the registry surface this plugin reads: `definitions()` became
 * `getAll()`, `executable()` became `get()`, the per-step admission object
 * (`ResolvedToolSet`) became `ToolStep` with `declarations`/`declares()`, and a
 * nested call's `parent` became a `{ token, host }` record instead of a bare
 * token. `toolErrorMessage` also left `dsh-tools/pipeline` for `dsh-error`.
 *
 * Both lines are supported, so every one of those reads goes through this
 * module: the running line is detected from the registry itself, never from a
 * version string.
 *
 * @module dsh-lazy-tools/compat
 */

/**
 * Whether the registry offers the 0.3 surface (`getAll`).
 * @param {any} tools - the `tools` service.
 * @returns {boolean} true on DSH 0.3 and later.
 */
export function isRegistryV2(tools) {
  return typeof tools?.getAll === 'function'
}

/**
 * Every definition a scope sees, after shadowing and restrictions.
 * @param {any} ctx - plugin context.
 * @param {any} scope - viewing agent, or undefined for the global view.
 * @returns {readonly any[]} definitions.
 */
export function listDefinitions(ctx, scope) {
  const tools = ctx.tools
  return isRegistryV2(tools) ? tools.getAll(scope) : tools.definitions(scope)
}

/**
 * The definition a call outside a model step may execute.
 * @param {any} ctx - plugin context.
 * @param {string} name - tool name.
 * @param {any} scope - calling agent, or undefined for the global view.
 * @returns {any} the definition, or undefined when the scope cannot execute it.
 */
export function executableTool(ctx, name, scope) {
  const tools = ctx.tools
  return isRegistryV2(tools) ? tools.get(name, scope) : tools.executable(name, scope)
}

/**
 * Whether the model step admitted one exact definition.
 * @param {any} step - `ToolStep` (0.3) or `ResolvedToolSet` (0.2); undefined outside a step.
 * @param {any} scope - calling agent.
 * @param {any} definition - definition resolved by the registry.
 * @returns {boolean} true when the step declared it, or when there is no step.
 */
export function stepDeclares(step, scope, definition) {
  if (step === undefined || step === null) return true
  if (typeof step.declares === 'function') return step.declares(definition)
  const view = typeof step.view === 'function' ? step.view(scope) : undefined
  return view === undefined ? true : view.has(definition.name)
}

/**
 * Whether the model step declared an entry by name, for the toolbox itself.
 * @param {any} step - `ToolStep` (0.3) or `ResolvedToolSet` (0.2); undefined outside a step.
 * @param {any} scope - calling agent.
 * @param {string} name - entry name.
 * @returns {boolean} true when the step declared the name, or when there is no step.
 */
export function stepDeclaresName(step, scope, name) {
  if (step === undefined || step === null) return true
  const declarations = step.declarations
  if (Array.isArray(declarations)) return declarations.some(definition => definition?.name === name)
  const view = typeof step.view === 'function' ? step.view(scope) : undefined
  return view === undefined ? true : view.has(name)
}

/**
 * The enclosing execution a nested call inherits.
 *
 * 0.3 carries a record so the child runs on the parent's host; 0.2 carries the
 * bare token and reads the target from `environment` itself.
 * @param {any} exec - the toolbox execution.
 * @param {boolean} registryV2 - whether this runtime uses the 0.3 surface.
 * @returns {any} the `parent` value for a nested execution input.
 */
export function parentOf(exec, registryV2) {
  return registryV2 ? { token: exec.token, host: exec.host } : exec.token
}

/**
 * Best-effort human-readable message from an arbitrary thrown value.
 *
 * Mirrors `errorMessage` from `@deepseek-ai/dsh-error`, which `dsh-tools/pipeline`
 * stopped re-exporting in 0.3.0. Kept local so the plugin does not add a peer.
 * @param {any} error - thrown value.
 * @returns {string} the message, or a string form.
 */
export function errorMessage(error) {
  if (error instanceof Error) return error.message
  if (typeof error === 'object' && error !== null && typeof error.message === 'string') return error.message
  return String(error)
}
