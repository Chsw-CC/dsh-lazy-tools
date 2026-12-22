import { modelCatalog } from '../compact/src/ui.mjs'
import { graphRoot } from '../compact/src/rooms/kifu-persist.mjs'
import { kifuDefaults, kifuFields, kifuOptions, kifuRoute } from './kifu-options.js'
import { readKifuLibrary } from './kifu-library.js'
import { dshHome } from './panel.js'

function service(ctx, key) {
  try { return ctx.get(key) } catch { return undefined }
}

const fail = error => ({ ok: false, error })
const conflict = () => fail('棋谱设置已变化，请刷新后重试。Settings changed. Refresh and retry.')

// Import only the pure catalog helper. Never apply the standalone UI, edit its
// preset files, schedule its repair hook or use its process-global engine.
export async function runKifuPanel(ctx, backend, body) {
  const options = backend.options
  if (!options) return fail('请检查插件设置中的棋谱目录和参数。Check the Kifu path and settings.')
  const { config, graphDir, revision } = options
  const owner = ctx.fiber?.entry
  const state = backend.snapshot()
  const engine = backend.panelEngine()
  const subagents = service(ctx, 'subagents')
  const canBackfill = !!engine && typeof subagents?.startActivation === 'function'
  if (body?.action === 'state') {
    const root = graphRoot({ graphDir, dshHome: dshHome() })
    const session = body.sessionId ?? ''
    if (typeof session !== 'string' || session.length > 120) return fail('无效会话。Invalid session.')
    try {
      const [library, models] = await Promise.all([
        readKifuLibrary(root, session), modelCatalog(service(ctx, 'llm')),
      ])
      return { ok: true, ...library, models, config, revision, editable: state.editable, customDir: !!graphDir,
        activePresets: state.presets.filter(row => row.active).map(row => row.id), canBackfill,
        defaults: kifuDefaults, fields: kifuFields }
    } catch {
      return fail('无法读取棋谱，请检查所选会话和棋谱目录。Check the selected session and Kifu directory.')
    }
  }
  if (body?.revision !== revision || !owner || kifuOptions(owner.options.config).revision !== revision) return conflict()
  if (body.action === 'save') {
    const editor = service(ctx, 'configEditor')
    if (!state.editable || !editor?.edit) return fail('当前配置只读。Settings are read-only.')
    const patch = body.patch
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.entries(patch).some(([key, value]) =>
      !Object.hasOwn(kifuDefaults, key) || !['number', 'boolean', 'string'].includes(typeof value) ||
      (typeof kifuDefaults[key] === 'string' && typeof value !== 'string'))) return fail('无效参数。Invalid settings.')
    let next
    try { next = kifuOptions({ kifuConfig: { ...options.patch, ...patch } }).patch }
    catch { return fail('请检查数值范围、保留比例和摘要模型配对。Check ranges, retention ratio and model selection.') }
    try {
      await editor.edit(owner, current => {
        if (kifuOptions(current).revision !== revision) throw new Error('Stale revision')
        return { ...current, kifuConfig: next }
      })
      return { ok: true }
    } catch { return conflict() }
  }
  if (body.action === 'backfill-subagent' && body.confirm === true && canBackfill) {
    let route
    try { route = kifuRoute(body.summarizationProvider, body.summarizationModel) }
    catch { return fail('请同时选择供应商和模型。Select both provider and model.') }
    const result = await engine.runBackfillSubagentOnce({ ...route, subagents, agents: service(ctx, 'agents') })
    // 已确认落到盘上的截断部分折痕：返回白名单业务报告（不含子代理输出/原始错误/路径），
    // 让面板如实展示“已部分写入但仍需重做”；未落盘或普通失败仍走通用失败。
    if (result?.truncated === true && result.persisted === true && Number(result.segments) > 0) {
      return { ok: false, report: { ok: false, subagent: true, dispatched: true, due: result.due, segments: result.segments, persisted: true, truncated: true, redo: result.redo === true } }
    }
    if (!result?.ok && result?.dispatched) return fail('子代理已派发，未确认补折完成，重试可能再次收费。Dispatched but unconfirmed. Retrying may incur charges.')
    if (!result?.ok) return fail(result?.busy ? '补折正在进行。Backfill in progress.' :
      '补折未完成，请检查活动会话、模型和子代理是否可用。Check the active session, model and subagent support.')
    // Never return child output, raw errors, prompts or disk paths.
    const { dispatched, due, segments, persisted } = result
    return { ok: true, report: { ok: true, subagent: true, dispatched, due, segments, persisted } }
  }
  return fail('未确认操作或当前引擎不可用。Action unconfirmed or engine unavailable.')
}
