import fs from "node:fs";
import path from "node:path";
import { zstdCompressSync } from "node:zlib";
import { debtOfGraph } from "../src/rooms/closeout-backfill.mjs";
import { applyCloseoutOutcome, closeoutTargets, planChunkedCloseout } from "../src/rooms/closeout-plan.mjs";
import { collectMessages, toolDigestLine, uncoveredFoldable } from "../src/rooms/offline-fold.mjs";
import { runAutoBackfillTickFixture } from "./engine-harness.test.mjs";

export const tests = {};

tests["补头成功后尾段失败或未排入计划，下一轮均从 201 续折"] = (t) => {
  for (const maxChunks of [1, 6]) {
    const graph = {
      nodes: { n: { seq: 301 } },
      foldMarks: [{ seqStart: 81, seqEnd: 100, shadowedTokens: 19_000 }],
      closeout: { partial: true, chunkedThrough: 200, offlineUncoveredHead: { from: 21, end: 80, events: 60 } },
    };
    const plan = planChunkedCloseout(graph, { maxTokens: 60_000, maxChunks });
    t.eq(plan.chunks.map(c => c.start), maxChunks === 1 ? [21] : [21, 201, 261]);
    graph.closeout = applyCloseoutOutcome(graph.closeout, {
      tier: "chunked", folded: 1, chunks: plan.chunks.length, covered: plan.chunks.slice(0, 1), remaining: plan.remaining,
    });
    t.eq(graph.closeout.offlineUncoveredHead, undefined);
    t.eq(graph.closeout.chunkedThrough, 200);
    t.eq(closeoutTargets(debtOfGraph(graph), graph.closeout).targets, [{ from: 201, end: 301, events: 101, derivedTail: true }]);
    const next = planChunkedCloseout(graph, { maxTokens: 60_000 });
    t.eq(next.chunks[0].start, 201);
    const partial = applyCloseoutOutcome(graph.closeout, {
      tier: "chunked", folded: 1, chunks: next.chunks.length, covered: next.chunks.slice(0, 1), remaining: next.remaining,
    });
    t.eq(partial.chunkedThrough, 260);
  }
};

tests["引擎写回保留原尾段进度，后续离线请求排除已覆盖的 101–200"] = async t => {
  for (const lastFold of [100, 200]) {
    const id = `gap-resume-${lastFold}`;
    const closeout = { partial: true, offlineUncoveredHead: { from: 21, end: 80, events: 60 } };
    if (lastFold === 100) closeout.chunkedThrough = 200;
    const { graphs } = await runAutoBackfillTickFixture({
      sessions: [{ id, events: 300, closeout, foldMarks: [{ seqStart: lastFold - 10, seqEnd: lastFold, shadowedTokens: 10_000 }] }],
      config: { closeoutMaxFoldTokens: 150_000 },
      entry(engine, session) {
        // 只给头段对应的节点，尾段在宿主夹具中抛出 bad range。
        session.surface.nodes = [21, 80];
      },
    });
    const saved = graphs[id];
    t.eq(saved.closeout.chunkedFolded, 1);
    t.eq(saved.closeout.chunkedThrough, 200);
    t.eq(saved.closeout.offlineUncoveredHead, undefined);
    const { requestPrompts } = await runAutoBackfillTickFixture({ sessions: [{ id, events: 300, closeout: saved.closeout, foldMarks: saved.foldMarks }] });
    t.eq(requestPrompts.length, 1);
    t.eq([...requestPrompts[0].matchAll(/第 (\d+) 步/g)].map(m => Number(m[1])), Array.from({ length: 100 }, (_, i) => i + 201));
  }
};

tests["已确认的尾段进度只向连续覆盖的终点推进"] = t => {
  const next = applyCloseoutOutcome({ partial: true, chunkedThrough: 200 }, {
    tier: "chunked", folded: 2, chunks: 3, tailThrough: 200,
    covered: [{ start: 201, end: 220 }, { start: 230, end: 250 }], remaining: [],
  });
  t.eq(next.chunkedThrough, 220);
};

const call = { type: "tool/call", seq: 102, data: { name: "long_tool_" + "x".repeat(45), arguments: "query=" + "a".repeat(100) } };

tests["工具摘要含节点前缀最多 120 字符，截断保留序号且不切断代理对"] = t => {
  t.ok(toolDigestLine(call.data).length > 120);
  const emoji = { ...call, data: { name: "x".repeat(111) + "😀".repeat(10) } };
  for (const e of [call, emoji]) {
    const result = collectMessages([e], { fromSeq: 101, idBySeq: new Map([[1, "n1"]]) });
    t.eq(result.dropped, 0);
    t.eq(result.inputCutMessages, 1);
    t.eq(result.messages[0]?.seq, 102);
    const text = result.messages[0]?.text ?? "";
    t.ok(text.startsWith("[n1] → ") && text.endsWith("…") && text.length <= 120 && text.isWellFormed());
    const gap = uncoveredFoldable([e, { type: "step/end", seq: 103 }], { rangeStart: 101, rangeEnd: 103, coveredStart: 101, coveredEnd: 101 });
    t.eq(gap.uncoveredTailStart, 102);
  }
};

function runTail(event, offlineMaxChars) {
  const id = "gap-tool-line";
  const closeout = { partial: true, folded: 1, foldAttempted: true, offlineUncoveredTail: { from: 101, end: 103, events: 3 } };
  return runAutoBackfillTickFixture({
    sessions: [{ id, events: 103, closeout, foldMarks: [{ seqStart: 1, seqEnd: 100, trigger: "archive-offline" }] }],
    offlineMaxChars,
    runTick(engine, graphDir) {
      const file = path.join(graphDir, "..", "sessions", "--fixture--", `session-${id}`, "session.v4.jsonl.zstd");
      const events = [{ type: "session", id: `session-${id}`, version: 4 }, { type: "step/start", seq: 101 }, event, { type: "step/end", seq: 103 }];
      fs.writeFileSync(file, zstdCompressSync(Buffer.from(events.map(e => JSON.stringify(e)).join("\n") + "\n")));
      const old = new Date(Date.now() - 600_000);
      fs.utimesSync(file, old, old);
      return engine.runAutoBackfillOnce({ singleSegment: true });
    },
  });
}

tests["尾缺口中唯一的超长工具行进入摘要请求，不能按纯步骤核销"] = async t => {
  const { report, graphs, requestPrompts } = await runTail(call, 60_000);
  t.ok(!report.results[0].verifiedEmpty);
  t.eq(requestPrompts.length, 1);
  t.includes(requestPrompts[0] ?? "", "long_tool_");
  const graph = graphs["gap-tool-line"];
  t.eq(graph.foldMarks.at(-1).seqEnd, 102);
  t.eq(graph.foldMarks.at(-1).inputTruncated, true);
  t.eq(graph.closeout.offlineUncoveredTail, undefined);
};

tests["工具或正文超出总预算时保留尾缺口，纯步骤仍可核销"] = async t => {
  for (const event of [call, { seq: 102, type: "user/message", data: { content: "a".repeat(300) } }, { seq: 102, type: "step/end" }]) {
    const { report, graphs, calls } = await runTail(event, 100);
    const graph = graphs["gap-tool-line"];
    const empty = event.type === "step/end";
    t.eq(calls, []);
    t.eq(report.results[0].verifiedEmpty === true, empty);
    // ★ CodeRabbit Round 75 (minor 1): the give-up path now confirms gap slots against the
    //   COMPLETE log - the real remaining foldable member (seq 102; 101/103 are step events)
    //   replaces the planned node count and carries exact member evidence forward.
    t.eq(graph.closeout.offlineUncoveredTail, empty ? undefined : { from: 101, end: 103, events: 1, pendingSeqs: [102] });
    t.eq(debtOfGraph(graph).due, !empty);
  }
};
