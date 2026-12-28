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
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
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

function toRequireBase(value) {
  if (typeof value !== 'string') return undefined
  const raw = value.trim()
  if (raw.length === 0) return undefined
  if (raw.startsWith('file:')) return raw
  try { return pathToFileURL(join(resolve(raw), 'package.json')).href } catch { return undefined }
}

function probeBases(baseUrl, env) {
  const bases = []
  const push = (value) => {
    const base = toRequireBase(value)
    if (base !== undefined && !bases.includes(base)) bases.push(base)
  }
  const hadBase = toRequireBase(baseUrl) !== undefined
  push(baseUrl)
  push(env.DSH_INSTALL_DIR)
  push(env.DSH_PROFILE_DIR)
  if (!hadBase) {
    // Legacy callers without a host resolution base keep the old local guesses.
    push(PACKAGE_ROOT)
    push(process.cwd())
  }
  return bases
}

/**
 * Resolve one host package directory (`package.json` parent) through Node
 * resolution from the host's own base URL first. DSH profile launchers hook
 * module resolution so `@deepseek-ai/*` specifiers resolve from the profile
 * base to the running installation — the same packages the preset loader
 * imports. Deployment hints (`DSH_INSTALL_DIR`, `DSH_PROFILE_DIR`) and, when no
 * base URL is given, this package and cwd remain as fallbacks.
 * @param {string} name - npm package name.
 * @param {{ baseUrl?: string, env?: NodeJS.ProcessEnv }} [options] - resolution facts.
 * @returns {string|undefined} absolute package directory, when found.
 */
export function resolveHostPackage(name, options = {}) {
  const env = options.env ?? process.env
  for (const base of probeBases(options.baseUrl, env)) {
    let req
    try { req = createRequire(base) } catch { continue }
    try {
      const manifest = req.resolve(name + '/package.json')
      return dirname(manifest)
    } catch {
      // Some packages do not export package.json; walk up from the entry point.
    }
    try {
      let dir = dirname(req.resolve(name))
      while (true) {
        if (existsSync(join(dir, 'package.json'))) return dir
        const parent = dirname(dir)
        if (parent === dir) break
        dir = parent
      }
    } catch {
      // Try the next resolution base.
    }
  }
  return undefined
}

/**
 * Check whether an optional host package can be resolved before enabling its
 * preset row. A missing package row would mark the whole preset broken.
 * `LAZY_PURGE_OPTIONAL=1` / `0` overrides the probe when a deployment keeps
 * host packages somewhere this module cannot see.
 * @param {string} name - npm package name.
 * @param {NodeJS.ProcessEnv} [env] - process environment.
 * @param {string} [baseUrl] - host resolution base (`scope.baseUrl`).
 * @returns {boolean} true when the package appears available.
 */
export function optionalPackageAvailable(name, env = process.env, baseUrl) {
  if (env.LAZY_PURGE_OPTIONAL === '1') return true
  if (env.LAZY_PURGE_OPTIONAL === '0') return false
  return resolveHostPackage(name, { baseUrl, env }) !== undefined
}

/**
 * Host capabilities that decide which purge preset rows are safe to declare.
 *
 * DSH 0.4 removed `@deepseek-ai/dsh-workflow-ptc` and `@deepseek-ai/dsh-tool-workflow`,
 * so the 0.3 `delegation` group with workflow rows is only emitted when both are
 * resolvable; otherwise the subagent rows sit at top level like the 0.4 official
 * presets. `progress-updates` is a 0.4-only row and `@deepseek-ai/dsh-agent-preset`
 * ships the preset skills (`dsh-doc`) mounted through `customSkillDirs`.
 *
 * `LAZY_PURGE_OPTIONAL=0/1` only overrides the two legacy optional rows it always
 * governed (`tool-cordis`, `tool-document`). Layout and newer rows (`progress-updates`,
 * workflow, preset skills) always follow real resolution: forcing the legacy probe
 * can neither drop a 0.3 host's workflow group nor inject a row the host lacks.
 * @param {string} [baseUrl] - the registering scope's resolution base (`scope.baseUrl`).
 * @param {NodeJS.ProcessEnv} [env] - process environment for overrides and hints.
 * @returns {{ hasCordis: boolean, hasDocument: boolean, hasProgressUpdates: boolean, hasWorkflow: boolean, presetSkillDirs: string[] }} host facts for `buildPurgePreset`.
 */
export function purgeHostCapabilities(baseUrl, env = process.env) {
  const forced = env.LAZY_PURGE_OPTIONAL === '1'
    ? true
    : env.LAZY_PURGE_OPTIONAL === '0' ? false : undefined
  const legacyAvailable = name => forced ?? (resolveHostPackage(name, { baseUrl, env }) !== undefined)
  const actual = name => resolveHostPackage(name, { baseUrl, env }) !== undefined
  const presetDir = resolveHostPackage('@deepseek-ai/dsh-agent-preset', { baseUrl, env })
  const skillsDir = presetDir === undefined ? undefined : join(presetDir, 'skills')
  return {
    hasCordis: legacyAvailable('@deepseek-ai/dsh-tool-cordis'),
    hasDocument: legacyAvailable('@deepseek-ai/dsh-tool-document'),
    hasProgressUpdates: actual('@deepseek-ai/dsh-progress-updates'),
    hasWorkflow: actual('@deepseek-ai/dsh-workflow-ptc') && actual('@deepseek-ai/dsh-tool-workflow'),
    presetSkillDirs: skillsDir !== undefined && existsSync(skillsDir) ? [skillsDir] : [],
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
 * The plugin rows follow the host's official standard preset across DSH lines:
 * DSH 0.2 / 0.3 wrap the subagent controls and the workflow rows in an isolated
 * `delegation` group; DSH 0.4 removed `@deepseek-ai/dsh-workflow-ptc` and
 * `@deepseek-ai/dsh-tool-workflow` and moved the subagent rows to top level, so
 * the workflow rows are emitted only when the host can resolve them
 * (`env.hasWorkflow`). The 0.4-only `progress-updates` row (`env.hasProgressUpdates`)
 * and the `dsh-agent-preset` skills directory (`env.presetSkillDirs`) are added
 * only when present on the host. With `complete: 'auto'`, a PTC root keeps the
 * host prompt sections (`tools:sdk`, `tools:ptc-only`, guidance and plan policy)
 * by disabling complete isolation; native compositions keep `complete: true` so
 * the persona is the sole prompt section. Explicit `complete: true` / `false`
 * overrides that choice.
 *
 * `ptc: true` mounts the DSH 0.3+ PTC root inside this preset, so the mode
 * exposes `run_code` plus the generated TypeScript SDK instead of direct tool
 * entries; the persona then always joins the host sections.
 * @param {Record<string, any>} [options] - preset options.
 * @param {{ platform?: string, hasProfileContext?: boolean, ptcActive?: boolean, hasCordis?: boolean, hasDocument?: boolean, hasTimeline?: boolean, hasProgressUpdates?: boolean, hasWorkflow?: boolean, presetSkillDirs?: string[] }} [env] - host facts for row predicates.
 * @returns {Record<string, any>} preset definition.
 */
export function buildPurgePreset(options = {}, env = {}) {
  const platform = typeof env.platform === 'string' ? env.platform : process.platform
  const windows = platform === 'win32'
  const hasProfileContext = env.hasProfileContext === true
  const hasCordis = env.hasCordis === true
  const hasDocument = env.hasDocument === true
  const hasProgressUpdates = env.hasProgressUpdates === true
  const hasWorkflow = env.hasWorkflow === true
  const presetSkillDirs = Array.isArray(env.presetSkillDirs)
    ? env.presetSkillDirs.filter(dir => typeof dir === 'string' && dir.trim().length > 0)
    : []
  const skillConfig = presetSkillDirs.length > 0
    ? { includeDefaultRoots: true, customSkillDirs: presetSkillDirs }
    : { includeDefaultRoots: true }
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
  const subagentRows = [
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
  ]
  // DSH 0.3 hosts keep the isolated delegation group with the workflow rows
  // visible to `workflowEngine`; DSH 0.4 removed both workflow packages and
  // declares the subagent rows at top level like the official 0.4 presets.
  const delegationRows = hasWorkflow
    ? [{
        id: 'delegation',
        name: 'cordis:group',
        group: true,
        isolate: { workflowEngine: true },
        config: [
          ...subagentRows,
          { id: 'workflow-ptc', name: '@deepseek-ai/dsh-workflow-ptc', config: { provider: 'spawn' } },
          { id: 'tool-workflow', name: '@deepseek-ai/dsh-tool-workflow' },
        ],
      }]
    : subagentRows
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
      ...hasProgressUpdates
        ? [{ id: 'progress-updates', name: '@deepseek-ai/dsh-progress-updates' }]
        : [],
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
        config: skillConfig,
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
      ...delegationRows,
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
 * Optional preset rows are gated on what the running host resolves from the
 * `agentPresets` scope's base URL (`scope.baseUrl`, which the DSH profile
 * launcher maps to its own installation), so removed packages never mark the
 * preset broken on a newer host line.
 * @param {any} ctx - plugin context.
 * @param {Record<string, any>} [options] - normalized purge preset options.
 * @param {{ warn?: (message: string) => void, hostFacts?: ReturnType<typeof purgeHostCapabilities> }} [env] - diagnostic hook and optional host-fact override.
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
          const hostFacts = env.hostFacts ?? purgeHostCapabilities(scope?.baseUrl)
          // `tool-cordis` injects `cordisInspect`, which only web/desktop hosts
          // provide (dsh-web-app mounts dsh-cordis-host-runner). A package that
          // resolves without that service would wait forever and mark the
          // preset broken, so the row also requires the live service.
          const hasCordisService = serviceOf(scope, 'cordisInspect') !== undefined
          const definition = buildPurgePreset({ ...options, id }, {
            hasProfileContext: serviceOf(scope, 'profileContext') !== undefined,
            ptcActive,
            hasTimeline,
            hasCordis: hostFacts.hasCordis === true && hasCordisService,
            hasDocument: hostFacts.hasDocument === true,
            hasProgressUpdates: hostFacts.hasProgressUpdates === true,
            hasWorkflow: hostFacts.hasWorkflow === true,
            presetSkillDirs: hostFacts.presetSkillDirs,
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
