/**
 * summary-text.mjs —— 离线摘要文本的**存储去重**（C684 · P1 归位第六次搬迁）
 *
 * 一个纯函数，原来在 `src/engine.mjs` 的"质量测量"一带。
 * ★ 2026-12-21：不再生成指向 `lastOfflineSummary` 单槽的 `summaryTextRef` —— 在线/手动折痕
 * 不会被 `applyOfflineFoldToGraph` 的离线迁移搬运，下一次离线补折覆盖槽位后引用就会读到
 * 另一段摘要。引擎侧的折痕一律自带正文（`summaryText`），引用只留给离线写回点自己管理。
 *
 * 不 import 任何宿主包、不读盘、不发网络。**搬迁纪律**：逐字复制，逻辑零改动。
 */

/**
 * ★ T29：foldMark 的**正文落盘**字段。空正文 ⇒ 不写；有正文 ⇒ 存这一份（稳定、自足）。
 * 以前在「同一段同一份已在 `lastOfflineSummary`」时改用引用去重，但该槽位是单槽、
 * 且离线迁移只搬运 `archive-offline` 折痕；在线/手动折痕引用它会在下一次离线补折后读错正文，
 * 所以这里始终返回正文副本。
 *
 * @param {{lastOfflineSummary?: any}} graph 棋谱
 * @param {{start?:number, end?:number}|null} range 本次折叠区间
 * @param {string} text 摘要正文（`_lastSummaryText` 的快照，不重算）
 * @returns {{summaryText:string}|{}} 要并进 foldMark 的字段
 */
export function summaryTextField(graph, range, text) {
  if (typeof text !== "string" || text === "") return {};
  return { summaryText: text };
}
