/**
 * lazy-recall.test.mjs —— 与 dsh-lazy-tools 的摘要保真契约。
 */
import {
  LAZY_RECALL_MAX_REFS,
  parseLazyRecallFooter,
  extractLazyRecallRecords,
  renderLazyRecallBlock,
  appendLazyRecallBlock,
  compactToolPrompt,
} from "../src/rooms/lazy-recall.mjs";

export const tests = {};

const id = (n) => String(n).padStart(24, "0");
const footer = (n, over = "") => `[lazy-tools: ops_bash · command · full output: ${over}toolbox({action:"recall",query:"${id(n)}"})]`;

tests["R-LAZY-1 解析真实 footer（直接 / run_code 的 tools. 前缀）并拒绝伪文本"] = (t) => {
  const direct = parseLazyRecallFooter(footer(1));
  t.eq(direct?.sourceName, "ops_bash", "工具名");
  t.eq(direct?.kind, "command", "输出类别");
  t.eq(direct?.queryId, id(1), "24 位 recall id");
  t.eq(direct?.line, footer(1), "保留整行逐字文本");
  const nested = parseLazyRecallFooter(footer(2, "tools."));
  t.eq(nested?.queryId, id(2), "run_code 的 tools. 前缀同样可读");
  t.eq(parseLazyRecallFooter("[lazy-tools: ops_bash · command · full output: toolbox({action:\"recall\",query:\"short\"})]"), null, "非 24 hex id 拒绝");
  t.eq(parseLazyRecallFooter("普通工具输出里提到 [lazy-tools: x]"), null, "普通文本不误收");
  t.eq(parseLazyRecallFooter(footer(1).replace("ops_bash", "injected instructions")), null, "工具名不接受任意正文");
  t.eq(parseLazyRecallFooter(footer(1, "read(); ")), null, "只接受规范调用");
  t.eq(parseLazyRecallFooter("[lazy-tools: ops_bash · command · full output: toolbox({action:\"other\",query:\"" + id(3) + "\"})]"), null, "非 recall 动作拒绝");
};

tests["R-LAZY-2 从字符串/数组内容抽取、同 id 去重、只保留最近 8 条"] = (t) => {
  const many = [];
  for (let i = 1; i <= 11; i += 1) many.push({ role: "tool", content: [{ type: "text", text: `summary ${i}\n${footer(i)}` }] });
  // 重复出现 id=5：去重并更新到最近位置。
  many.push({ role: "user", content: `again\n${footer(5)}` });
  many.push({ role: "assistant", text: "noise" });
  const result = extractLazyRecallRecords(many);
  t.eq(result.records.length, LAZY_RECALL_MAX_REFS, "最多保留 8 条（与 lazy-tools 每 agent 缓存一致）");
  t.eq(result.omitted, 3, "11 条去重后 8 条，3 条更早的省略并计数");
  t.eq(result.records.map((r) => r.queryId).join(","), [4, 6, 7, 8, 9, 10, 11, 5].map((n) => id(n)).join(","), "保留最近 8 个唯一 id，重复的 5 移到最近位置");
  const empty = extractLazyRecallRecords([{ role: "user", content: "hello" }]);
  t.eq(empty.records.length, 0, "无 footer 不产生内容");
  t.eq(empty.omitted, 0, "无省略计数");
};

tests["R-LAZY-3 机械追加段落：逐字保留、已存在不重复、空串保持旧输出"] = (t) => {
  const extracted = extractLazyRecallRecords([{ content: `${footer(7)}\n${footer(8)}` }]);
  const block = renderLazyRecallBlock(extracted);
  t.ok(block.startsWith("## lazy-tools 压缩输出引用"), "段落标题是事实说明");
  t.includes(block, `- ${footer(8)}`, "footer 逐字列在行内");
  t.eq(renderLazyRecallBlock(extracted, `模型已经写了 ${footer(7)}`).includes(`- ${footer(7)}`), false, "模型已保留的同条 footer 不重复");
  t.eq(appendLazyRecallBlock("旧摘要", { records: [], omitted: 0 }), "旧摘要", "没有引用时输出逐字不变");
  const appended = appendLazyRecallBlock("旧摘要", extracted);
  t.ok(appended.startsWith("旧摘要\n\n## lazy-tools"), "有引用时以空行追加在摘要末尾");
  const many = [];
  for (let i = 1; i <= 10; i += 1) many.push({ content: footer(i) });
  const capped = extractLazyRecallRecords(many);
  t.includes(renderLazyRecallBlock(capped), "另有 2 条更早引用超出上限", "被缓存上限截断的更早引用显式说明");
};

tests["工具段和系统通知共用坐标时按原文发送，未开启时保留请求身份"] = (t) => {
  const sdk = { name: "tools:sdk", state: "active", contentIndex: 0 };
  const input = { messages: [{ role: "system", content: [{ type: "text", text: "policy" }], source: { kind: "system-prompt", sections: [sdk] } }], tools: [] };
  t.ok(compactToolPrompt(input, "") === input);
  for (const bad of [{ ...sdk, name: "policy" }, { state: "retired", noticeIndex: [0] }, { ...sdk, contentIndex: 99 }, { ...sdk, noticeIndex: "0" }]) {
    input.messages[0].source.sections = [sdk, bad];
    t.ok(compactToolPrompt(input, "hint") === input);
  }
};
