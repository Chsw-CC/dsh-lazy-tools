/** Tools whose protocol, prompt or result must survive direct invocation. */
export const DEFAULT_CORE_TOOLS = [
  'read',
  'write',
  'edit',
  'apply_patch',
  'glob',
  'grep',
  'bash',
  'ops_bash',
  'ops_inspect_local_file',
  'todo_write',
  // PTC compositions expose `run_code` instead of a shell. Keeping it eager
  // avoids a toolbox hop before every task there; the registry filter drops it
  // in compositions that do not have it. The name is literal so the plugin does
  // not depend on an export the package may not publish.
  'run_code',
]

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

// These services publish independent instructions referring to exact names.
const SESSION_ENTRIES = new Set([
  'timeline_tree', 'timeline_tasks', 'timeline_read', 'timeline_pull', 'timeline_reply',
  'create_goal', 'get_goal', 'update_goal', 'exit_plan_mode', 'ask_user_question',
  'team_task_create', 'team_task_get', 'team_task_list', 'team_task_update',
  'subagent', 'subagent_fork', 'list_agents', 'wait_agent', 'send_message',
  'ops_load_sdk', 'list_host', 'change_host', 'cua', 'cua_run_code',
])

// The panel still needs the reason when automatic protection is disabled.
function sessionToolRisk(name, description) {
  if (typeof name !== 'string' || !name) return
  const text = typeof description === 'string' ? description : ''
  if (name === 'read_image') return 'image'
  if (SESSION_ENTRIES.has(name)) return 'session'
  if (IMAGE_TOOL_NAME.test(name) || IMAGE_TOOL_DESCRIPTION.test(text)) return 'image'
  if (UI_TOOL_NAME.test(name) || UI_TOOL_DESCRIPTION.test(text)) return 'ui'
  if (COMPRESSION_TOOL_NAME.test(name) || COMPRESSION_TOOL_DESCRIPTION.test(text)) return 'context'
}

// Ordinary core text tools may be locked by default without depending on a
// direct call. Other protected entries rely on host activation, guidance or routing.
export function deferralRisk(name, description, locked) {
  const risk = sessionToolRisk(name, description)
  if (risk) return risk
  if (name === 'run_code' || (locked && !DEFAULT_CORE_TOOLS.includes(name))) return 'host'
}

export function isSessionCriticalTool(name, description) {
  return sessionToolRisk(name, description) !== undefined
}

/** DSH observes skill loads at the root and rejects nested card proposals. */
export function isNativeOnly(name) {
  return name === 'skill' || name === 'propose_action'
}

// A nested dispatch inherits its parent's host and cannot run the root's
// host selector. The original must stay visible too for prefixed aliases.
export function routedTool(definition) {
  return !!definition?.origin || typeof definition?.resolveHost === 'function'
}

/** DSH's own MCP on-demand loader keeps its catalog as guidance. */
export function isNativeOnDemandLoader(name) {
  return typeof name === 'string' && /^mcp__.+__load_tools$/.test(name)
}

/** DSH asks providers to defer this definition instead of sending it directly. */
export function hostDeferred(definition) {
  return definition?.deferLoading === true
}

export function protectedEntries(index, conditional, autoEager) {
  const direct = new Set(conditional)
  for (const [name, tool] of index) {
    if (isNativeOnly(name) || name === 'run_code' || routedTool(tool)) direct.add(name)
    if (tool.origin?.name) direct.add(tool.origin.name)
    const deferred = hostDeferred(tool)
    // A restriction also removes the guidance section. This includes MCP's
    // on-demand loader, even when its public name was hashed by the host.
    // A host-deferred definition must stay out of our direct set even when it
    // carries guidance: keeping it resident cannot publish guidance when the
    // provider withholds the schema. The toolbox provides its call path.
    if (isNativeOnDemandLoader(name) || (!deferred && tool.guidance)) direct.add(name)
    if (autoEager && !deferred && isSessionCriticalTool(name, tool.description)) direct.add(name)
  }
  return [...direct]
}
