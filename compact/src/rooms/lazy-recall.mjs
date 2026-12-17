/**
 * lazy-recall.mjs —— 读取并保留 dsh-lazy-tools 压缩输出的回看引用。
 *
 * 兄弟插件 dsh-lazy-tools 会把冗长的工具结果替换成：
 *   [lazy-tools: <工具> · <类别> · full output: <toolbox>({action:"recall",query:"<24位hex>"})]
 * 这些 footer 是历史里唯一能找到原文的寻址事实。棋谱折叠把旧消息降维成摘要后，
 * 模型输出可能丢掉它们；本房间机械抽取最近可缓存的引用并追加到摘要里，
 * 不调模型、不改工具输出、不越过压缩边界。
 *
 * 上限与 dsh-lazy-tools `MAX_RECALL_REFS` 对齐：对方的缓存每个 agent 只保留最近 8 条。
 */

export const LAZY_RECALL_MAX_REFS = 8;

const OPEN = "[lazy-tools: ";
const MIDDLE = " · full output: ";
const TARGET = /^.+\b\(\{action:"recall",query:"([0-9a-f]{24})"\}\)$/i;

/**
 * 解析单行 footer；不是合法回看引用时返回 null（普通文本原样忽略）。
 * @param {string} line
 */
export function parseLazyRecallFooter(line) {
  const trimmed = String(line ?? "").trim();
  if (!trimmed.startsWith(OPEN) || !trimmed.endsWith("]")) return null;
  const body = trimmed.slice(OPEN.length, -1);
  const middle = body.lastIndexOf(MIDDLE);
  if (middle <= 0) return null;
  const head = body.slice(0, middle);
  const target = body.slice(middle + MIDDLE.length);
  const split = head.indexOf(" · ");
  if (split <= 0) return null;
  const sourceName = head.slice(0, split).trim();
  const kind = head.slice(split + 3).trim();
  if (!sourceName || !kind) return null;
  const match = TARGET.exec(target.trim());
  if (!match) return null;
  return {
    line: trimmed,
    sourceName,
    kind,
    toolCall: target.trim(),
    queryId: match[1],
  };
}

/** 收集消息里所有模型可见文本（字符串或 content 文本块）。 */
function textParts(messages) {
  const out = [];
  for (const message of Array.isArray(messages) ? messages : []) {
    if (typeof message === "string") {
      out.push(message);
      continue;
    }
    if (message === null || typeof message !== "object") continue;
    if (typeof message.content === "string") out.push(message.content);
    else if (Array.isArray(message.content)) {
      for (const block of message.content) {
        if (typeof block === "string") out.push(block);
        else if (block !== null && typeof block === "object" && (block.type === undefined || block.type === "text") && typeof block.text === "string") {
          out.push(block.text);
        }
      }
    }
    if (typeof message.text === "string") out.push(message.text);
  }
  return out;
}

/**
 * 从待折叠消息中抽取去重后的 lazy-tools 回看引用，只保留最近 limit 条。
 * @param {readonly any[]} messages
 * @param {{limit?:number}} [options]
 * @returns {{records:{line:string,sourceName:string,kind:string,toolCall:string,queryId:string}[], omitted:number}}
 */
export function extractLazyRecallRecords(messages, options = {}) {
  const limit = Number.isSafeInteger(options.limit) && options.limit > 0
    ? Math.min(options.limit, LAZY_RECALL_MAX_REFS)
    : LAZY_RECALL_MAX_REFS;
  const byQuery = new Map();
  for (const text of textParts(messages)) {
    for (const line of String(text).split(/\r?\n/)) {
      const record = parseLazyRecallFooter(line);
      if (record === null) continue;
      // 同一 query 再次出现时移到末尾，保留最近一次出现的位置。
      if (byQuery.has(record.queryId)) byQuery.delete(record.queryId);
      byQuery.set(record.queryId, record);
    }
  }
  const all = [...byQuery.values()];
  const records = all.slice(-limit);
  return { records, omitted: Math.max(0, all.length - records.length) };
}

/**
 * 生成机械追加段落；alreadyText 里已有的同一条 footer 不重复添加。
 * @param {{records:any[],omitted:number}} extracted
 * @param {string} [alreadyText]
 * @returns {string} 空串表示无内容可追加
 */
export function renderLazyRecallBlock(extracted, alreadyText = "") {
  const existing = String(alreadyText ?? "");
  const records = Array.isArray(extracted?.records)
    ? extracted.records.filter((record) => typeof record?.line === "string" && !existing.includes(record.line))
    : [];
  const omitted = Number.isSafeInteger(extracted?.omitted) && extracted.omitted > 0 ? extracted.omitted : 0;
  if (records.length === 0 && omitted === 0) return "";
  const lines = ["## lazy-tools 压缩输出引用（机械保留，逐字；不由模型改写）"];
  for (const record of records) lines.push(`- ${record.line}`);
  if (omitted > 0) lines.push(`- 另有 ${omitted} 条更早引用超出上限 ${LAZY_RECALL_MAX_REFS}，未列出`);
  return lines.join("\n");
}

/**
 * 把回看引用段追加到摘要正文；无内容时返回原串（保持旧输出逐字不变）。
 * @param {string} baseText
 * @param {{records:any[],omitted:number}} extracted
 */
export function appendLazyRecallBlock(baseText, extracted) {
  const base = String(baseText ?? "");
  const block = renderLazyRecallBlock(extracted, base);
  if (block === "") return base;
  return base === "" ? block : `${base}\n\n${block}`;
}
