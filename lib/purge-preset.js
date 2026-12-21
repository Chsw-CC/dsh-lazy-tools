/**
 * Bundled purge ("破甲模式") Agent preset and its layered persona.
 *
 * The persona is assembled from four plain-text layers under `presets/purge/`:
 * `main.md` (delivery contract and scoped rules), `protocol.md` (capability
 * selection), `boost.md` (anti-drift tail) and `post.md` (optional tail).
 * Plugin config can toggle the optional layers, replace the main layer with
 * `purgePrompt`, reuse an operator prompt file (default
 * `$DSH_HOME/prompt-inject.md`, the convention from mmparko/dsh-purge), and
 * append a runtime tail with `purgePostPrompt`.
 *
 * The preset is registered through `agentPresets.register()` while this plugin
 * activates, so it lives and dies with the bundle and never edits another
 * preset or host file. Only `{{cwd}}`, `{{model}}` and `{{provider}}` remain
 * interpolatable; every other `{{` is escaped because the persona section is
 * rendered with strict interpolation.
 *
 * @module dsh-lazy-tools/purge-preset
 */

import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { errorMessage } from './compat.js'
import { serviceOf } from './mode-copy.js'
import { validPreset } from './presets.js'

/** Shipped purge preset defaults. */
export const PURGE_DEFAULTS = {
  id: 'purge',
  name: '破甲模式',
  description: '破甲模式：结果先行、表达密度高、查证纪律硬；system prompt 由 persona 独占。',
  order: 30,
  complete: 'auto',
  includeRuntimeContext: true,
  protocol: true,
  boost: true,
  post: true,
}

/** Host prompt variables a persona section may interpolate. */
const ALLOWED_VARIABLES = new Set(['cwd', 'model', 'provider'])
const PACKAGE_ROOT = fileURLToPath(new URL('../', import.meta.url))
const LAYER_DIR = ['presets', 'purge']
const TIMELINE_TOOLS = ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply']
const requireFromHere = createRequire(import.meta.url)

/**
 * Check whether an optional host tool package can be resolved before enabling
 * its preset row. A missing package row would mark the whole preset broken.
 * `LAZY_PURGE_OPTIONAL=1` / `0` overrides the probe when a deployment keeps
 * host packages somewhere this module cannot see.
 * @param {string} name - npm package name.
 * @param {NodeJS.ProcessEnv} [env] - process environment.
 * @returns {boolean} true when the package appears available.
 */
export function optionalPackageAvailable(name, env = process.env) {
  if (env.LAZY_PURGE_OPTIONAL === '1') return true
  if (env.LAZY_PURGE_OPTIONAL === '0') return false
  const paths = [
    PACKAGE_ROOT,
    env.DSH_INSTALL_DIR,
    env.DSH_PROFILE_DIR,
    process.cwd(),
  ].filter(value => typeof value === 'string' && value.length > 0)
  try {
    requireFromHere.resolve(name + '/package.json', { paths })
    return true
  } catch {
    // Fall through to a plain package resolution attempt.
  }
  try {
    requireFromHere.resolve(name, { paths })
    return true
  } catch {
    return false
  }
}
/** Default operator prompt file, relative to DSH_HOME, matching dsh-purge. */
export const DEFAULT_PROMPT_FILE = 'prompt-inject.md'

const PLAN_MODE_SECTION = [
  'You are in plan mode. Stay in plan mode until the user approves your plan through exit_plan_mode or switches the session mode. Imperative language to implement changes means plan the implementation, not execute it. A user\'s conversational agreement — including an answer confirming something you asked — approves nothing and does not end plan mode; fold the confirmed decision into the plan and submit it through exit_plan_mode.',
  '',
  'Explore first. Use non-mutating reads, searches, static analysis, and checks to ground the plan in the actual repository. Do not edit or write files, change configuration, run formatters or code generation that rewrites tracked files, commit, or otherwise carry out the plan. Prefer existing functions and patterns over new machinery.',
  '',
  'The tool catalog stays the same across modes for request-cache stability. These plan-mode rules override any later tool description or guidance that suggests using mutation tools; those tools remain listed to keep the tool catalog unchanged. Do not use todo_write to track this planning phase: it tracks implementation after an approved plan, while the plan itself belongs in exit_plan_mode.',
  '',
  'Resolve discoverable facts by inspection. Use ask_user_question only for user-owned choices or material ambiguity that inspection cannot answer. Do not ask the user where code lives or how current behavior works when you can find out.',
  '',
  'Make the plan decision-complete: state the goal and success criteria; group implementation changes by subsystem; identify public API, schema, and data-flow changes; cover edge cases, failure modes, tests, acceptance criteria, and explicit assumptions. Keep it concise enough to review but detailed enough that another engineer can implement it without making design decisions.',
  '',
  'When ready, call exit_plan_mode with the complete plan markdown, starting with a # title. Make exit_plan_mode the only and final tool call in that assistant response: it presents the plan for approval, and implementation begins only in a later step after approval. Do not paste the final plan as a plain reply or ask "should I proceed?" through prose or ask_user_question. If review rejects it, incorporate the feedback and present again. If the review channel is unavailable or aborted, stay in plan mode and ask the user to switch modes manually; do not proceed with implementation.',
].join('\n')

function nonEmptyString(value, fallback) {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback
}

function normalizeBody(body) {
  return body.replace(/\r\n/g, '\n').trim().split('\n')
    .map(line => (line.trim() === '' ? '' : line))
    .join('\n')
}

/**
 * Remove ChatML envelope fragments and project tags pasted into a layer.
 * @param {string} text - raw persona text.
 * @returns {string} the cleaned text.
 */
export function peelChatml(text) {
  return String(text ?? '')
    .replace(/<\|im_start\|>\s*system\s*:\s*/gi, '')
    .replace(/<\/?project_instructions>/gi, '')
    .replace(/<\|im_end\|>/g, '')
    .trim()
}

/**
 * Escape prompt-variable syntax the host would otherwise interpolate or reject.
 *
 * Only `cwd`, `model` and `provider` are registered prompt variables in the
 * persona section. Any other `{{...}}` group becomes literal prose by splitting
 * the opening braces, matching dsh-purge's escapeDshInterpolation rule.
 * @param {string} text - persona text.
 * @returns {string} the escaped text.
 */
export function escapeInterpolation(text) {
  const source = String(text ?? '')
  if (!source.includes('{{')) return source
  return source.replace(/\{\{([^{}]*)\}\}|(\{\{)/g, (all, name, open) => {
    if (name !== undefined && ALLOWED_VARIABLES.has(name)) return all
    if (open) return '{ {'
    return `{ {${name}}}`
  })
}

/**
 * Read one persona layer. A leading `#` header block ends at the first `---`
 * line; body whitespace is normalised so composition is byte-deterministic.
 * @param {string} file - absolute layer path.
 * @param {{ optional?: boolean }} [options] - whether a missing or empty layer is allowed.
 * @returns {string} the layer body, or '' for an absent optional layer.
 */
export function readPurgeLayer(file, options = {}) {
  if (!existsSync(file)) {
    if (options.optional === true) return ''
    throw new Error('缺少破甲模式提示词层：' + file)
  }
  const raw = readFileSync(file, 'utf8')
  const text = raw.replace(/\r\n/g, '\n')
  let body = text
  if (text.trimStart().startsWith('#')) {
    const separator = text.indexOf('\n---\n')
    if (separator < 0) {
      if (options.optional === true) return ''
      throw new Error('破甲模式提示词层缺少 --- 分隔线：' + file)
    }
    body = text.slice(separator + 5)
  }
  const normalized = normalizeBody(body)
  if (normalized.length === 0) {
    if (options.optional === true) return ''
    throw new Error('破甲模式提示词层正文为空：' + file)
  }
  return normalized
}

function dshHomeOf(options) {
  if (typeof options.dshHome === 'string' && options.dshHome.trim().length > 0) {
    return resolve(options.dshHome.trim())
  }
  const fromEnv = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
  return fromEnv.length > 0 ? resolve(fromEnv) : join(homedir(), '.dsh')
}

/**
 * Read the operator prompt file when configured and non-empty.
 *
 * The file is plain prose, so a leading `#` is kept as content rather than
 * treated as one of this package's layer headers. A relative path resolves
 * against DSH_HOME. Missing, blank, or unreadable files fall back cleanly.
 * @param {Record<string, any>} options - composition options.
 * @returns {string} normalised prompt text, or '' when no file applies.
 */
function readOperatorPrompt(options) {
  const requested = options.promptFile === undefined ? DEFAULT_PROMPT_FILE : options.promptFile
  if (requested === false || requested === null) return ''
  if (typeof requested !== 'string') return ''
  const trimmed = requested.trim()
  if (trimmed.length === 0) return ''
  const file = isAbsolute(trimmed) ? trimmed : resolve(dshHomeOf(options), trimmed)
  if (!existsSync(file)) return ''
  try {
    const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim()
    return text.length > 0 ? normalizeBody(text) : ''
  } catch {
    // Fall back to the shipped main layer when the operator file is unreadable.
    return ''
  }
}

/**
 * Compose the complete purge persona injected into the preset's persona row.
 *
 * Order follows dsh-purge: main, protocol, optional compat, optional timeline,
 * boost, post, then the configured `postPrompt`. The main layer resolves in this
 * precedence: `prompt` config, operator prompt file (default
 * `$DSH_HOME/prompt-inject.md`), bundled `main.md`. Disabling a layer omits it
 * without touching the files.
 * @param {Record<string, any>} [options] - layer options.
 * @returns {string} escaped persona text.
 */
export function composePurgePersona(options = {}) {
  const root = nonEmptyString(options.root, PACKAGE_ROOT)
  const layers = []
  const customMain = typeof options.prompt === 'string' ? options.prompt.trim() : ''
  const fileMain = customMain.length > 0 ? '' : readOperatorPrompt(options)
  layers.push(customMain.length > 0
    ? normalizeBody(customMain)
    : (fileMain.length > 0 ? fileMain : readPurgeLayer(join(root, ...LAYER_DIR, 'main.md'))))
  if (options.protocol !== false) {
    layers.push(readPurgeLayer(join(root, ...LAYER_DIR, 'protocol.md'), { optional: true }))
  }
  if (options.compat === true) {
    layers.push(readPurgeLayer(join(root, ...LAYER_DIR, 'compat.md'), { optional: true }))
  }
  if (options.timeline === true) {
    layers.push(readPurgeLayer(join(root, ...LAYER_DIR, 'timeline.md'), { optional: true }))
  }
  if (options.boost !== false) {
    layers.push(readPurgeLayer(join(root, ...LAYER_DIR, 'boost.md'), { optional: true }))
  }
  if (options.post !== false) {
    layers.push(readPurgeLayer(join(root, ...LAYER_DIR, 'post.md'), { optional: true }))
  }
  const customPost = typeof options.postPrompt === 'string' ? options.postPrompt.trim() : ''
  if (customPost.length > 0) layers.push(normalizeBody(customPost))
  const merged = layers
    .map(part => peelChatml(part))
    .filter(part => part.length > 0)
    .join('\n\n')
  return escapeInterpolation(merged)
}

/**
 * Build the Agent preset declaration registered with `agentPresets`.
 *
 * The plugin rows follow the standard preset shared by DSH 0.2.2 and 0.3.0
 * (including the planning group and delegation controls). With
 * `complete: 'auto'`, a PTC root keeps the host prompt sections (`tools:sdk`,
 * `tools:ptc-only`, guidance and plan policy) by disabling complete isolation;
 * native compositions keep `complete: true` so the persona is the sole prompt
 * section. Explicit `complete: true` / `false` overrides that choice.
 *
 * `ptc: true` mounts the DSH 0.3 PTC root inside this preset, so the mode
 * exposes `run_code` plus the generated TypeScript SDK instead of direct tool
 * entries; the persona then always joins the host sections.
 * @param {Record<string, any>} [options] - preset options.
 * @param {{ platform?: string, hasProfileContext?: boolean, ptcActive?: boolean, hasCordis?: boolean, hasDocument?: boolean, hasTimeline?: boolean }} [env] - host facts for row predicates.
 * @returns {Record<string, any>} preset definition.
 */
export function buildPurgePreset(options = {}, env = {}) {
  const platform = typeof env.platform === 'string' ? env.platform : process.platform
  const windows = platform === 'win32'
  const hasProfileContext = env.hasProfileContext === true
  const hasCordis = env.hasCordis === true
  const hasDocument = env.hasDocument === true
  const ptcPreset = options.ptc === true
  const ptcActive = ptcPreset || env.ptcActive === true
  const requestedComplete = options.complete === true || options.complete === false
    ? options.complete
    : PURGE_DEFAULTS.complete
  const complete = requestedComplete === 'auto' ? !ptcActive : requestedComplete
  // When complete isolation hides DSH's own timeline:planning section, reproduce
  // its task-tree and worker conventions in the sole persona. Joined host
  // prompts (complete: false / PTC) already render that section, so skip the
  // compensation layer there to avoid duplicate guidance.
  const timelineOption = options.timeline === true || options.timeline === false ? options.timeline : 'auto'
  const includeTimeline = complete && (timelineOption === true || (timelineOption === 'auto' && env.hasTimeline === true))
  // Complete isolation also hides official tool/plugin guidance sections and
  // this plugin's own toolbox guide. In joined prompts those sections are
  // already rendered by the host, so the compatibility layer is only needed
  // while complete isolation is active.
  const includeCompat = complete && options.compat !== false
  const prefix = composePurgePersona({ ...options, compat: includeCompat, timeline: includeTimeline })
  const includeRuntimeContext = options.includeRuntimeContext !== false
  return {
    id: nonEmptyString(options.id, PURGE_DEFAULTS.id),
    name: nonEmptyString(options.name, PURGE_DEFAULTS.name),
    description: nonEmptyString(options.description, PURGE_DEFAULTS.description),
    order: Number.isFinite(options.order) ? options.order : PURGE_DEFAULTS.order,
    plugins: [
      {
        id: 'persona',
        name: '@deepseek-ai/dsh-persona',
        config: { prefix, complete, includeRuntimeContext },
      },
      { id: 'agent-instructions', name: '@deepseek-ai/dsh-agent-instructions', config: { maxBytes: 65536 } },
      { id: 'time-context', name: '@deepseek-ai/dsh-time-context' },
      { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash', disabled: windows },
      { id: 'tool-pwsh', name: '@deepseek-ai/dsh-tool-pwsh', disabled: !windows },
      { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs', config: { applyPatch: false } },
      {
        id: 'tool-fs-search',
        name: '@deepseek-ai/dsh-tool-fs-search',
        config: { sampleOverCapGlobResults: false },
      },
      { id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs' },
      { id: 'tool-schedule', name: '@deepseek-ai/dsh-tool-schedule' },
      {
        id: 'skill-filesystem',
        name: '@deepseek-ai/dsh-skill-filesystem',
        config: { includeDefaultRoots: true },
      },
      { id: 'tool-skill', name: '@deepseek-ai/dsh-tool-skill' },
      { id: 'command-goal', name: '@deepseek-ai/dsh-command-goal' },
      { id: 'tool-goal', name: '@deepseek-ai/dsh-tool-goal' },
      {
        id: 'planning',
        name: 'cordis:group',
        group: true,
        isolate: { planMode: true },
        config: [
          {
            id: 'plan-mode',
            name: '@deepseek-ai/dsh-plan-mode',
            config: { section: PLAN_MODE_SECTION },
          },
        ],
      },
      {
        id: 'compaction',
        name: 'cordis:group',
        group: true,
        isolate: { compaction: true, toolResultPruner: true },
        config: [
          { id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' },
          { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
          {
            id: 'tool-result-pruner',
            name: '@deepseek-ai/dsh-compaction-tool-result-pruner',
            config: { thresholdChars: 8192, headChars: 4096, tailChars: 1024 },
          },
        ],
      },
      {
        id: 'delegation',
        name: 'cordis:group',
        group: true,
        isolate: { workflowEngine: true },
        config: [
          {
            id: 'tool-subagent-control',
            name: '@deepseek-ai/dsh-tool-subagent-control',
            config: { interrupt: false },
          },
          {
            id: 'tool-subagent',
            name: '@deepseek-ai/dsh-tool-subagent',
            config: {
              provider: 'spawn',
              toolName: 'subagent',
              modelSelection: true,
              modelDiscovery: true,
            },
          },
          {
            id: 'tool-subagent-fork',
            name: '@deepseek-ai/dsh-tool-subagent',
            config: { provider: 'fork', toolName: 'subagent_fork' },
          },
          { id: 'workflow-ptc', name: '@deepseek-ai/dsh-workflow-ptc', config: { provider: 'spawn' } },
          { id: 'tool-workflow', name: '@deepseek-ai/dsh-tool-workflow' },
        ],
      },
      { id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' },
      {
        id: 'tool-todo',
        name: '@deepseek-ai/dsh-tool-todo',
        config: { allowParallelInProgress: true },
      },
      {
        id: 'tool-web',
        name: '@deepseek-ai/dsh-tool-web',
        config: { fetch: true, searchTimeoutMs: 60000 },
      },
      { id: 'tool-cordis', name: '@deepseek-ai/dsh-tool-cordis', disabled: !hasCordis },
      { id: 'present', name: '@deepseek-ai/dsh-tool-present' },
      { id: 'tool-document', name: '@deepseek-ai/dsh-tool-document', disabled: !hasDocument },
      ...ptcPreset
        ? [{ id: 'tool-registry-ptc', name: '@deepseek-ai/dsh-tool-registry-ptc' }]
        : [],
      {
        id: 'tool-plugin-manager',
        name: '@deepseek-ai/dsh-plugin-manager/tools',
        disabled: !hasProfileContext,
      },
      { id: 'tool-plugin-market', name: '@deepseek-ai/dsh-plugin-market/tools', disabled: true },
    ],
  }
}

/**
 * Declare the purge preset when the optional `agentPresets` service exists.
 *
 * Registration is queued and disposed with the plugin scope. A duplicate id
 * (for example when dsh-purge-changer is also installed) is reported as a
 * warning and never disables the toolbox, compression or mode-copy features.
 * @param {any} ctx - plugin context.
 * @param {Record<string, any>} [options] - normalized purge preset options.
 * @param {{ warn?: (message: string) => void }} [env] - diagnostic hook.
 */
export function registerPurgePreset(ctx, options = {}, env = {}) {
  const warn = typeof env.warn === 'function' ? env.warn : () => {}
  if (options.enabled === false) return
  if (typeof ctx?.inject !== 'function') return
  const id = nonEmptyString(options.id, PURGE_DEFAULTS.id)
  if (!validPreset(id)) {
    warn('破甲模式预设 id 无效：' + String(options.id))
    return
  }
  try {
    ctx.inject(['agentPresets'], scope => {
      const registry = serviceOf(scope, 'agentPresets')
      if (registry === undefined || typeof registry.register !== 'function') {
        warn('agentPresets.register 不可用，破甲模式预设未注册。')
        return
      }
      let stopped = false
      let release
      let queue = Promise.resolve()
      const declare = async () => {
        if (stopped || typeof release === 'function') return
        try {
          const rows = typeof registry.list === 'function' ? await registry.list() : []
          if (Array.isArray(rows) && rows.some(row => row?.id === id)) {
            warn('破甲模式预设未注册：id "' + id
              + '" 已被占用（可能是 dsh-purge-changer）；停用重复插件或修改 purgePresetId。')
            return
          }
        } catch {
          // register() still reports a duplicate or unavailable registry below.
        }
        if (stopped) return
        let ptcActive = false
        let hasTimeline = false
        try {
          const tools = serviceOf(scope, 'tools')
          const entries = typeof tools?.getAll === 'function' ? tools.getAll(undefined) : []
          if (Array.isArray(entries)) {
            const names = new Set(entries.map(entry => entry?.name))
            ptcActive = names.has('run_code')
            // Auto mode only enables the compensation layer when the official
            // Timeline tool group is complete; otherwise its final-answer
            // verification promises (timeline_pull/read/reply) cannot be kept.
            hasTimeline = TIMELINE_TOOLS.every(name => names.has(name))
          }
        } catch {
          // A missing or restarting root registry keeps the native default.
        }
        try {
          const definition = buildPurgePreset({ ...options, id }, {
            hasProfileContext: serviceOf(scope, 'profileContext') !== undefined,
            ptcActive,
            hasTimeline,
            hasCordis: optionalPackageAvailable('@deepseek-ai/dsh-tool-cordis'),
            hasDocument: optionalPackageAvailable('@deepseek-ai/dsh-tool-document'),
          })
          const disposer = await registry.register(definition)
          if (stopped) {
            try { await disposer() } catch { /* The scope is already torn down. */ }
            return
          }
          release = disposer
        } catch (error) {
          warn('破甲模式预设未注册：' + errorMessage(error))
        }
      }
      const schedule = () => {
        queue = queue.then(declare).catch(error => {
          warn('破甲模式预设注册失败：' + errorMessage(error))
        })
      }
      if (typeof scope.effect === 'function') {
        scope.effect(() => {
          schedule()
          return async () => {
            stopped = true
            await queue
            const disposer = release
            release = undefined
            if (typeof disposer === 'function') {
              try { await disposer() } catch { /* The registry may already be gone. */ }
            }
          }
        }, 'lazy-tools: purge preset')
      } else {
        schedule()
      }
    })
  } catch (error) {
    warn('等待 agentPresets 服务失败：' + errorMessage(error))
  }
}
