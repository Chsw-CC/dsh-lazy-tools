import { mock } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import {
  applyOfflineFoldToGraph, buildGuardSource, guardOfflineFoldOutput,
  offlineFoldOutcome, runOfflineFold, uncoveredFoldable,
} from "../src/rooms/offline-fold.mjs";
import { debtOfGraph } from "../src/rooms/closeout-backfill.mjs";

export const tests = {};

const message = (seq) => ({ seq, type: "user/message", data: { content: "查构建结果" } });
const stepEnd = (seq) => ({ seq, type: "step/end" });
const fixture = () => ({ nodes: {}, edges: {}, foldMarks: [] });

tests["完整日志末尾的 step/end 不产生尾债，折痕仍只覆盖到消息"] = async (t) => {
  const graph = fixture();
  graph.nodes.n1 = { id: "n1", seq: 101 };
  const range = { rangeStart: 100, rangeEnd: 101 };
  const result = await runOfflineFold({
    graph, events: [message(100), stepEnd(101)], ...range,
    callModel: async () => ({ text: "查构建结果", finish: "stop" }),
  });
  t.eq(result.coveredEnd, 100);
  t.eq(result.uncoveredTail, 0);
  t.eq(result.uncoveredTailStart, undefined);
  t.eq(result.uncoveredTailEnd, undefined);
  t.eq(offlineFoldOutcome(result, { ...range, maxSeq: 101 }).partial, false);
  t.eq(offlineFoldOutcome(result, { ...range, maxSeq: 102 }).partial, true, "请求区间外仍有新增事件");
  t.eq(applyOfflineFoldToGraph(graph, result, range).partial, false);
  t.eq(graph.foldMarks[0].seqEnd, 100);
  t.eq(graph.closeout.offlineUncoveredTail, undefined);
  t.eq(debtOfGraph(graph, { minEvents: 1 }).due, false);
};

tests["日志在非消息事件之后确实缺尾时，只登记未验证的区间"] = async (t) => {
  const range = { rangeStart: 100, rangeEnd: 105 };
  const result = await runOfflineFold({
    graph: fixture(), events: [message(100), stepEnd(101), { type: "session", seq: 105 }], ...range,
    callModel: async () => ({ text: "查构建结果", finish: "stop" }),
  });
  const graph = fixture();
  applyOfflineFoldToGraph(graph, result, range);
  t.eq(graph.closeout.offlineUncoveredTail, { from: 102, end: 105, events: 4 });
  t.eq(offlineFoldOutcome(result, range).uncoveredTail, 4);
  t.eq(debtOfGraph(graph).due, true);
};

tests["日志结束于请求区间之前时，缺失范围不越过请求起点"] = (t) => {
  const result = uncoveredFoldable([message(90)], {
    rangeStart: 100, rangeEnd: 105, coveredStart: null, coveredEnd: null,
  });
  t.eq(result.uncoveredTailStart, 100);
  t.eq(result.uncoveredTailEnd, 105);
  t.eq(result.uncoveredTail, 6);
};

tests["已知未折消息与日志缺尾累加，不把日志内的非消息算入缺口"] = (t) => {
  const events = [message(90), stepEnd(91), message(95), stepEnd(100)];
  const range = { rangeStart: 90, rangeEnd: 120 };
  const result = uncoveredFoldable(events, { ...range, coveredStart: 90, coveredEnd: 90 });
  t.eq(result.uncoveredTail, 21);
  t.eq(result.uncoveredTailStart, 95);
  t.eq(result.uncoveredTailEnd, 120);
  t.eq(result.totalFoldable, 2);
  t.eq(uncoveredFoldable(events, { ...range, coveredStart: null, coveredEnd: null }).uncoveredTail, 22);
};

tests["日志完整但仍有可折消息时，保留真实起点与消息数"] = (t) => {
  const result = uncoveredFoldable([message(100), stepEnd(101), message(103), stepEnd(105)], {
    rangeStart: 100, rangeEnd: 105, coveredStart: 100, coveredEnd: 100,
  });
  t.eq(result.uncoveredTail, 1);
  t.eq(result.uncoveredTailStart, 103);
  t.eq(result.uncoveredTailEnd, 105);
};

tests["离线证据区分调用参数和工具返回值"] = (t) => {
  const events = [
    { seq: 1, type: "tool/call", data: { name: "lookup", arguments: { id: 7 } } },
    { seq: 2, type: "tool/result", data: { content: "lookup 返回 7" } },
  ];
  t.eq(buildGuardSource(events).events.map((e) => e.eventType), ["tool/call", "tool/result"]);
  const fact = { kind: "value", subject: "tool", claim: "lookup 返回 7" };
  const { facts } = guardOfflineFoldOutput(JSON.stringify({
    facts: [
      { ...fact, id: "f1", evidenceSeq: 1, quote: "→ lookup(id=7)" },
      { ...fact, id: "f2", evidenceSeq: 2, quote: "lookup 返回 7" },
    ],
    narratives: [],
  }), { events });
  t.eq(facts[0].verdict, "REJECTED");
  t.eq(facts[0].reasons[0]?.code, "ARGUMENT_AS_RESULT");
  t.eq(facts[1].verdict, "SUPPORTED");
};

async function timedRetry(onAbort) {
  const deadline = Date.now() + 800;
  let timer;
  try {
    const result = await Promise.race([
      runOfflineFold({
        graph: fixture(), events: [message(1)], rangeStart: 1, rangeEnd: 1, deadline,
        callModel: async (_, { signal }) => {
          if (!signal) return { text: "首轮", finish: "length", usage: { inputTokens: 10, outputTokens: 3 } };
          return new Promise((resolve, reject) => {
            signal.addEventListener("abort", () => setTimeout(() => onAbort(resolve, reject), 5), { once: true });
          });
        },
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("外层截止前未保住首轮摘要")), deadline - Date.now());
      }),
    ]);
    return result;
  } finally {
    clearTimeout(timer);
  }
}

tests["重试取消后异步抛错，合并失败用量并保留首轮摘要"] = async (t) => {
  const result = await timedRetry((_, reject) => reject(Object.assign(new Error("cancelled"), {
    offlineSummaryBilledUsage: { prompt_tokens: 20, completion_tokens: 5 }, offlineSummaryBilledCalls: 2,
  })));
  const [chunk] = result.chunks;
  t.eq(chunk.text, "首轮");
  t.eq(chunk.truncated, true);
  t.eq(chunk.usage.outputTokens, 3);
  t.eq(chunk.billedCalls, 3);
  const graph = fixture();
  t.eq(applyOfflineFoldToGraph(graph, result).pendingUsage, undefined);
  t.eq(graph.foldMarks[0].usage.totalTokens, 38);
};

tests["重试取消后才返回的成功结果只计费用，不替换正文"] = async (t) => {
  const result = await timedRetry((resolve) => resolve({ text: "迟到", finish: "stop", usage: { outputTokens: 4 } }));
  const [chunk] = result.chunks;
  t.eq(chunk.text, "首轮");
  t.eq(chunk.truncated, true);
  t.eq(chunk.billedUsage?.outputTokens, 7);
};

tests["派发的重试没有用量时仍计次，采用第二轮正文也不丢首轮账单"] = async (t) => {
  for (const mode of ["throw", "null", "accepted"]) {
    const result = await runOfflineFold({
      graph: fixture(), events: [message(1)], rangeStart: 1, rangeEnd: 1,
      callModel: (_, { signal }) => {
        if (!signal) return { text: "首轮", finish: "length", usage: { inputTokens: 10, outputTokens: 3 } };
        if (mode === "throw") throw new Error("missing usage");
        if (mode === "null") return null;
        return { text: "二轮完整摘要".repeat(100), finish: "stop" };
      },
    });
    const graph = fixture();
    const applied = applyOfflineFoldToGraph(graph, result);
    t.eq(applied.pendingUsage, undefined);
    t.eq(result.chunks[0].truncated, mode !== "accepted");
    t.eq(graph.foldMarks[0].billedCalls, 2);
    t.eq(graph.foldMarks[0].usage.totalTokens, 13);
  }
};

tests["重试无视取消时仍在外层截止前保住首轮"] = async (t) => {
  const result = await timedRetry(() => {});
  t.eq(result.chunks[0].text, "首轮");
  t.eq(result.chunks[0].truncated, true);
  t.eq(result.chunks[0].billedCalls, 2);
  t.eq(result.chunks[0].usagePending, true);
};

tests["宽限期外的成功和失败都交回绝对累计账单，未知用量不估算，不覆盖首轮"] = async (t) => {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  try {
    const ids = new Set();
    for (const mode of ["success", "error", "unknown"]) {
      const retry = Promise.withResolvers();
      const fold = runOfflineFold({
        graph: fixture(), events: [message(1)], rangeStart: 1, rangeEnd: 1, deadline: Date.now() + 5000,
        callModel: (_, { signal }) => signal ? retry.promise : {
          text: "首轮", finish: "length", usage: { inputTokens: 10, outputTokens: 3 },
          billedCalls: 2, billedUsage: { inputTokens: 20, outputTokens: 6 },
        },
      });
      await nextTurn();
      mock.timers.tick(3000);
      await nextTurn();
      mock.timers.tick(1000);
      const result = await Promise.race([fold, nextTurn()]);
      t.ok(result, "宽限期结束后必须返回");
      const graph = fixture();
      const applied = applyOfflineFoldToGraph(graph, result, { now: 3 });
      const mark = JSON.parse(JSON.stringify(graph)).foldMarks[0];
      t.eq(mark.usagePending, true);
      t.eq(mark.billedCalls, 3);
      t.eq(mark.usage.totalTokens, 26);
      t.ok(mark.billingId && !ids.has(mark.billingId), "相同时间和区间也要区分不同账单");
      ids.add(mark.billingId);
      const usage = { prompt_tokens: 20, completion_tokens: 5 };
      if (mode === "success") retry.resolve({ text: "迟到", usage: { outputTokens: 1 }, billedUsage: usage, billedCalls: 2 });
      if (mode === "error") retry.reject(Object.assign(new Error("late"), { offlineSummaryBilledUsage: usage, offlineSummaryBilledCalls: 2 }));
      if (mode === "unknown") retry.reject(new Error("no usage"));
      const receipts = await Promise.race([applied.pendingUsage, nextTurn()]);
      t.eq(receipts, mode === "unknown" ? [] : [{
        billingId: mark.billingId, billedCalls: 4,
        usage: { inputTokens: 40, outputTokens: 11, totalTokens: 51, cacheReadTokens: null, reasoningTokens: null },
      }]);
      t.eq(graph.foldMarks[0], mark, "只交回账单，由持久化方核对当前图再写回");
      t.eq(graph.lastOfflineSummary.text, "首轮");
      t.eq(result.chunks[0].usage.outputTokens, 3);
    }
  } finally {
    mock.timers.reset();
  }
};

tests["完整折痕只覆盖旧重做区间的一部分时，保留原窗口并以 foldedSeqs 排除已完成子区间"] = async (t) => {
  const graph = fixture();
  const events = [];
  for (let seq = 1; seq <= 50; seq += 1) events.push(message(seq));
  const result = await runOfflineFold({
    graph, events, rangeStart: 1, rangeEnd: 50,
    callModel: async () => ({ text: "前半段摘要，完整收尾。", finish: "stop" }),
  });
  // 旧重做区间 [1,100]（无 seqs）：本次 [1,50] 的完整折痕只覆盖其前半。
  // ★ CodeRabbit Round 53 (inline major)：无 seqs 区间不能按已发送端点收缩（toolCap 跳过的
  //   工具行后方文本仍被接纳，minCut/maxCut 间可能有未发送成员）。改为保留原窗口 [1,100] +
  //   把已发送的 [1..50] 合并进 foldedSeqs；下轮采集排除已折、只收 [51,100]，未折成员坐标责任不丢。
  graph.closeout = { redoRanges: [{ from: 1, end: 100, events: 100 }] };
  applyOfflineFoldToGraph(graph, result, { rangeStart: 1, rangeEnd: 50 });
  const redos = graph.closeout?.redoRanges ?? [];
  t.eq(redos.length, 1, "保留一个重做记录");
  t.eq(redos[0].from, 1, "保留原窗口起点（不按端点收缩）");
  t.eq(redos[0].end, 100, "保留原窗口终点");
  t.eq(redos[0].events, 50, "余额是未折消息条数 50（[51,100]）");
  const folded = Array.isArray(redos[0].foldedSeqs) ? redos[0].foldedSeqs : [];
  t.eq(folded.length, 50, "已完成子区间 [1..50] 全部记入 foldedSeqs");
  t.ok(folded.includes(1) && folded.includes(50), "foldedSeqs 含已折端点 1 和 50");
};

tests["重做区间按真实可折 seq 扣减：步骤事件不算欠账，纯步骤碎片被移除"] = async (t) => {
  const graph = fixture();
  // 旧重做区间 [10,60]：只有 seq 10/40/60 三条可折消息（其余是步骤事件，events=3 而非跨度 51）。
  graph.closeout = { redoRanges: [{ from: 10, end: 60, events: 3, seqs: [10, 40, 60] }] };
  // 完整重做 [40,60]（覆盖消息 40、60）。
  const result = await runOfflineFold({
    graph, events: [message(40), stepEnd(41), message(60)], rangeStart: 40, rangeEnd: 60,
    callModel: async () => ({ text: "后半段摘要，完整收尾。", finish: "stop" }),
  });
  applyOfflineFoldToGraph(graph, result, { rangeStart: 40, rangeEnd: 60 });
  const redos = graph.closeout?.redoRanges ?? [];
  t.eq(redos.length, 1, "扣减后只剩未覆盖的 seq10 碎片");
  t.eq(redos[0].from, 10, "碎片起点是剩余可折消息 seq10");
  t.eq(redos[0].end, 10, "碎片终点按真实坐标收敛到 10，不是序号跨度 39");
  t.eq(redos[0].events, 1, "碎片事件数是真实可折条数 1，不是跨度 30");
  t.eq(JSON.stringify(redos[0].seqs), "[10]", "碎片携带真实可折 seq");
  // 再把 seq10 重做完整后，重做欠账应彻底清空。
  const result2 = await runOfflineFold({
    graph, events: [message(10)], rangeStart: 10, rangeEnd: 10,
    callModel: async () => ({ text: "首段摘要，完整收尾。", finish: "stop" }),
  });
  applyOfflineFoldToGraph(graph, result2, { rangeStart: 10, rangeEnd: 10 });
  t.eq(graph.closeout?.redoRanges ?? [], [], "全部可折消息完成后重做欠账清空，不留纯步骤死欠账");
};

tests["第四十五轮 major 2：新截断回执外包区间包含旧重做记录时按实际成员保留未接管责任"] = async (t) => {
  const graph = fixture();
  // 旧重做任务 [12,20]（两个不相邻缺口之间的独立重做），实发 seq 13、15。
  graph.closeout = { redoRanges: [{ from: 12, end: 20, events: 2, seqs: [13, 15] }] };
  // 新截断回执：合并不相邻缺口 [5,10]+[25,30]，外包 [5,30]，实发 seq 6,8,26,28（不含 13,15）。
  // 旧行为：外包 [5,30] 完整包含 [12,20] → 直接删除旧记录 → 注销一笔从未交给本次模型处理的旧任务。
  // 修复：按实际成员核对——13,15 不在实发 seq 中 → 保留旧责任（收敛到真实坐标）。
  applyOfflineFoldToGraph(graph, {
    chunks: [{ start: 5, end: 30, text: "合并摘要，完整收尾。", messages: 4, seqs: [6, 8, 26, 28], finish: "max-tokens" }],
  }, { rangeStart: 5, rangeEnd: 30 });
  const redos = graph.closeout?.redoRanges ?? [];
  const preserved = redos.find((r) => Array.isArray(r.seqs) && r.seqs.includes(13));
  t.ok(preserved, "旧重做记录未被新回执外包区间注销——按实际成员保留未接管责任");
  t.eq(JSON.stringify(preserved?.seqs), "[13,15]", "保留的记录携带原 seq");
  t.eq(preserved?.from, 13, "保留记录按实际成员收敛起点");
  t.eq(preserved?.end, 15, "保留记录按实际成员收敛终点");
  const added = redos.find((r) => r.from === 5 && r.end === 30);
  t.ok(added, "新截断回执登记为重做记录");
  t.eq(JSON.stringify(added?.seqs), "[6,8,26,28]", "新记录携带实发 seq");
};

tests["Round 79 major 2：精确重做记录缩窄时裁剪越界 foldedSeqs"] = async (t) => {
  // 分支 A：成员 [10,50,100]，完成成员 10 ⇒ 缩窄为 [50,100]。foldedSeqs 只能保留新范围
  // 内的坐标：已折的 10 越界必须丢弃，否则它会进入 ownRedoFolded 并阻断后续重折。
  const g1 = { nodes: {}, edges: {}, foldMarks: [], closeout: { redoRanges: [{ from: 10, end: 100, events: 3, seqs: [10, 50, 100] }] } };
  applyOfflineFoldToGraph(g1, {
    chunks: [{ start: 10, end: 10, text: "首段完成。", messages: 1, seqs: [10], finish: "stop" }],
  }, { rangeStart: 10, rangeEnd: 10 });
  const r1 = g1.closeout.redoRanges ?? [];
  const narrowed = r1.find((r) => Array.isArray(r.seqs) && r.seqs.includes(50));
  t.ok(narrowed !== undefined, "完成成员 10 后保留 [50,100] 片段");
  t.eq(narrowed.from, 50, "片段起点收敛到 50");
  t.eq(narrowed.end, 100, "片段终点收敛到 100");
  t.eq(JSON.stringify(narrowed.seqs), "[50,100]", "剩余成员 seqs 保留");
  t.eq(narrowed.foldedSeqs, undefined, "越界已折坐标 10 不随片段保留");
  t.ok(!Array.isArray(narrowed.foldedSeqs) || narrowed.foldedSeqs.every((s) => s >= 50 && s <= 100), "foldedSeqs 全部落在片段范围内");

  // 分支 B：新截断回执外包旧记录、旧记录仍有未被接管的成员 ⇒ 按实际成员收敛旧记录，
  // 收敛后越界的旧 foldedSeqs（旧范围 [12,20] 内的 20）不得随记录保留。
  const g2 = { nodes: {}, edges: {}, foldMarks: [], closeout: { redoRanges: [{ from: 12, end: 20, events: 2, seqs: [13, 15], foldedSeqs: [20] }] } };
  applyOfflineFoldToGraph(g2, {
    chunks: [{ start: 5, end: 30, text: "合并截断摘要。", messages: 5, seqs: [6, 8, 15, 26, 28], finish: "max-tokens" }],
  }, { rangeStart: 5, rangeEnd: 30 });
  const r2 = g2.closeout.redoRanges ?? [];
  const kept = r2.find((r) => Array.isArray(r.seqs) && r.seqs.includes(13));
  t.ok(kept !== undefined, "旧记录未被接管的成员 13 保留");
  t.eq(kept.from, 13, "收敛起点 13");
  t.eq(kept.end, 13, "收敛终点 13");
  t.eq(kept.foldedSeqs, undefined, "收回后越界的旧 foldedSeqs 20 丢弃");
};
