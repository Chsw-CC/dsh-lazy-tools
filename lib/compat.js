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
 * @param {any} [step] - optional DSH 0.2 admission set for a model step.
 * @returns {readonly any[]} definitions.
 */
export function listDefinitions(ctx, scope, step) {
  const tools = ctx.tools
  return isRegistryV2(tools) ? tools.getAll(scope) : tools.definitions(scope, step)
}

/** The host snapshot must survive nested calls, schema lookup and recall. */
export function stepOf(exec) {
  return exec.toolStep ?? exec.toolSet
}

/** Resolve an admitted definition. The old host also checks conditional activation. */
export function executableTool(ctx, name, scope, step) {
  const tools = ctx.tools
  if (!isRegistryV2(tools)) return tools.executable(name, scope, step)
  const definition = tools.get(name, scope)
  return definition && (step == null || step.declares(definition)) ? definition : undefined
}

/** Pass the original snapshot under the field the host pipeline actually reads. */
export function nestedContext(exec, registryV2) {
  const step = stepOf(exec)
  const parent = registryV2 ? { token: exec.token, host: exec.host } : exec.token
  return step == null ? { parent } : { parent, [registryV2 ? 'toolStep' : 'toolSet']: step }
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
