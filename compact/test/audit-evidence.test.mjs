/**
 * audit-evidence.test.mjs —— 2026-12-21 CodeRabbit 整体审查（证据/棋谱房间）回归。
 *
 * 每条用例对应一条已核实的缺陷：在修复前的代码上应当失败，修复后通过。
 * 只测纯函数与临时目录夹具，不启动 DSH、不访问网络。
 */

import nodeFs from "node:fs";
import nodeOs from "node:os";
import nodePath from "node:path";

import { resolveConfig, describeConfig } from "../src/rooms/config-schema.mjs";
import { guardModelOutput, verifiedQuoteFragment, REASONS, VERDICT } from "../src/rooms/fact-guard.mjs";
import { selectIncrementalRange, planFold } from "../src/rooms/fold-planner.mjs";
import { extractValueFacts, resultKindForValueFacts } from "../src/rooms/tool-value-facts.mjs";
import { collectValueFacts, renderLedger, renderMinimalLedger, currentGoalOf, laterSuccessOf } from "../src/rooms/ledger.mjs";
import { extractTouchedFiles } from "../src/rooms/touched-files.mjs";
import { actionSummary } from "../src/rooms/keeper.mjs";
import { buildChessInstruction } from "../src/rooms/facts-prompt.mjs";
import { sanitizeSummaryIds } from "../src/rooms/fold-quality.mjs";
import { extractLazyRecallRecords, appendLazyRecallBlock, parseLazyRecallFooter } from "../src/rooms/lazy-recall.mjs";
import { describeManualCompactError } from "../src/rooms/manual-compact.mjs";
import { summaryTextField } from "../src/rooms/summary-text.mjs";
import { applyOfflineFoldToGraph, foldMarkSummaryText } from "../src/rooms/offline-fold.mjs";
import { createWorldTracker } from "../src/rooms/world.mjs";
import { rewriteEngineNamesDetailed } from "../src/rooms/preset-format.mjs";
import { createGraph, addUserNodeId, addAgentNode, addEdge, settleEdge } from "./graph-fixtures.mjs";

export const tests = {};

const guardSession = (events) => ({ sessionId: "audit-session", events });
const fact = (over = {}) => ({
  id: "f1",
  kind: "state",
  subject: "user",
  claim: "登录成功",
  quote: "登录成功",
  evidenceSeq: 1,
  ...over,
});

/* ───────────────────────────── 00 config-schema ───────────────────────────── */

tests["audit-00 保留比例修正在最低阈值 0.05 时仍严格小于阈值（允许降到 0）"] = (t) => {
  const resolved = resolveConfig({ thresholdRatio: 0.05, retainRatio: 0.16 });
  t.ok(resolved.retainRatio < resolved.thresholdRatio, `resolveConfig 应严格小于阈值：${resolved.retainRatio}/${resolved.thresholdRatio}`);
  t.eq(resolved.retainRatio, 0, "0.05 − 0.05 = 0，下限不得把它抬回 0.05");
  const described = describeConfig({ thresholdRatio: 0.05, retainRatio: 0.16 });
  t.ok(described.effective.retainRatio < described.effective.thresholdRatio, "describeConfig 同步修正且严格小于阈值");
  t.eq(described.effective.retainRatio, 0, "describeConfig 允许降到 0");
  t.eq(described.origins.retainRatio, "adjusted", "来源仍标 adjusted");
  const defaults = resolveConfig({});
  t.eq(defaults.retainRatio, 0.16, "默认 0.16 不变");
  t.eq(defaults.thresholdRatio, 0.45, "默认 0.45 不变");
};

/* ───────────────────────────── 01/02 fact-guard ───────────────────────────── */

tests["audit-01 超长引文只按已验证前缀做否定/完成体/返回值检查"] = (t) => {
  const prefix = "甲".repeat(120);
  const envelope = guardModelOutput(
    {
      facts: [fact({ id: "f1", kind: "state", subject: "tool", claim: "没有失败", quote: `${prefix}没有失败`, evidenceSeq: 1 })],
      narratives: [],
    },
    { factGuard: true, session: guardSession([{ seq: 1, role: "tool", text: prefix }]) },
  );
  t.eq(envelope.facts[0].verdict, VERDICT.REJECTED, "证据事件没有否定来源，不得因引文尾部伪造的「没有」而 SUPPORTED");
  t.ok(envelope.facts[0].reasons.some((r) => r.code === REASONS.UNSOURCED_NEGATIVE), "必须命中无源负向断言");
  t.eq(verifiedQuoteFragment(`${prefix}没有失败`, prefix), prefix, "匹配函数返回实际验证过的片段");
  // 完成/意愿判据也只拿已验证前缀：伪造尾部里的「将」不得被当成引文的意愿体。
  // （未修复时用完整候选引文，quoteIntent=true 会误触发 STATUS_OVERCLAIM。）
  const forgedIntent = guardModelOutput(
    {
      facts: [fact({ id: "f2", kind: "state", subject: "tool", claim: "已恢复", quote: `${prefix}将恢复`, evidenceSeq: 1 })],
      narratives: [],
    },
    { factGuard: true, session: guardSession([{ seq: 1, role: "tool", text: prefix }]) },
  );
  t.eq(forgedIntent.facts[0].reasons.some((r) => r.code === REASONS.STATUS_OVERCLAIM), false, "伪造尾部里的意愿体不进入完成体判据");
  t.eq(verifiedQuoteFragment(`${prefix}将恢复`, prefix), prefix, "完成/意愿检查同样只拿到已验证前缀");
};

tests["audit-02 事实 ID 与叙事引用使用同一套去空白归一"] = (t) => {
  const envelope = guardModelOutput(
    {
      facts: [fact({ id: " f1 ", subject: "user", claim: "登录成功", quote: "登录成功", evidenceSeq: 1 })],
      narratives: [{ id: " n1 ", text: "用户登录成功", factRefs: [" f1 "] }],
    },
    { factGuard: true, session: guardSession([{ seq: 1, role: "user", text: "登录成功" }]) },
  );
  t.eq(envelope.facts[0].id, "f1", "事实记录 ID 归一为 trim 后的规范 ID");
  t.eq(envelope.facts[0].verdict, VERDICT.SUPPORTED, "事实本身仍成立");
  t.eq(envelope.narratives[0].verdict, VERDICT.SUPPORTED, "叙事用同一规范 ID 能引用到事实");
  t.eq(envelope.narratives[0].reasons.some((r) => r.code === REASONS.MISSING_FACT_REF), false, "不得误报 MISSING_FACT_REF");
};

/* ───────────────────────────── 03 fold-planner ───────────────────────────── */

tests["audit-03 零保留预算（overflow）不占用尾部节点，单条消息也能折"] = (t) => {
  const surfaceNodes = [1];
  const pricedNodes = [{ seq: 1, tokens: 120, heuristicTokens: 120 }];
  const range = selectIncrementalRange({
    surfaceNodes,
    pricedNodes,
    retainTokens: 0,
    hasSystemHead: false,
    foldStartSeq: null,
    minFoldTokens: 0,
    balancedBefore: () => true,
    balancedAfter: () => true,
  });
  t.ok(range !== null, "retainTokens=0 时保留循环必须跳过，单节点区间可折");
  t.eq(range?.start, 1, "start");
  t.eq(range?.end, 1, "end");
  const planned = planFold({
    surfaceNodes,
    pricedNodes,
    eventAt: () => ({ type: "user/message" }),
    retainTokens: 5000,
    minFoldTokens: 5000,
    overflow: true,
    balancedBefore: () => true,
    balancedAfter: () => true,
  });
  t.eq(planned.range?.start, 1, "overflow 路径（retainTokens=0）必须能折单条普通消息");
  t.eq(planned.range?.end, 1, "overflow 路径终点覆盖到末尾");
};

tests["audit-03b 工具对边界搜索不设 64 次上限：超出后继续找平衡点而不是返回未确认区间"] = (t) => {
  const seqs = Array.from({ length: 70 }, (_, i) => i + 1);
  const priced = seqs.map((seq) => ({ seq, tokens: 1, heuristicTokens: 1 }));
  const before = selectIncrementalRange({
    surfaceNodes: seqs,
    pricedNodes: priced,
    retainTokens: 0,
    hasSystemHead: false,
    foldStartSeq: 1,
    minFoldTokens: 0,
    balancedBefore: (seq) => seq === 70,
    balancedAfter: () => true,
  });
  t.eq(before?.start, 70, "起点必须一直让到真正平衡的 seq 70（旧实现 64 步后停在 65）");
  const after = selectIncrementalRange({
    surfaceNodes: seqs,
    pricedNodes: priced,
    retainTokens: 1,
    hasSystemHead: false,
    foldStartSeq: null,
    minFoldTokens: 0,
    balancedBefore: () => true,
    balancedAfter: (seq) => seq === 1,
  });
  t.eq(after?.end, 1, "终点必须一直收到真正平衡的 seq 1（旧实现 64 步后停在未确认的边界）");
};

/* ───────────────────────────── 08/12 值事实成员身份 ───────────────────────────── */

tests["audit-12 抽取器保留不同 JSON 成员的相同标量值"] = (t) => {
  const facts = extractValueFacts({ tool: "github", result: '{"private":false,"archived":false}', resultKind: "weak", evidenceSeq: 1 });
  t.eq(facts.length, 2, "private=false 与 archived=false 是两条事实");
  t.eq(facts.map((f) => f.quote).sort().join("|"), '"archived":false|"private":false', "各成员保留自己的原文字面");
};

tests["audit-08 ledger 跨边去重保留 JSON 成员身份"] = (t) => {
  const g = createGraph({ sessionId: "audit-08" });
  const u = addUserNodeId(g, { seq: 1, text: "看仓库" });
  const e1 = addEdge(g, { from: u, intent: "读仓库 1", action: "github(path=repos/o/r)", evidence: { start: 2, end: 3 } });
  const n = addAgentNode(g, { seq: 6, goal: "", worldHash: "W1", constraintHash: "C1", via: e1 }).id;
  g.edges[e1].to = n;
  settleEdge(g, e1, { to: n, result: "success", verify: { kind: "exit", summary: "exit 0" } });
  g.edges[e1].valueFacts = [{ kind: "boolean", value: false, quote: '"private": false', evidenceSeq: 2, validAtSeq: 2, source: "tool:github" }];
  const e2 = addEdge(g, { from: u, intent: "读仓库 2", action: "github(path=repos/o/r)", evidence: { start: 7, end: 8 } });
  g.edges[e2].to = n;
  settleEdge(g, e2, { to: n, result: "success", verify: { kind: "exit", summary: "exit 0" } });
  g.edges[e2].valueFacts = [{ kind: "boolean", value: false, quote: '"archived": false', evidenceSeq: 7, validAtSeq: 7, source: "tool:github" }];
  const collected = collectValueFacts(g);
  t.eq(collected.total, 2, "跨边不同成员不得合并");
  const out = renderLedger(g, { factGuard: true, maxTokens: 2000 });
  t.includes(out.text, "private=false", "private 成员可见");
  t.includes(out.text, "archived=false", "archived 成员可见");
};

/* ───────────────────────────── 09 ledger sig / 重试计数 ───────────────────────────── */

function editPairGraph({ successSig }) {
  const g = createGraph({ sessionId: "audit-09" });
  const u = addUserNodeId(g, { seq: 1, text: "改文件" });
  const e1 = addEdge(g, { from: u, intent: "编辑 A", action: "edit(file_path=/tmp/a.mjs)", evidence: { start: 2, end: 3 }, sig: "sig-a" });
  const n = addAgentNode(g, { seq: 4, goal: "", worldHash: "W1", constraintHash: "C1", via: e1 }).id;
  g.edges[e1].to = n;
  settleEdge(g, e1, { to: n, result: "failure", verify: { kind: "exit", summary: "exit 1" }, errorSnippet: "boom A" });
  const e2 = addEdge(g, { from: u, intent: "编辑 B", action: "edit(file_path=/tmp/a.mjs)", evidence: { start: 5, end: 6 }, sig: successSig });
  g.edges[e2].to = n;
  settleEdge(g, e2, { to: n, result: "success", verify: { kind: "exit", summary: "exit 0" } });
  return { g, e1, e2 };
}

tests["audit-09 后续成功按完整调用指纹配对：同文件不同编辑不算 later-ok"] = (t) => {
  const diff = editPairGraph({ successSig: "sig-b" });
  t.eq(laterSuccessOf(diff.g.edges[diff.e1], [diff.g.edges[diff.e2]]), null, "sig 不同不得配对");
  t.notIncludes(renderLedger(diff.g, { maxTokens: 2000 }).text, "later-ok", "不同编辑成功不得把失败标为解决");
  const same = editPairGraph({ successSig: "sig-a" });
  t.eq(laterSuccessOf(same.g.edges[same.e1], [same.g.edges[same.e2]])?.id, same.e2, "sig 相同才配对");
  t.includes(renderLedger(same.g, { maxTokens: 2000 }).text, `later-ok:${same.e2}`, "同一调用成功仍有 later-ok");
  const legacy = editPairGraph({ successSig: "" });
  t.eq(laterSuccessOf(legacy.g.edges[legacy.e1], [legacy.g.edges[legacy.e2]])?.id, legacy.e2, "旧图缺 sig 时回退 action 比较");
};

tests["audit-09b 重试计数按完整调用指纹分组：同文件不同编辑不算重复重试"] = (t) => {
  const build = (secondSig) => {
    const g = createGraph({ sessionId: "audit-09b" });
    const u = addUserNodeId(g, { seq: 1, text: "改文件" });
    const n = addAgentNode(g, { seq: 8, goal: "", worldHash: "W1", constraintHash: "C1" }).id;
    for (const [id, sig, start, end] of [["a", "sig-a", 2, 3], ["b", secondSig, 4, 5]]) {
      const eid = addEdge(g, { from: u, intent: `编辑 ${id}`, action: "edit(file_path=/tmp/a.mjs)", evidence: { start, end }, sig });
      g.edges[eid].to = n;
      settleEdge(g, eid, { to: n, result: "failure", verify: { kind: "exit", summary: "exit 1" }, errorSnippet: `boom ${id}` });
    }
    return g;
  };
  t.notIncludes(renderLedger(build("sig-b"), { maxTokens: 2000 }).text, "↻2", "不同 sig 的编辑不应计成同一次重试");
  t.includes(renderLedger(build("sig-a"), { maxTokens: 2000 }).text, "↻2", "同一 sig 失败两次仍标 ↻2");
};

/* ───────────────────────────── 10 当前目标时序 ───────────────────────────── */

function goalGraph(extraUser) {
  const g = createGraph({ sessionId: "audit-10" });
  const u = addUserNodeId(g, { seq: 1, text: "根任务" });
  const e = addEdge(g, { from: u, intent: "试", action: "read(file_path=/tmp/a.mjs)", evidence: { start: 2, end: 3 } });
  const n = addAgentNode(g, { seq: 5, goal: "修复登录", worldHash: "W1", constraintHash: "C1", via: e }).id;
  g.edges[e].to = n;
  settleEdge(g, e, { to: n, result: "success", verify: { kind: "exit", summary: "exit 0" } });
  if (extraUser !== null) addUserNodeId(g, { seq: 9, text: extraUser });
  return { g, n };
}

tests["audit-10 晚于 agent 的有效用户请求覆盖旧 goal；「继续」沿用旧目标；最小清单共用规则"] = (t) => {
  const changed = goalGraph("改做订单分页");
  t.eq(currentGoalOf(changed.g, changed.g.nodes[changed.n])?.text, "改做订单分页", "新用户请求优先于旧 agent goal");
  t.eq(currentGoalOf(changed.g, changed.g.nodes[changed.n])?.source, "latest-user", "来源是 latest-user");
  const full = renderLedger(changed.g, { maxTokens: 2000, now: 1_760_000_000_000 }).text;
  t.includes(full, "CURRENT GOAL: 改做订单分页", "完整清单显示新目标");
  t.notIncludes(full, "CURRENT GOAL: 修复登录", "完整清单不得显示旧目标");
  const minimal = renderMinimalLedger(changed.g, { maxTokens: 500, now: 1_760_000_000_000 }).text;
  t.includes(minimal, "GOAL: 改做订单分页", "最小清单显示新目标");
  t.notIncludes(minimal, "GOAL: 修复登录", "最小清单不得显示旧目标");
  const cont = goalGraph("继续");
  t.eq(currentGoalOf(cont.g, cont.g.nodes[cont.n]), { text: "修复登录", source: "agent-goal" }, "「继续」保留原 agent 目标");
  t.includes(renderMinimalLedger(cont.g, { maxTokens: 500, now: 1_760_000_000_000 }).text, "GOAL: 修复登录", "最小清单保留原目标");
};

/* ───────────────────────────── 13 弱成功种类适配 ───────────────────────────── */

tests["audit-13 read 弱成功映射为 weak 并进入值事实链；shell 保持原值不放开"] = (t) => {
  const readKind = resultKindForValueFacts({ result: "unverified", weak: "read" }, "read", {});
  const shellKind = resultKindForValueFacts({ result: "unverified", weak: "shell" }, "bash", {});
  t.eq(readKind, "weak", "普通 read 的弱成功映射为抽取器接受的 weak");
  t.eq(shellKind, "shell", "shell 保持原值：AX-22 的 K2-19 反例要求非读形 bash 不进入值事实链");
  const readText = "<path>/tmp/audit-a.mjs</path>\n<type>file</type>\n<content>\n1: const x = 1;\n</content>";
  const readFacts = extractValueFacts({ tool: "read", result: readText, resultKind: readKind, evidenceSeq: 3 });
  t.ok(readFacts.some((f) => f.kind === "file_path" && f.value === "/tmp/audit-a.mjs"), "普通 read 的路径进入值事实（默认选项）");
  const shellFacts = extractValueFacts({ tool: "bash", result: "MINGW64_NT-10.0", resultKind: shellKind, evidenceSeq: 4 });
  t.eq(shellFacts.length, 0, "无退出码 bash（weak:shell）默认不产值事实，避免把命令正文当返回值");
};

/* ───────────────────────────── 14 touched-files ───────────────────────────── */

function touchedGraph(edges) {
  return { nodes: {}, edges: Object.fromEntries(edges.map((edge, i) => [`e${i + 1}`, { id: `e${i + 1}`, from: "n0", to: "n1", result: "success", ...edge }])) };
}

tests["audit-14 优先读取结构化 touchedPaths；截断的展示摘要不得当完整文件名"] = (t) => {
  const full = `/tmp/${"a".repeat(205)}.mjs`;
  const action = actionSummary("edit", { file_path: full });
  t.ok(action.length <= 206 && !action.includes(full), "夹具必须是截断后的 action 展示摘要");
  const structured = extractTouchedFiles(touchedGraph([{ action, touchedPaths: [full], evidence: { start: 1, end: 2 } }]));
  t.eq(structured.length, 1, "结构化路径产出 1 行");
  t.eq(structured[0]?.path, full, "使用未截断的结构化路径，而不是 action 前缀");
  const legacy = extractTouchedFiles(touchedGraph([{ action, evidence: { start: 1, end: 2 } }]));
  t.eq(legacy.length, 0, "旧图只有被截断的 action 时不得把前缀当完整文件名");
  const shortLegacy = extractTouchedFiles(touchedGraph([{ action: "read(file_path=/tmp/ok.md)", evidence: { start: 1, end: 2 } }]));
  t.eq(shortLegacy[0]?.path, "/tmp/ok.md", "旧图完整短 action 仍可解析");
  const malformed = extractTouchedFiles(touchedGraph([{ action: "edit(file_path=fake.md)", touchedPaths: { path: "x" }, evidence: { start: 1, end: 2 } }]));
  t.eq(malformed.length, 0, "损坏的结构化字段不回退展示摘要");
};

/* ───────────────────────────── 32 facts-prompt ───────────────────────────── */

tests["audit-32 章节行数上限不与失败边/逐字约束保留要求冲突（仅 factGuard 开启时改文案）"] = (t) => {
  // AX06-1：guard 关闭时指令必须与旧版逐字节一致（"No section longer than 12 lines" 保留），
  // 所以新文案只在 factGuard 开启的事实守卫路径生效。
  const text = buildChessInstruction({ facts: "FACT", shadowedStart: 1, shadowedEnd: 2, factGuard: true });
  t.includes(text, "dead-end list and verbatim constraints are exempt", "失败边与逐字约束豁免 12 行上限");
  t.includes(text, "Ordinary narrative sections must be ≤12 lines", "普通叙事仍保留 12 行上限");
  t.notIncludes(text, "No section longer than 12 lines", "不得再保留与逐条保留冲突的绝对上限");
};

/* ───────────────────────────── 33 fold-quality ───────────────────────────── */

tests["audit-33 清洗图编号时保留相对路径与文件名技术工件"] = (t) => {
  const graph = { nodes: { n1: { seq: 5 } }, edges: {} };
  const got = sanitizeSummaryIds(
    "改动见 fixtures/n123.json、src/rooms/e45.mjs:12、n456.json，另 n123、e99、n1。",
    graph,
    { start: 1, end: 10 },
  );
  t.includes(got.text, "fixtures/n123.json", "相对路径逐字保留");
  t.includes(got.text, "src/rooms/e45.mjs:12", "带行号的相对路径逐字保留");
  t.includes(got.text, "n456.json", "文件名逐字保留");
  t.includes(got.text, "n?", "独立不存在的 n123 仍被清洗");
  t.includes(got.text, "e?", "独立不存在的 e99 仍被清洗");
  t.includes(got.text, "n1", "独立真实 id 保留");
  t.eq(got.removed.sort().join(","), "e99,n123", "removed 只记录真正被清洗的独立 id");
};

/* ───────────────────────────── 37 lazy-recall ───────────────────────────── */

tests["audit-37 生成的引用段可再次被解析（提取→渲染→再次提取）"] = (t) => {
  const queryId = "0123456789abcdef01234567";
  const line = `[lazy-tools: read · file · full output: tools.recall({action:"recall",query:"${queryId}"})]`;
  const first = extractLazyRecallRecords([line]);
  t.eq(first.records.length, 1, "原始 footer 可提取");
  const block = appendLazyRecallBlock("## 目标\n- 旧摘要", first);
  t.includes(block, `- ${line}`, "渲染为列表项");
  t.eq(parseLazyRecallFooter(`- ${line}`)?.queryId, queryId, "解析器识别带列表前缀的生成格式");
  const again = extractLazyRecallRecords([block]);
  t.eq(again.records.length, 1, "渲染后的引用段必须能再次提取");
  t.eq(again.records[0]?.queryId, queryId, "queryId 往返一致");
  t.eq(parseLazyRecallFooter("- 另有 2 条更早引用超出上限 8，未列出"), null, "省略说明行不被误解析");
};

/* ───────────────────────────── 38 manual-compact ───────────────────────────── */

tests["audit-38 persistence 提示说明压缩已提交且持久化未确认"] = (t) => {
  const err = new Error("manual compaction durability checkpoint failed");
  err.name = "ManualCompactionError";
  err.code = "persistence";
  const d = describeManualCompactError(err);
  t.eq(d.kind, "persistence", "仍分类为 persistence");
  t.includes(d.hint, "压缩已提交", "提示不得再说历史未被缩短");
  t.includes(d.hint, "持久化未确认", "说明落盘持久化未确认");
  t.notIncludes(d.hint, "历史未被缩短", "旧文案与已提交事实矛盾");
};

/* ───────────────────────────── 40 summary-text ───────────────────────────── */

tests["audit-40 engine 折痕不引用可被离线补折覆盖的 lastOfflineSummary 单槽"] = (t) => {
  const OLD = "## 目标\n- 旧摘要";
  const NEW = "## 目标\n- 新摘要";
  const graph = { foldMarks: [], lastOfflineSummary: { at: 1, range: { start: 1, end: 4 }, text: OLD }, closeout: {} };
  const fields = summaryTextField(graph, { start: 1, end: 4 }, OLD);
  t.eq(fields.summaryText, OLD, "同一段同一份正文也自带副本");
  t.eq(Object.hasOwn(fields, "summaryTextRef"), false, "不再生成指向单槽的引用");
  graph.foldMarks.push({ at: 2, seqStart: 1, seqEnd: 4, trigger: "manual", summaryChars: OLD.length, ...fields });
  applyOfflineFoldToGraph(graph, { chunks: [{ start: 5, end: 8, text: NEW }] }, { now: 3 });
  const manual = graph.foldMarks.find((m) => m.trigger === "manual");
  t.eq(foldMarkSummaryText(graph, manual), OLD, "下一次离线补折覆盖槽位后，手动折痕仍读到自己的旧正文");
};

/* ───────────────────────────── 41 world ───────────────────────────── */

tests["audit-41 单字符文件名是合法路径：touch/restore 保留，历史字符污染单独清洗"] = (t) => {
  const dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), "audit-world-"));
  try {
    const file = nodePath.join(dir, "a");
    nodeFs.writeFileSync(file, "one");
    const tracker = createWorldTracker({ cwd: dir });
    tracker.touch("a");
    t.eq(tracker.size, 1, "单字符文件名被记录");
    const before = tracker.hash().hash;
    nodeFs.writeFileSync(file, "two-longer");
    t.ok(tracker.hash().hash !== before, "修改单字符文件后 worldHash 必须变化");
    tracker.touch(["a.md", "b"]);
    t.eq(tracker.size, 3, "数组里的单字符路径也不丢");
    const restored = createWorldTracker({ cwd: dir });
    restored.restore(["a"]);
    t.eq(restored.size, 1, "restore 保留合法单字符路径");
    t.eq(restored.list()[0], file, "restore 归一为绝对路径");
    const polluted = createWorldTracker({ cwd: dir });
    polluted.restore(["D", ":", "/", "p", "r", "o", "j", "/", "a", "."]);
    t.eq(polluted.size, 0, "全为单字符且含路径标点的旧污染集合被忽略");
  } finally {
    nodeFs.rmSync(dir, { recursive: true, force: true });
  }
};

/* ───────────────────────────── UNVERIFIED preset-format ───────────────────────────── */

tests["audit-preset 旧引擎成员 name 在前或短横独占一行时仍迁移到 /engine"] = (t) => {
  const wrap = (memberLines) =>
    [
      "- id: preset-audit",
      "  name: '@deepseek-ai/dsh-agent-preset'",
      "  config:",
      "    plugins:",
      ...memberLines,
      "      - id: other",
      "        name: keep-me",
      "",
    ].join("\n");
  const nameFirst = wrap([
    "      - name: dsh-gokifu-compact",
    "        id: gokifu-compact",
    "        config:",
    "          maxTokens: 1",
  ]);
  const r1 = rewriteEngineNamesDetailed(nameFirst);
  t.eq(r1.ok, true, "name 在前：ok");
  t.eq(r1.changed, true, "name 在前：必须迁移");
  t.includes(r1.text, "      - name: 'dsh-gokifu-compact/engine'", "name 在前：只替换直接 name 值并保留短横前缀");
  t.includes(r1.text, "        id: gokifu-compact", "成员 id 原样保留");
  t.includes(r1.text, "      - id: other\n        name: keep-me", "后续成员不受影响");
  const dashOnly = wrap([
    "      -",
    "        id: gokifu-compact",
    "        name: dsh-gokifu-compact",
    "        config:",
    "          maxTokens: 1",
  ]);
  const r2 = rewriteEngineNamesDetailed(dashOnly);
  t.eq(r2.ok, true, "独占短横：ok");
  t.eq(r2.changed, true, "独占短横：必须迁移");
  t.includes(r2.text, "      -\n        id: gokifu-compact\n        name: 'dsh-gokifu-compact/engine'", "独占短横成员迁移并保留结构");
  const fragment = ["- name: dsh-gokifu-compact", "  id: gokifu-compact", "  config:", "    maxTokens: 1", ""].join("\n");
  const r3 = rewriteEngineNamesDetailed(fragment);
  t.eq(r3.ok, true, "非结构化片段也 ok");
  t.includes(r3.text ?? "", "- name: 'dsh-gokifu-compact/engine'", "片段里 name 在前也能迁移");
};
