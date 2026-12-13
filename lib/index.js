/**
 * dsh-lazy-tools - on-demand tool and skill access for DeepSeek Harness.
 *
 * Every visible tool costs prompt tokens on every request. This plugin keeps a
 * small, fixed working set eager and puts the long tail behind one toolbox tool.
 *
 * The design answers one question: does a capable session still take the tool it
 * would have taken? Hiding a schema nobody needed is a win. Making the model
 * unsure enough to shell out, write a helper script, or guess twice is a large
 * loss, because a detour costs several whole requests while the schema it avoided
 * cost one line. Three facts about DSH decide the shape:
 *
 *   - the tool list is part of the cached prompt prefix, so a list that changes
 *     between steps pays full price on every request;
 *   - one discovery round trip is a whole extra request, which dwarfs the
 *     tokens it was protecting;
 *   - a model that is unsure does not ask twice, it improvises.
 *
 * Each session retains its original eager choices. DSH controls live registration,
 * permissions and conditional activation. A short, turn-local hint reveals likely
 * matches without rewriting the schema list. Parameter errors include a repair hint.
 *
 * Nested dispatch is never bypassed: it replays through this plugin's own
 * ToolExecutionPipeline, so approvals, guards, timeouts, post-execute policy and
 * result finalization behave exactly like a model-direct call.
 *
 * @module dsh-lazy-tools
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import z from '@deepseek-ai/schemastery'
import { defineTool, projectToolSchema } from '@deepseek-ai/dsh-tools'
import { ToolExecutionPipeline } from '@deepseek-ai/dsh-tools/pipeline'
import {
  DEFAULT_SUMMARY_CHARS,
  buildTieredCatalog,
  estimateTokens,
  parameterSignature,
} from './catalog.js'
import { applyGroupChoices, expandPatterns, isNativeOnly, readSelection, rootsOf } from './panel.js'
import { registerPanel } from './panel-routes.js'
import { createCompression, DEFAULT_MIN_CHARS } from './compression.js'
import { rankTools, renderHint, toolCatalog, userIntent } from './discovery.js'
import {
  errorMessage,
  executableTool,
  isRegistryV2,
  listDefinitions,
  parentOf,
  stepDeclares,
  stepDeclaresName,
} from './compat.js'

/** Cordis entry name; the Loader and the Settings service key on this exact id. */
export const name = 'dsh-lazy-tools'

/** Services required before the plugin activates. */
export const inject = ['tools', 'systemPrompt']

/** Default model-facing tool name. */
const DEFAULT_TOOL_NAME = 'toolbox'
/** Prompt section order: after first-party tool guidance, before the PTC SDK catalog. */
const GUIDE_ORDER = 4800
/** Hard cap on one catalog answer, so a listing cannot flood the context. */
const MAX_CATALOG_CHARS = 60000
/** Default token budget for one listing; measured, so English and Chinese cost the same. */
const DEFAULT_CATALOG_TOKEN_BUDGET = 1200
/** Tokens reserved for the section headers and status notes around both catalogs. */
const LIST_OVERHEAD_TOKENS = 80
/** Description budget kept per tool inside a schema answer. */
const SCHEMA_DESCRIPTION_CHARS = 600
/** Longest schema echoed back inside a rejected call instead of costing a lookup. */
const INLINE_SCHEMA_CHARS = 3000
/** How deep nested toolbox calls may nest before the guard refuses. */
const MAX_NESTING = 6
/** Total time the `plugins` action may spend probing inventory services. */
const INVENTORY_TIMEOUT_MS = 1500
/** How long skill discovery may take inside one listing before it is abandoned. */
const SKILL_TIMEOUT_MS = 2000
/** Narrowing attempts per agent before the plugin stops retrying and stays open. */
const MAX_VIEW_ATTEMPTS = 3

/**
 * Plugin configuration schema.
 *
 * `includePlugins` is volatile so the Settings page can add or remove plugin
 * ids without remounting the whole plugin; the next session reads the committed
 * reference. Every other field keeps the loader's ordinary remount semantics.
 */
export const Config = z.object({
  toolName: z.string().default(DEFAULT_TOOL_NAME),
  eager: z.union([z.array(z.string()), z.const(false)]),
  keep: z.union([z.array(z.string()), z.const(false)]),
  autoEager: z.boolean().default(true),
  includePlugins: z.array(z.string()).volatile().default([]),
  catalogDescriptionChars: z.natural().default(DEFAULT_SUMMARY_CHARS),
  catalogTokenBudget: z.natural().default(DEFAULT_CATALOG_TOKEN_BUDGET),
  hideOthers: z.boolean().default(true),
  toolHints: z.boolean().default(true),
  compressOutputs: z.boolean().default(true),
  compressionMinChars: z.natural().default(DEFAULT_MIN_CHARS),
  compressionTools: z.array(z.string()).default([]),
  compressionExclude: z.array(z.string()).default([]),
  skills: z.boolean().default(true),
})


/**
 * Tools a session reaches for before anyone tells it to, kept eager by default.
 *
 * Deferring them saves a few hundred tokens a request and costs a discovery
 * round trip before nearly every task, which is the wrong trade and the one that
 * pushes a model into shelling out instead of calling the tool. `run_code` joins
 * the set in PTC compositions; a name the running registry does not have is
 * skipped, so the list stays valid across deployments with different tool sets.
 */
const DEFAULT_CORE_TOOLS = [
  'read',
  'write',
  'edit',
  'apply_patch',
  'glob',
  'grep',
  'bash',
  'todo_write',
  // PTC compositions expose `run_code` instead of a shell. Keeping it eager
  // avoids a toolbox hop before every task there; the registry filter drops it
  // in compositions that do not have it. The name is literal so the plugin does
  // not depend on an export the package may not publish.
  'run_code',
]

// Structural plugin tools are classified at runtime (see isSessionCriticalTool).

// Runtime classification, not a release-time list: a plugin installed later
// still gets its structural tools kept eager without waiting for this package
// to ship a new name. Names catch the conventions, descriptions catch plugins
// that spell the capability out instead.
const UI_TOOL_NAME = /(?:^|_)(?:ui|genui|sidebar|panel|widget)(?:_|$)|^render_ui$|^validate_dsh_ui$/
const UI_TOOL_DESCRIPTION = /interactive ui|generative ui|ui card|genui|render(?:s|ing)?(?: an?)? ui|in the sidebar|sidebar of the calling|渲染\s*ui|界面卡片|侧边栏/i
const COMPRESSION_TOOL_NAME = /^(?:compress|decompress|compact|search_context|acp_status|mark_compress_point)$|^(?:context|history)_(?:compress|compact|fold)$|^(?:compress|compact)_(?:context|history)$|^fold_(?:context|history)$/
const COMPRESSION_TOOL_DESCRIPTION = new RegExp([
  // Compression tied to a conversation, context or history — not file bytes.
  'compress(?:es|ed|ing|ion)?[^.]{0,60}(?:conversation|context|history|transcript|session)',
  '(?:conversation|context|history|transcript|session)[^.]{0,60}(?:compress|compact|fold)',
  'compact(?:s|ed|ing|ion)?[^.]{0,60}(?:conversation|context|history|transcript|session)',
  'fold(?:s|ed|ing)?[^.]{0,60}history',
  'summari[sz](?:e|es|ing)[^.]{0,60}history',
  '压缩[^。]{0,30}(?:上下文|历史|会话|对话)',
  '(?:上下文|历史|会话|对话)[^。]{0,30}压缩',
  '折叠[^。]{0,20}(?:历史|上下文)',
].join('|'), 'i')

// Tools whose result IS an image. The toolbox answers with text only, so an
// image block handed back through it arrives as JSON and the picture is lost -
// the call succeeds and the user sees nothing. Matched by name where the
// convention exists, and by description where a plugin spells it out.
const IMAGE_TOOL_NAME = /^(?:generate_images?|edit_image|view_canvas|decompose_image_layers)$|_screenshot$/
const IMAGE_TOOL_DESCRIPTION = /return(?:s|ed|ing)?\s+the\s+images?\b|as\s+an?\s+inline\s+image|to\s+PNG\s+files|canvas\s+as\s+an\s+image|返回图片|图片附件/i

/**
 * Whether a tool is structural for the session rather than an optional feature.
 *
 * UI and context-compression plugins only work when the model can call their
 * tools directly; everything else stays discoverable through the toolbox.
 * @param {string} name - tool name.
 * @param {string} [description] - model-facing description.
 * @returns {boolean} true when the tool belongs to a session-critical plugin.
 */
function isSessionCriticalTool(name, description) {
  if (typeof name !== 'string' || name.length === 0) return false
  const text = typeof description === 'string' ? description : ''
  if (UI_TOOL_NAME.test(name) || UI_TOOL_DESCRIPTION.test(text)) return true
  if (COMPRESSION_TOOL_NAME.test(name)) return true
  if (COMPRESSION_TOOL_DESCRIPTION.test(text)) return true
  // An image result cannot survive the wrapper: keep it callable directly.
  if (IMAGE_TOOL_NAME.test(name)) return true
  return IMAGE_TOOL_DESCRIPTION.test(text)
}

/**
 * Normalise plugin configuration.
 * @param {Record<string, unknown>} config - raw loader configuration.
 * @returns {{toolName: string, eager: string[], autoEager: boolean, summaryChars: number, catalogTokenBudget: number, hideOthers: boolean, toolHints: boolean, includeSkills: boolean}} effective configuration.
 */
function normalizeConfig(config) {
  const raw = config ?? {}
  const toolName = typeof raw.toolName === 'string' && raw.toolName.length > 0 ? raw.toolName : DEFAULT_TOOL_NAME
  // `keep` was the earlier spelling of what `eager` means now; both are read.
  const requested = raw.eager !== undefined ? raw.eager : raw.keep
  const eager = Array.isArray(requested)
    ? requested.filter(entry => typeof entry === 'string' && entry !== toolName)
    : (requested === false ? [] : DEFAULT_CORE_TOOLS)
  return {
    toolName,
    eager,
    autoEager: raw.autoEager !== false,
    summaryChars: Number.isInteger(raw.catalogDescriptionChars) && raw.catalogDescriptionChars > 0
      ? raw.catalogDescriptionChars
      : DEFAULT_SUMMARY_CHARS,
    catalogTokenBudget: Number.isInteger(raw.catalogTokenBudget) && raw.catalogTokenBudget > 0
      ? raw.catalogTokenBudget
      : DEFAULT_CATALOG_TOKEN_BUDGET,
    hideOthers: raw.hideOthers !== false,
    toolHints: raw.toolHints !== false,
    includeSkills: raw.skills !== false,
  }
}

/**
 * Flatten model-facing content blocks into text.
 * @param {unknown} content - content blocks.
 * @returns {string} the joined text.
 */
function contentToText(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    else parts.push(JSON.stringify(block))
  }
  return parts.join('\n')
}

/**
 * Clip a catalog answer, never a tool payload. The note is part of the text, so
 * the model can tell a truncated listing from a short one.
 * @param {string} text - rendered catalog.
 * @returns {string} the text, or a clipped form naming the truncation.
 */
function clipCatalog(text) {
  if (text.length <= MAX_CATALOG_CHARS) return text
  return text.slice(0, MAX_CATALOG_CHARS) + '\n...[catalog truncated: '
    + (text.length - MAX_CATALOG_CHARS) + ' more characters; narrow it with the query parameter]'
}
/** Marker for a probe that ran out of time, so a timeout is not mistaken for an empty answer. */
const TIMED_OUT = Symbol('timed-out')

/**
 * Settle a probe into its three distinct outcomes: an answer, a rejection, and
 * silence. A caller that reports "unavailable" needs to tell those apart.
 * @param {Promise<unknown>} promise - work to bound.
 * @param {number} ms - deadline in milliseconds.
 * @returns {Promise<{value: unknown} | {error: unknown} | {timedOut: true}>} the outcome.
 */
async function settle(promise, ms) {
  let timer
  const deadline = new Promise(resolve => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms)
  })
  try {
    const raced = await Promise.race([promise, deadline])
    return raced === TIMED_OUT ? { timedOut: true } : { value: raced }
  } catch (error) {
    return { error }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Install the lazy tool view.
 * @param {any} ctx - plugin context.
 * @param {Record<string, unknown>} [config] - loader configuration.
 */
export function apply(ctx, config) {
  const options = normalizeConfig(config)
  // Which registry surface this runtime offers; every cross-version read goes
  // through compat.js, and nested executions need it to build `parent`.
  const registryV2 = isRegistryV2(ctx.tools)
  const toolName = options.toolName
  if (isNativeOnly(toolName)) throw new Error('The toolbox name conflicts with the native DSH tool "' + toolName + '"')
  const eager = options.eager
  const autoEager = options.autoEager
  const summaryChars = options.summaryChars
  const catalogTokenBudget = options.catalogTokenBudget
  const hideOthers = options.hideOthers
  const includeSkills = options.includeSkills

  /**
   * Plugin ids chosen in Settings. The field is volatile, so read the live
   * reference instead of the value normalizeConfig captured at activation.
   * @returns {string[]} selected Loader entry ids or module names.
   */
  function selectedPlugins() {
    const value = config?.includePlugins
    const current = value !== null && typeof value === 'object' && typeof value.get === 'function'
      ? value.get()
      : value
    return Array.isArray(current)
      ? current.filter(item => typeof item === 'string' && item.length > 0)
      : []
  }

  /**
   * Tool names that belong to a plugin selected in Settings, matched by the
   * plugin module's distinctive word roots. This is a convention, not a
   * registry owner link: a tool whose name shares no root stays in the toolbox
   * and can be added explicitly with `eager`.
   * @returns {Set<string>} selected plugin roots.
   */
  function selectedPluginRoots() {
    const selected = new Set(selectedPlugins())
    if (selected.size === 0) return selected
    const roots = new Set()
    let loader
    try {
      loader = typeof ctx.get === 'function' ? ctx.get('loader') : undefined
    } catch {
      loader = undefined
    }
    if (loader === undefined || typeof loader.entries !== 'function') return roots
    for (const entry of loader.entries()) {
      const id = entry?.id
      const moduleName = entry?.options?.name
      if (!selected.has(id) && !selected.has(moduleName)) continue
      for (const root of rootsOf(moduleName)) roots.add(root)
    }
    return roots
  }

  /**
   * Whether a tool name contains one of the selected plugin roots as a word.
   * @param {string} name - tool name.
   * @param {Set<string>} roots - selected plugin roots.
   * @returns {boolean} true when the tool belongs to a selected plugin by name.
   */
  function matchesSelectedPlugin(name, roots) {
    if (roots.size === 0) return false
    const words = String(name).toLowerCase().split(/[^a-z0-9]+/)
    for (const root of roots) {
      if (words.some(word => word === root || word === root + 's' || root === word + 's')) return true
    }
    return false
  }

  const logger = typeof ctx.logger?.warn === 'function' ? ctx.logger : undefined
  let callSequence = 0

  // --- cached tool index ------------------------------------------------
  // tools.definitions() rebuilds a scope view (two Maps) on every call, and it
  // is consulted on every step and every nested dispatch. Cache it against the
  // registry's own change notification instead.
  let indexCache
  let withheldCache = new WeakMap()
  // Rows for `list`, including projected signatures. Signatures are the expensive
  // part of a listing, so they are computed once per registry generation rather
  // than on every `list` call.
  let catalogRowsCache
  // Registry generation: a listing rendered before an await can tell that the
  // definitions it used are no longer the ones in force.
  let generation = 0
  // One projected schema block per definition object. Replaced on `tools/change`
  // so an in-place definition update cannot answer with an old block.
  let schemaBlocks = new WeakMap()
  // Projection is the shared input for signatures, token accounting and the
  // `schema` action; cache it per generation so a first listing does not project
  // each definition twice.
  let projectedSchemas = new WeakMap()

  /**
   * The global tool index, rebuilt only after a registry change.
   * @returns {Map<string, any>} name to definition.
   */
  function toolIndex() {
    if (indexCache !== undefined) return indexCache
    const index = new Map()
    try {
      for (const definition of listDefinitions(ctx, undefined)) index.set(definition.name, definition)
    } catch {
      // A shutting-down registry answers nothing; an empty index is correct.
    }
    indexCache = index
    return index
  }

  /**
   * One definition's projected schema for the current registry generation.
   * @param {any} definition - tool definition.
   * @returns {any} the projected schema.
   */
  function projectedSchema(definition) {
    const cached = projectedSchemas.get(definition)
    if (cached !== undefined) return cached
    const projected = projectToolSchema(definition, false)
    projectedSchemas.set(definition, projected)
    return projected
  }

  function signatureOf(definition) {
    try {
      return parameterSignature(projectedSchema(definition).parameters)
    } catch {
      return ''
    }
  }

  /**
   * Catalog rows for the current registry, signatures included.
   *
   * Projecting a schema and rendering its signature is the expensive half of a
   * listing, and the definitions do not change between `tools/change` events.
   * Cache the rows for the generation; `buildTieredCatalog` still filters and
   * budgets every individual `list` call.
   * @returns {Array<{name: string, description: string, signature: string}>} rows.
   */
  function catalogRows() {
    if (catalogRowsCache !== undefined) return catalogRowsCache
    const rows = []
    for (const definition of toolIndex().values()) {
      if (isNativeOnly(definition.name)) continue
      rows.push({ name: definition.name, description: definition.description ?? '', signature: signatureOf(definition) })
    }
    catalogRowsCache = rows
    return rows
  }

  // DSH also emits tools/change for our own scoped presentation filter. Its
  // synchronous notifications must not invalidate every other agent's view.
  let updatingView = false
  ctx.on('tools/change', () => {
    if (updatingView) return
    generation += 1
    indexCache = undefined
    withheldCache = new WeakMap()
    catalogRowsCache = undefined
    schemaBlocks = new WeakMap()
    projectedSchemas = new WeakMap()
  })

  /**
   * Estimated prompt tokens the lazy view withholds, so the saving is measured
   * rather than asserted.
   *
   * Measured per schema, not by feeding a run of `x` characters to the estimator:
   * that trick prices a Chinese description at a quarter of its real cost, which
   * understates exactly the profiles this number is meant to describe.
   * @returns {number} estimated tokens.
   */
  function withheldTokens(agent) {
    const index = sessions.get(agent)?.deferred ?? toolIndex()
    if (withheldCache.has(index)) return withheldCache.get(index)
    let total = 0
    for (const definition of index.values()) {
      if (definition.name === toolName || isNativeOnly(definition.name)) continue
      try {
        total += estimateTokens(JSON.stringify(projectedSchema(definition)))
      } catch {
        // A definition that cannot project contributes nothing measurable.
      }
    }
    withheldCache.set(index, total)
    return total
  }

  /**
   * Whether a tool can be called directly by this step, without the toolbox.
   * @param {any} exec - the toolbox execution.
   * @param {string} name - tool name.
   * @returns {boolean} true when the step admits an executable definition.
   */
  function directTool(exec, name) {
    const definition = executableTool(ctx, name, exec.agent)
    return definition !== undefined && stepDeclares(exec.toolStep, exec.agent, definition)
  }

  /**
   * Resolve direct tools using DSH step admission. For a deferred tool require
   * the identical definition in the caller's pre-filter view and the registry.
   * @param {string} tool - tool name.
   * @param {any} scope - calling agent.
   * @param {any} toolStep - DSH admission for the ongoing tool batch (0.3 `ToolStep`, 0.2 `ResolvedToolSet`).
   * @returns {any} the definition, when one exists.
   */
  function resolveTool(tool, scope, toolStep) {
    if (isNativeOnly(tool)) return undefined
    const registered = executableTool(ctx, tool, scope)
    if (registered !== undefined) return stepDeclares(toolStep, scope, registered) ? registered : undefined
    // An unadmitted scoped registration must never fall back to its global namesake.
    if (ctx.tools.get?.(tool, scope) != null) return undefined
    const deferred = currentView(scope)?.deferred?.get(tool)
    if (!deferred || toolIndex().get(tool) !== deferred) return undefined
    if (!stepDeclaresName(toolStep, scope, toolName)) return undefined
    // Without an admission set, DSH only returns unconditional registrations.
    return executableTool(ctx, tool, undefined) === deferred ? deferred : undefined
  }

  function availableRows(agent) {
    const deferred = currentView(agent)?.deferred
    const rows = catalogRows()
    if (!deferred) {
      if (agent == null) return rows
      const visible = new Set(listDefinitions(ctx, agent).map(tool => tool.name))
      return rows.filter(row => visible.has(row.name))
    }
    const index = toolIndex()
    return rows.filter(row => deferred.has(row.name) && deferred.get(row.name) === index.get(row.name))
  }
  /**
   * Names close to a wrong guess. A typo should cost one retry inside the turn
   * that made it, never a `list` round trip: the round trip is a whole request,
   * the retry is not.
   * @param {string} wrong - the name the model tried.
   * @returns {string[]} up to three candidates, best first.
   */
  function nearestTools(wrong, agent) {
    if (typeof wrong !== 'string') return []
    const target = wrong.trim().toLowerCase()
    if (target.length === 0) return []
    const scored = []
    for (const { name } of availableRows(agent)) {
      if (name === toolName || isNativeOnly(name)) continue
      const flat = name.toLowerCase()
      let score = 0
      if (flat.includes(target) || target.includes(flat)) score += 100
      const common = Math.min(flat.length, target.length)
      for (let at = 0; at < common; at++) {
        if (flat[at] !== target[at]) break
        score += 3
      }
      for (const part of target.split(/[_.:-]/)) {
        if (part.length > 2 && flat.includes(part)) score += 20
      }
      if (score > 0) scored.push({ score, name })
    }
    scored.sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : 1))
    return scored.slice(0, 3).map(entry => entry.name)
  }

  // Nested dispatches share ONE pipeline, so every policy wrapper, guard and
  // approval listener sees them exactly like a direct model call.
  const pipeline = new ToolExecutionPipeline(ctx, {
    get(tool, scope, toolStep) {
      // Never dispatch a different implementation after a guard or approval wait.
      const definition = resolveTool(tool, scope, toolStep)
      return callChain.getStore()?.definition === definition ? definition : undefined
    },
  })

  // The host records a successful root-level skill call for the current turn.
  // Reading its body from the registry cannot substitute for that event.
  function hasNativeSkill(agent) {
    if (toolIndex().has('skill')) return true
    return agent != null && ctx.tools.get?.('skill', agent) != null
  }

  function nativeHint(name) {
    return name === 'skill'
      ? 'Use the native "skill" tool directly when DSH makes it available. Only a direct call can activate an action card.'
      : 'Use "propose_action" directly only when DSH offers it after the matching native skill was loaded in the main conversation this turn.'
  }

  /** The skills registry, when this composition mounts one. */
  function skillsService() {
    try {
      return ctx.get('skills')
    } catch {
      return undefined
    }
  }

  /**
   * Resolve the calling agent's working directory for skill discovery.
   * @param {any} agent - calling agent.
   * @param {AbortSignal | undefined} signal - caller cancellation.
   * @returns {Promise<string | undefined>} the directory, when known.
   */
  async function workingDirectoryOf(agent, signal) {
    try {
      const service = ctx.get('workingDirectory')
      if (service === undefined || service === null || agent === undefined) return undefined
      return await service.ensure(agent, signal)
    } catch {
      return undefined
    }
  }

  /**
   * List the skills the calling agent can load.
   *
   * Bounded on purpose: skill discovery may walk the workspace, and `list` is the
   * first call of a session, so a provider that never answers must not hold the
   * catalog hostage. A timeout is reported rather than hidden, so an empty skill
   * list can be told apart from an unanswering one.
   * @param {any} agent - calling agent.
   * @param {AbortSignal | undefined} signal - caller cancellation.
   * @returns {Promise<{rows: Array<{name: string, description: string}>, note: string}>} skills plus a note.
   */
  async function listSkills(agent, signal) {
    const skills = skillsService()
    if (skills === undefined || skills === null) return { rows: [], note: '' }
    const outcome = await settle((async () => {
      const cwd = await workingDirectoryOf(agent, signal)
      const found = await skills.list({ cwd, signal, scope: agent })
      return found.filter(summary => summary?.invocation?.modelInvocable !== false).map(summary => ({
        name: typeof summary === 'string'
          ? summary
          : (typeof summary?.name === 'string' ? summary.name : ''),
        description: typeof summary?.description === 'string' ? summary.description : '',
      }))
    })(), SKILL_TIMEOUT_MS)
    if ('value' in outcome) return { rows: outcome.value, note: '' }
    // A broken provider must not take the whole catalog down, and must not read
    // as "there are no skills": those are different states for the model.
    return {
      rows: [],
      note: outcome.timedOut
        ? '(skill catalog unavailable: no answer within ' + (SKILL_TIMEOUT_MS / 1000) + 's; the tools above are unaffected)'
        : '(skill catalog unavailable: the provider failed; the tools above are unaffected)',
    }
  }

  /**
   * Render one tool schema the way the `schema` action reports it.
   * @param {any} definition - tool definition.
   * @returns {string} the JSON block.
   */
  function schemaBlock(definition) {
    const cached = schemaBlocks.get(definition)
    if (cached !== undefined) return cached
    const projected = projectedSchema(definition)
    const raw = typeof projected.description === 'string' ? projected.description : ''
    const description = raw.length > SCHEMA_DESCRIPTION_CHARS
      ? raw.slice(0, SCHEMA_DESCRIPTION_CHARS) + '…'
      : raw
    // Parameters stay verbatim: a clipped parameter tree is JSON the model
    // cannot call, which is worse than a longer answer.
    const block = JSON.stringify({ name: projected.name, description, parameters: projected.parameters }, null, 2)
    schemaBlocks.set(definition, block)
    return block
  }

  /**
   * The schema hint attached to a rejected nested call.
   *
   * A failure is exactly when the model needs the parameter list, so shipping it
   * here costs nothing extra and saves the `schema` request that would otherwise
   * follow. A long schema is left to that request: the hint must not itself become
   * the flood it exists to prevent.
   * @param {any} definition - the tool that rejected the call.
   * @returns {string} an inline schema hint, or '' when it is too long to inline.
   */
  function hintFor(definition) {
    try {
      const block = schemaBlock(definition)
      if (block.length > INLINE_SCHEMA_CHARS) {
        // A schema larger than the inline cap would flood the answer it is meant
        // to rescue, but silence leaves the model guessing: point at the lookup.
        return '\n\n(Parameters of "' + definition.name + '" are too large to repeat here: '
          + '{action:"schema", tools:["' + definition.name + '"]} returns them.)'
      }
      return '\n\nParameters of ' + definition.name + ':\n' + block
    } catch {
      return ''
    }
  }
  /**
   * Run one nested tool call through the shared pipeline.
   * @param {string} tool - tool name.
   * @param {any} input - tool arguments.
   * @param {any} exec - the toolbox execution.
   * @returns {Promise<{ok: boolean, text: string}>} the nested outcome as text.
   */
  async function callTool(tool, input, exec) {
    const wanted = typeof tool === 'string' ? tool.trim() : ''
    if (wanted.length === 0) {
      throw new Error('action "call" requires "tool": the exact name from {action:"list"}')
    }
    if (wanted === toolName) throw new Error('the toolbox cannot call itself; use its own actions instead')
    if (isNativeOnly(wanted)) throw new Error(nativeHint(wanted))
    const view = currentView(exec.agent)
    if (view?.installed && !view.deferred.has(wanted) && directTool(exec, wanted)) {
      throw new Error('Call "' + wanted + '" directly with its own schema. It is already available in this session.')
    }
    let definition = resolveTool(tool, exec.agent, exec.toolStep)
    let dispatchName = tool
    // A name copied with surrounding whitespace is still the same tool; only
    // fall back to the trimmed spelling when the literal one does not resolve.
    if (definition === undefined && wanted !== tool) {
      definition = resolveTool(wanted, exec.agent, exec.toolStep)
      if (definition !== undefined) dispatchName = wanted
    }
    if (definition === undefined) {
      const near = nearestTools(wanted, exec.agent)
      throw new Error('unknown tool "' + tool + '"'
        + (near.length > 0 ? '; closest: ' + near.join(', ') : '')
        + ' — run {action:"list"} to see toolbox entries')
    }
    // Models sometimes send the argument object as a JSON string; parsing it
    // here turns that into a normal call instead of a schema rejection. A
    // missing or non-object value is a wrapper-contract error, never a silent
    // {}: forwarding it makes the inner tool report its own missing property,
    // and a model told the wrong layer retries the wrapper instead.
    let parsed = input
    if (parsed === undefined) {
      const params = definition.parameters
      // Omission is unambiguous only for a declaration with no parameters.
      if (params && (Object.keys(params).length === 0 ||
          (params.type === 'object' && params.properties && !Object.keys(params.properties).length && !params.required?.length))) {
        parsed = {}
      }
    }
    if (typeof parsed === 'string') {
      try {
        parsed = JSON.parse(parsed)
      } catch {
        // Not JSON: report the wrapper contract rather than the inner tool.
      }
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('toolbox {action:"call", tool:"' + wanted + '", ...} was invoked WITHOUT a valid "arguments" field (got '
        + (input === undefined ? 'nothing' : JSON.stringify(input).slice(0, 120)) + '). '
        + 'The wrapper requires action, tool, and arguments: {action:"call", tool:"' + wanted + '", arguments:{...the tool params...}}. '
        + 'Do NOT put the tool params at the toolbox top level, and do NOT use "tools" (that is only for action:"schema").'
        + (definition !== undefined ? hintFor(definition) : ''))
    }
    const depth = callChain.getStore()?.depth ?? 0
    if (depth >= MAX_NESTING) {
      throw new Error('toolbox nesting limit reached (' + MAX_NESTING
        + '): a tool called back into the toolbox instead of returning. Answer with what you already have.')
    }
    return await callChain.run({ depth: depth + 1, definition }, () => dispatch(dispatchName, parsed, exec, definition))
  }

  /**
   * Dispatch one nested call inside the depth frame established by the caller.
   * @param {string} dispatchName - resolved tool name to dispatch.
   * @param {any} parsed - declared argument object.
   * @param {any} exec - outer execution context.
   * @param {any} definition - resolved definition used for the failure hint.
   * @returns {Promise<{ok: boolean, text: string}>} the nested outcome.
   */
  async function dispatch(dispatchName, parsed, exec, definition) {
    const prepared = await pipeline.prepare({
      callId: toolName + '-' + (++callSequence),
      name: dispatchName,
      arguments: parsed,
      ...(exec.agent === undefined ? {} : { agent: exec.agent }),
      ...(exec.toolStep === undefined ? {} : { toolStep: exec.toolStep }),
      parent: parentOf(exec, registryV2),
      signal: exec.signal,
    })
    const outcome = prepared.kind === 'dispatch' ? await pipeline.dispatch(prepared.exec) : prepared
    const result = await pipeline.complete(prepared.exec, outcome)
    for (const context of result.additionalContexts ?? []) exec.deferContext(context)
    if (result.concludesTurn === true && typeof exec.concludeTurn === 'function') exec.concludeTurn()
    const text = contentToText(result.content)
    const reason = result.error?.message ?? 'the call failed'
    const code = result.error?.info?.code
    const badArgs = result.isError && prepared.kind === 'dispatch' && (code === 'INVALID_ARGS'
      || (code === undefined && /^invalid arguments\b/i.test(reason)))
    // A completed or denied operation must not be encouraged again on the next step.
    const state = sessions.get(exec.agent)
    if (!badArgs && state?.matches) state.matches = state.matches.filter(row => row.definition !== definition)
    if (result.isError) return { ok: false, text: (text || reason) + (badArgs ? hintFor(definition) : '') }
    return { ok: true, text: text || 'tool "' + dispatchName + '" returned an empty result' }
  }
  const compression = createCompression({
    toolName, config, saved: readSelection().compression, resolve: resolveTool,
    protectedTool: (name, description) => isNativeOnly(name) || isSessionCriticalTool(name, description),
  })
  const actionChoices = includeSkills
    ? ['list', 'schema', 'call', 'skill', 'plugins']
    : ['list', 'schema', 'call', 'plugins']
  if (config?.compressOutputs !== false) actionChoices.push('recall')
  const toolbox = defineTool({
    name: toolName,
    description: 'Discover and run deferred tools. For a known deferred name use {action:"call",tool:"name",arguments:{...}}. '
      + 'For a missing capability search first with {action:"list",query:"service operation"} before resorting to scripts or raw HTTP. '
      + 'Use a matching tool for the requested operation. Already visible tools are called directly.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: actionChoices,
        description: 'list = toolbox entries with parameter signatures'
          + (includeSkills ? ', plus fallback skills when no native loader is registered' : '')
          + '; schema = full JSON parameter schemas; call = run one tool'
          + (includeSkills ? '; skill = read instructions only when the native skill tool is absent' : '')
          + '; plugins = installed plugin inventory.'
          + (config?.compressOutputs === false ? '' : ' recall = original output by query ID from a lazy-tools footer.'),
      },
      query: {
        type: 'string',
        description: 'List filter: tool name, provider and operation, or short Chinese or English keywords.'
          + (config?.compressOutputs === false ? '' : ' Required for recall: the ID from the summary.'),
      },
      tools: {
        // Accept one name as well as the documented array; a model that sends
        // `tools:"read"` should reach the normaliser instead of INVALID_ARGS.
        type: 'json',
        description: 'Only for action schema: one exact tool name, or an array of them.',
      },
      tool: {
        type: 'string',
        description: 'Only for action call: exact tool name to run.',
      },
      arguments: {
        type: 'json',
        description: 'Only for action call: the argument object that tool declares.',
      },
      skill: {
        type: 'string',
        description: 'Exact skill name for fallback reading. Prefer the native skill tool when available.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args, exec) {
      switch (args.action) {
        case 'list': {
          const catalogOptions = { maxChars: summaryChars, query: args.query, budgetTokens: catalogTokenBudget }
          // The signature rides beside the summary: a model that can see
          // read(path:str, offset?:int) usually just calls it, and the schema request
          // that would otherwise follow is a whole extra turn. Projecting the
          // schema first means both authoring shapes read the same way.
          const renderTools = () => toolCatalog(
            availableRows(exec.agent),
            { ...catalogOptions, exclude: [toolName] },
          )
          // A listing must describe one registry generation: skill discovery
          // awaits below, and a tool replaced during that wait would leave a
          // stale row beside a fresh count.
          const startedIn = generation
          let tools = renderTools()
          let skillListing = includeSkills && !hasNativeSkill(exec.agent)
            ? await listSkills(exec.agent, exec.signal)
            : undefined
          if (generation !== startedIn) {
            tools = renderTools()
            if (skillListing && hasNativeSkill(exec.agent)) skillListing = undefined
          }
          // One budget covers both catalogs: a skills list that fits its own 1200
          // tokens would push the answer past the documented limit when the tool
          // catalog already spent most of it. Headers and status notes are reserved
          // before the skills catalog gets a share.
          const skillCatalog = skillListing
            ? buildTieredCatalog(skillListing.rows, {
              ...catalogOptions,
              budgetTokens: Math.max(0, catalogTokenBudget - tools.estimatedTokens - LIST_OVERHEAD_TOKENS),
            })
            : { shown: 0, text: '', tier: 1 }
          const parts = [
            'Tools (' + tools.shown + ', about ' + withheldTokens(exec.agent) + ' tokens of schemas withheld'
              + (tools.tier === 1 ? '' : ', listing tier ' + tools.tier) + '):',
            tools.text.length > 0 ? tools.text : '(none)',
          ]
          // A query that names tools only must not answer with an empty skills
          // section: it reads as "no skills exist" when the question was about tools.
          const showSkills = skillListing
            && (args.query === undefined || skillCatalog.shown > 0 || skillListing.note.length > 0)
          if (showSkills) {
            parts.push('', 'Skills (' + skillCatalog.shown + '):',
              skillCatalog.text.length > 0 ? skillCatalog.text : '(none)')
            if (skillListing.note.length > 0) parts.push(skillListing.note)
          }
          return { ok: true, text: clipCatalog(parts.join('\n')) }
        }
        case 'schema': {
          // Normalise names before resolving: a model sometimes sends numbers,
          // blank strings, duplicates or surrounding whitespace in `tools`. An
          // invalid entry must not turn into a lookup or a duplicated schema block.
          const names = []
          const addName = rawName => {
            if (typeof rawName !== 'string') return
            const name = rawName.trim()
            if (name.length > 0 && names.indexOf(name) < 0) names.push(name)
          }
          // A model sometimes sends the array as a JSON string ("[\"x\"]"),
          // the same shape call accepts for arguments. Parsing it first keeps
          // the answer from naming the requested tool as unknown.
          let toolsInput = args.tools
          if (typeof toolsInput === 'string') {
            try {
              const parsedTools = JSON.parse(toolsInput)
              if (Array.isArray(parsedTools)) toolsInput = parsedTools
            } catch {
              // Not JSON: it is the singular name form below.
            }
          }
          if (Array.isArray(toolsInput)) {
            for (const rawName of toolsInput) addName(rawName)
          } else {
            // Accept the singular string form too; the parameter is declared as
            // an array, but a one-name request is unambiguous either way.
            addName(toolsInput)
          }
          if (names.length === 0) addName(args.tool)
          if (names.length === 0) {
            throw new Error('action "schema" requires "tools": one or more non-empty tool names from {action:"list"}')
          }
          const blocks = []
          const missing = []
          const native = []
          const omitted = []
          let size = 0
          for (const name of names) {
            if (isNativeOnly(name)) {
              native.push(nativeHint(name))
              continue
            }
            let definition
            try {
              definition = resolveTool(name, exec.agent, exec.toolStep)
            } catch {
              definition = undefined
            }
            if (definition === undefined) {
              missing.push(name)
              continue
            }
            let block
            try {
              block = schemaBlock(definition)
            } catch {
              missing.push(name)
              continue
            }
            // A JSON block cut in half is a schema the model cannot parse. Keep
            // every included schema whole and name the ones that did not fit.
            if (blocks.length > 0 && size + block.length > MAX_CATALOG_CHARS) {
              omitted.push(name)
              continue
            }
            blocks.push(block)
            size += block.length + 2
          }
          if (missing.length > 0) {
            const near = []
            for (const name of missing) {
              for (const candidate of nearestTools(name, exec.agent)) {
                if (near.indexOf(candidate) < 0) near.push(candidate)
              }
            }
            blocks.push('Unknown tool(s): ' + missing.join(', ')
              + (near.length > 0 ? '; closest: ' + near.join(', ') : ''))
          }
          if (omitted.length > 0) {
            blocks.push('(' + omitted.length + ' more schema(s) did not fit one answer: ' + omitted.join(', ')
              + ' — ask for them in a second {action:"schema"} call; every schema above is complete)')
          }
          return { ok: !missing.length && !native.length, text: blocks.concat(native).join('\n\n') }
        }
        case 'recall':
          return compression.recall(exec, args.query)
        case 'call': {
          const outcome = await callTool(args.tool, args.arguments, exec)
          // Deliberately unclipped: this is the tool's own payload, and a
          // shortened result would be a lie about what the tool returned.
          // A nested failure must reach the harness as a real tool error:
          // render() projects only text, so returning ok:false would hand the
          // model a successful result whose body happens to start with "Error".
          if (!outcome.ok) throw new Error(outcome.text)
          return { ok: true, text: outcome.text }
        }
        case 'skill': {
          if (!includeSkills) {
            throw new Error('the skill action is disabled by "skills: false"; tools remain available')
          }
          if (typeof args.skill !== 'string' || args.skill.trim().length === 0) {
            throw new Error('action "skill" requires "skill": an exact name from {action:"list"}')
          }
          const skillName = args.skill.trim()
          if (hasNativeSkill(exec.agent)) throw new Error(nativeHint('skill'))
          const skills = skillsService()
          if (skills === undefined || skills === null) {
            throw new Error('no skill registry is mounted in this composition')
          }
          const cwd = await workingDirectoryOf(exec.agent, exec.signal)
          const lookup = { cwd, signal: exec.signal, scope: exec.agent }
          // DSH checks both the catalog entry and the loaded definition.
          if (typeof skills.list === 'function') {
            const entries = await skills.list(lookup)
            const summary = entries.find(item => (typeof item === 'string' ? item : item?.name) === skillName)
            if (!summary) throw new Error('unknown skill "' + skillName + '" - refresh the skill catalog')
            if (summary.invocation?.modelInvocable === false) {
              throw new Error('This skill is unavailable for model invocation')
            }
          }
          if (hasNativeSkill(exec.agent)) throw new Error(nativeHint('skill'))
          const loaded = await skills.get(skillName, lookup)
          if (loaded === undefined || loaded === null) {
            throw new Error('unknown skill "' + skillName + '" - run {action:"list"} to see the available skills')
          }
          if (hasNativeSkill(exec.agent)) throw new Error(nativeHint('skill'))
          if (loaded.invocation?.modelInvocable === false) {
            throw new Error('This skill is unavailable for model invocation')
          }
          // Instructions are read to the end: a cut rule is an obeyed-wrong rule.
          return { ok: true, text: String(loaded.content ?? '') }
        }
        case 'plugins': {
          const inventory = await listInstalledPlugins()
          const lines = ['Installed plugins (' + inventory.rows.length + ') from ' + inventory.source + ':']
          if (inventory.rows.length === 0) {
            lines.push('(no plugin inventory service answered; {action:"list"} still browses toolbox entries)')
          } else {
            for (const row of inventory.rows) lines.push('- ' + row.name + ' [' + (row.enabled ? 'on' : 'off') + ']')
          }
          return { ok: true, text: clipCatalog(lines.join('\n')) }
        }
        default:
          throw new Error('invalid action "' + String(args.action) + '": expected ' + actionChoices.join(', '))
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: toolName + ' - ' + String(args?.action ?? 'list'),
      kind: 'other',
      rawInput: args?.tool ?? args?.tools ?? args?.skill ?? args?.query,
    }),
  })


  ctx.tools.register(toolbox)

  // --- per-agent view state ---------------------------------------------
  /** Per-agent lazy view state. */
  const sessions = new WeakMap()
  /** Nested toolbox depth per agent, so a tool that calls back in cannot recurse forever. */
  // Depth follows the async call chain, so it also guards embeddings that call
  // the toolbox without an agent object. A WeakMap keyed by agent missed those.
  const callChain = new AsyncLocalStorage()

  /**
   * Read one agent's view state.
   * @param {any} agent - owning agent.
   * @returns {any} live state including the presentation filter and deferred definitions.
   */
  function stateOf(agent) {
    let state = sessions.get(agent)
    if (state === undefined) {
      state = { installed: false, attempts: 0 }
      sessions.set(agent, state)
    }
    return state
  }

  /**
   * The names this session keeps eager, toolbox first. Patterns may use `*`.
   * @returns {string[]} the allow list.
   */
  function currentAllow(selection = readSelection(), index = toolIndex(), protectedNames = protectedToolNames(index)) {
    const names = expandPatterns([toolName, ...eager, ...(selection.eager ?? [])], index)
    for (const name of structuralTools(index)) names.add(name)
    const roots = selectedPluginRoots()
    if (roots.size) {
      for (const name of index.keys()) if (matchesSelectedPlugin(name, roots)) names.add(name)
    }
    return applyGroupChoices(index, names, selection.groups, protectedNames, selection.tools)
  }

  const structuralCache = new WeakMap()

  function structuralTools(index) {
    if (!structuralCache.has(index)) {
      const names = []
      for (const [name, definition] of index) {
        if (name === toolName) continue
        // Permission to pass the session mask leaves activation to DSH's when().
        const conditional = typeof ctx.tools.get === 'function' && executableTool(ctx, name, undefined) === undefined
        if (isNativeOnly(name) || conditional || (autoEager && isSessionCriticalTool(name, definition.description))) names.push(name)
      }
      structuralCache.set(index, names)
    }
    return structuralCache.get(index)
  }

  function protectedToolNames(index = toolIndex()) {
    return new Set([toolName, ...DEFAULT_CORE_TOOLS, ...structuralTools(index)])
  }

  function currentView(agent) {
    const state = sessions.get(agent)
    if (state?.installed && state.generation !== generation) installLazyView(agent)
    return state
  }

  // Keep user choices stable and re-evaluate permissions. DSH exposes a single
  // merged scope view and emits tools/change for registrations and restrictions.
  // On change, read the scope with only our filter detached and immediately
  // restore it synchronously. No model step, await or execution runs in between.
  function installLazyView(agent) {
    if (!hideOthers || agent === undefined || agent === null) return
    const state = stateOf(agent)
    if (updatingView || (state.installed && state.generation === generation)) return
    if (state.attempts >= MAX_VIEW_ATTEMPTS) return
    const known = toolIndex()
    // Fail open: narrowing before the toolbox is visible would leave the agent
    // with no capability at all. The next step retries.
    if (!known.has(toolName)) {
      state.deferred = new Map()
      state.matches = []
      return
    }
    const initial = state.allow ?? currentAllow(undefined, known).filter(name => known.has(name))
    const direct = new Set(initial.filter(name => known.has(name)))
    for (const name of structuralTools(known)) direct.add(name)
    // The admission set is invalid until both the scope read and filter succeed.
    state.deferred = new Map()
    state.installed = false
    updatingView = true
    try {
      state.release?.()
      state.release = undefined
      const scoped = new Map(listDefinitions(ctx, agent).map(tool => [tool.name, tool]))
      if (!scoped.has(toolName)) return
      // 0.3 rejects an allow list naming a tool the scope does not know, so the
      // selection is narrowed to what this agent actually sees.
      state.release = agent.ctx.tools.restrict({ allow: [...direct].filter(name => scoped.has(name)) })
      state.allow = initial
      for (const [name, tool] of known) {
        if (!direct.has(name) && scoped.get(name) === tool) state.deferred.set(name, tool)
      }
      state.generation = generation
      state.installed = true
      state.attempts = 0
    } catch (error) {
      state.attempts += 1
      if (state.attempts >= MAX_VIEW_ATTEMPTS && logger !== undefined) {
        logger.warn('lazy-tools: cannot narrow tools for agent ' + String(agent.id) + ': ' + errorMessage(error))
      }
    } finally {
      updatingView = false
    }
  }

  /**
   * Read the installed-plugin inventory from whichever service this composition
   * provides, tolerating every listing shape it may answer with and a service
   * that never answers at all.
   * @returns {Promise<{source: string, rows: Array<{name: string, enabled: boolean}>}>} the inventory.
   */
  async function listInstalledPlugins() {
    // One deadline covers every service and method probe. Per-call deadlines
    // alone let four hanging methods on one service cost 4 x 1.5 s, and three
    // services could hold `plugins` for roughly 18 s before it answered empty.
    const deadline = Date.now() + INVENTORY_TIMEOUT_MS
    for (const key of ['pluginInventory', 'inventory', 'pluginManager']) {
      let service
      try {
        service = ctx.get(key)
      } catch {
        service = undefined
      }
      if (service === undefined || service === null) continue
      for (const method of ['listBundles', 'list', 'bundles', 'entries']) {
        if (typeof service[method] !== 'function') continue
        const remaining = deadline - Date.now()
        if (remaining <= 0) return { source: 'the tool registry', rows: [] }
        let raw
        try {
          const outcome = await settle(Promise.resolve(service[method]()), remaining)
          // A rejection means this method is not the inventory; try the next one.
          // A timeout means the budget is gone, so stop probing altogether.
          if ('error' in outcome) continue
          if ('timedOut' in outcome) return { source: 'the tool registry', rows: [] }
          raw = outcome.value
        } catch {
          continue
        }
        // Only an array is an inventory. An object without an array field is a
        // different service shape, not "zero plugins", so keep probing.
        let list
        if (Array.isArray(raw)) list = raw
        else if (Array.isArray(raw?.items)) list = raw.items
        else if (Array.isArray(raw?.bundles)) list = raw.bundles
        else if (Array.isArray(raw?.entries)) list = raw.entries
        else continue
        const rows = list.map(item => ({
          name: String(item?.name ?? item?.id ?? item?.title ?? item?.package ?? 'unknown'),
          enabled: item?.enabled !== false && item?.disabled !== true,
        }))
        return { source: key + '.' + method, rows }
      }
    }
    return { source: 'the tool registry', rows: [] }
  }
  // Model-facing guidance. A stable string, so it never invalidates the cache by
  // itself, and explicit about what NOT to do: an unstated rule is the one the
  // model breaks by reaching for a shell. When skills are disabled the skill line
  // is absent too, so the guide never advertises an action that will be refused.
  const guide = [
    'Call visible tools directly. For other capabilities use ' + toolName + '.',
    'A missing declaration can mean a tool is deferred. Before using a script, CLI, raw API or declaring it unavailable,',
    'look for the appropriate tool and use it if authorized. Follow explicit user constraints and tool policies.',
    '- {action:"list", query:"service operation"} - search by exact name or short keywords. Omit query to browse.',
    '- {action:"schema", tools:["name"]} - the exact JSON parameters.',
    '- {action:"call", tool:"name", arguments:{...}} - run it through the normal approval, guard and timeout pipeline.',
    includeSkills
      ? '- Use native skill directly. Without a native loader, {action:"skill", skill:"name"} reads instructions only. {action:"plugins"} - the installed plugin inventory.'
      : '- {action:"plugins"} - the installed plugin inventory.',
    'Use exact names from discovery. If arguments fail validation, correct them using the schema.',
    'Respect denials and cancellation. Check side effects before retrying a failed operation.',
  ].join('\n')

  const registerGuide = () => ctx.systemPrompt.section({
    name: 'lazy-tools:guide',
    order: GUIDE_ORDER,
    text: guide,
    interpolate: false,
  })
  // Keep the section on this plugin's fiber, so unloading the plugin removes it.
  if (typeof ctx.effect === 'function') ctx.effect(registerGuide, 'lazy-tools:guide')
  else registerGuide()

  // Dynamic context is scoped to one agent. No generated text enters the user's message.
  const suggest = hideOthers && options.toolHints && typeof ctx.systemPrompt.context === 'function'
  if (suggest) {
    ctx.systemPrompt.context({
      name: 'lazy-tools:matches', order: GUIDE_ORDER, interpolate: false,
      text: ({ scope }) => {
        const state = sessions.get(scope)
        if (!state?.installed || !state.matches?.length || state.generation !== generation) return ''
        return renderHint(toolName, state.matches.filter(row => state.deferred.get(row.name) === row.definition))
      },
    })
  }
  ctx.on('agent/created', event => installLazyView(event?.agent))
  ctx.on('agent/pre-step', async (event, next) => {
    const agent = event?.agent
    installLazyView(agent)
    const decision = await next()
    if (!suggest || decision?.kind === 'reject') return decision
    const state = currentView(agent)
    if (!state?.installed) return decision
    if (state.turn !== event.turn) {
      state.turn = event.turn
      state.matches = []
    }
    const text = userIntent(decision?.messages ?? event.messages)
    if (text !== undefined) {
      // Rank names and descriptions first. Project only the shortlisted schemas.
      const matches = text ? rankTools(state.deferred.values(), text, true) : []
      state.matches = matches.map(definition => ({
        name: definition.name, signature: signatureOf(definition), definition,
      }))
    }
    return decision
  })

  if (config?.compressOutputs !== false) {
    ctx.on('tools/post-execute', compression.post)
    ctx.on('tools/result', compression.observe)
    ctx.effect?.(() => compression.dispose, 'lazy-tools: output cache')
  }
  registerPanel(ctx, { toolName, toolIndex, currentAllow, protectedToolNames, compression })
}
