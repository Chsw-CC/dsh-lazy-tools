/**
 * audit-lead.test.mjs —— 整体审查收尾补齐的联动/回归用例：
 * finding 14 的 query-recall 调用方同步、finding 31/34 的纯函数行为。
 */
import { collectQueryRecall } from "../src/rooms/query-recall.mjs";
import { extractTouchedFiles } from "../src/rooms/touched-files.mjs";
import { applyCloseoutOutcome } from "../src/rooms/closeout-plan.mjs";
import { countAfterSeq } from "../src/rooms/hot-inject.mjs";

export const tests = {};

const LONG_PATH = "/tmp/" + "a".repeat(205) + ".mjs";

function edgeOf(action, extra = {}) {
  return { id: "e1", from: "n0", to: "n1", intent: "", action, result: "success",
    verify: { kind: "none", summary: "" }, errorSnippet: "", evidence: { start: 10, end: 11 }, ...extra };
}

tests["audit-lead-14 query-recall 与 touched-files 优先用结构化 touchedPaths，不被截断 action 误导"] = (t) => {
  // 展示摘要里的 action 在 200 字符处截断，完整路径只存在于 touchedPaths。
  const truncated = `write(file_path=${LONG_PATH})`.slice(0, 200);
  const graph = { nodes: {}, edges: { e1: edgeOf(truncated, { touchedPaths: [LONG_PATH] }) } };
  const query = `解释一下 ${LONG_PATH} 的改动`;
  const recall = collectQueryRecall(graph, query);
  t.eq(recall.items.length, 1, "完整路径锚点应命中带 touchedPaths 的边");
  t.eq(recall.items[0].kind, "path", "命中来源于路径锚点");
  t.eq(recall.items[0].score, 100, "完整路径 = 最高档");
  t.eq(recall.items[0].path, LONG_PATH, "item.path 保留锚点原文");
  const touched = extractTouchedFiles(graph);
  t.eq(touched.length, 1, "摘要机械段应列出该路径");
  t.eq(touched[0].path, LONG_PATH, "写出完整路径而不是被截断的展示前缀");

  // 旧图没有 touchedPaths：被截断的 action 无法证明完整性，不得把前缀当文件名。
  const legacy = { nodes: {}, edges: { e1: edgeOf(truncated) } };
  t.eq(collectQueryRecall(legacy, query).items.length, 0, "旧图截断前缀不得命中完整路径查询");
  t.eq(extractTouchedFiles(legacy).length, 0, "旧图截断前缀不得写入机械保留摘要");
};

tests["audit-lead-31 普通折叠成功清除旧的失败状态"] = (t) => {
  const next = applyCloseoutOutcome({ folded: 0, foldError: "超时", foldNote: "旧原因", source: "archive" }, { folded: 1 });
  t.eq(next.folded, 1, "成功折叠记 1");
  t.eq(Object.hasOwn(next, "foldError"), false, "旧 foldError 不得继续随成功结果落盘");
  t.eq(Object.hasOwn(next, "foldNote"), false, "旧 foldNote 不得继续随成功结果落盘");
  t.eq(next.source, "archive", "既有归因字段保留");
};

tests["audit-lead-34 countAfterSeq 按 surface 位置计算，而非事件 seq 大小"] = (t) => {
  const session = { surface: { nodes: [10, 2, 3, 4] } };
  t.eq(countAfterSeq(session, 2), 2, "seq=2 在第二位，后面还有两条消息（3、4），不是按 >2 数出的 3 条");
  t.eq(countAfterSeq(session, 10), 3, "原位替换到首位的新消息后面有三条");
  t.eq(countAfterSeq(session, 4), 0, "末位消息后面没有消息");
};
