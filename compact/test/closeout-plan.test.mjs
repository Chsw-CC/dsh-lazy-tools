/**
 * closeout-plan.test.mjs —— 分段收尾的计划（C520）
 *
 * 由来：C519 让「离线补折留下的前段缺口」计入欠账，但**计划**还是按尾巴算的 ——
 * 缺口型会话 `tail=0` ⇒ `closeoutExceedsLimit` 返回 null ⇒ 0 段 ⇒ 永远补不了
 * （真机 session-00b50089：尾巴 0 事件、缺口 1,043k tok、**0 段**）。
 */
import { planChunkedCloseout, closeoutExceedsLimit, applyCloseoutOutcome } from "../src/rooms/closeout-plan.mjs";
import { closeoutSettles, debtOfGraph } from "../src/rooms/closeout-backfill.mjs";

export const tests = {};

function graphWithDebt(closeout, last = 100, max = 200, per = 1000) {
  return {
    nodes: { n: { seq: max } },
    foldMarks: [{ seqStart: 0, seqEnd: last, shadowedTokens: last * per }],
    closeout: { partial: true, ...closeout },
  };
}

function finishPlan(graph, plan, folded = plan.chunks.length) {
  return applyCloseoutOutcome(graph.closeout, {
    tier: "chunked", folded, chunks: plan.chunks.length, covered: plan.chunks.slice(0, folded), remaining: plan.remaining,
  });
}

tests["显式尾部缺口和尾债按闭区间取并集，独立的头部缺口仍保留"] = (t) => {
  const g = graphWithDebt({ offlineUncoveredTail: { from: 101, end: 200, events: 100 } });
  const plan = planChunkedCloseout(g, { maxTokens: 20_000 });
  t.eq(plan.tail, 100);
  t.eq(plan.est, 100_000);
  t.eq(plan.chunks.map(c => [c.start, c.end]), [[101, 120], [121, 140], [141, 160], [161, 180], [181, 200]]);
  t.eq(plan.remaining, []);
  t.eq(finishPlan(g, plan).offlineUncoveredTail, undefined);

  g.closeout.offlineUncoveredHead = { from: 5, to: 9, events: 5 };
  g.closeout.offlineUncoveredTail = { start: 151, end: 220, events: 70 };
  const mixed = planChunkedCloseout(g, { maxTokens: 40_000 });
  t.eq(mixed.tail, 125);
  t.eq(mixed.chunks.map(c => [c.start, c.end]), [[5, 9], [101, 140], [141, 180], [181, 220]]);
  const next = finishPlan(g, mixed, 2);
  t.eq(next.offlineUncoveredHead, undefined);
  t.eq(next.offlineUncoveredTail, g.closeout.offlineUncoveredTail, "仍未覆盖到尾部缺口");
  t.eq(next.partial, true);
};

tests["大缺口按预算截断，真实终点和整段未规划的尾债都要保留"] = (t) => {
  const g = graphWithDebt({ offlineUncoveredHead: { from: 1, end: 1000, events: 1000 } }, 1100, 1150, 2000);
  const plan = planChunkedCloseout(g, { maxTokens: 20_000 });
  t.eq(plan.chunks.length, 6);
  t.ok(plan.chunks.every(c => c.end - c.start + 1 === 10 && c.estTokens === 20_000));
  t.eq(plan.remaining, [{ from: 61, end: 1000, events: 940 }, { from: 1101, end: 1150, events: 50 }]);
  g.closeout = finishPlan(g, plan);
  // ★ resuming（分段推进痕迹）随 advanceGap 写回，是下一轮衔接判定的计划前缀证据。
  t.eq(g.closeout.offlineUncoveredHead, { ...plan.remaining[0], resuming: true });
  t.eq(g.closeout.partial, true);
  t.eq(planChunkedCloseout(g, { maxTokens: 20_000 }).chunks[0].start, 61);

  const sparse = graphWithDebt({ offlineUncoveredHead: { from: 1, end: 99, events: 11 } }, 100, 100, 2000);
  const small = planChunkedCloseout(sparse, { maxTokens: 20_000, maxChunks: 1 });
  t.eq(small.remaining, [{ from: 91, end: 99, events: 1 }]);
  t.eq(finishPlan(sparse, small).offlineUncoveredHead, { ...small.remaining[0], resuming: true });
  const none = planChunkedCloseout(sparse, { maxTokens: 1000 });
  t.eq(none.chunks, [], "单个事件已超预算，不强制发起请求");
  t.eq(none.remaining, [sparse.closeout.offlineUncoveredHead]);
};

tests["截断的计划六段都成功仍欠账，再次规划从已覆盖末端之后继续"] = (t) => {
  const g = graphWithDebt({ offlineUncoveredTail: { events: 1000 }, foldError: "old", foldNote: "old" }, 100, 1100, 2000);
  const plan = planChunkedCloseout(g, { maxTokens: 20_000 });
  t.eq(plan.remaining, [{ from: 161, end: 1100, events: 940 }]);
  g.closeout = finishPlan(g, plan);
  t.eq(g.closeout.partial, true);
  t.eq(closeoutSettles(g.closeout), false);
  t.eq(debtOfGraph(g).due, true);
  const rest = planChunkedCloseout(g, { maxTokens: 20_000, maxChunks: 100 });
  t.eq(rest.chunks[0].start, 161);
  t.eq(rest.chunks.at(-1).end, 1100);
  t.eq(rest.remaining, []);
  g.closeout = finishPlan(g, rest);
  for (const key of ["partial", "offlineUncoveredTail", "chunkedThrough", "foldError", "foldNote"]) t.eq(g.closeout[key], undefined, key);
  t.eq(debtOfGraph(g).due, false);
};

tests["续折最后一小段仍走分段预检，沿用上轮已完成的坐标"] = (t) => {
  const g = graphWithDebt({ offlineUncoveredHead: { from: 10, end: 73, events: 64 } }, 100, 100, 2000);
  const opts = { maxTokens: 20_000 };
  const first = planChunkedCloseout(g, opts);
  g.closeout = finishPlan(g, first);
  t.eq(debtOfGraph(g).due, true, "续折不能因剩余缺口不足 40 事件而消失");
  t.eq(closeoutExceedsLimit(g, opts.maxTokens), { est: 8000, tail: 4 });
  const last = planChunkedCloseout(g, opts);
  t.eq(last.chunks.map(c => [c.start, c.end]), [[70, 73]]);
  g.closeout = finishPlan(g, last);
  t.eq(g.closeout.partial, undefined);
  t.eq(closeoutExceedsLimit(g, opts.maxTokens), null);
};

tests["缺少覆盖证据时，保留旧 partial 和显式缺口"] = (t) => {
  const result = { tier: "chunked", folded: 1, chunks: 1 };
  t.eq(applyCloseoutOutcome({ partial: true }, result).partial, true);
  const base = { partial: true, offlineUncoveredHead: { from: 1, end: 10, events: 10 } };
  const next = applyCloseoutOutcome(base, { ...result, remaining: [], covered: [{ start: 101, end: 200 }] });
  t.eq(next.partial, true);
  t.eq(next.offlineUncoveredHead, base.offlineUncoveredHead);
  t.eq(applyCloseoutOutcome({}, { ...result, remaining: [{ from: 11, end: 20, events: 10 }] }).partial, true);
};

tests["C520 只有前段缺口（尾巴已归零）也必须能切出分段，且第一段从缺口起点开始"] = async (t) => {
  const g = {
    nodes: { n1: { seq: 1 }, n2: { seq: 12000 } },
    foldMarks: [{ seqStart: 11500, seqEnd: 12000, trigger: "archive-offline", shadowedTokens: 50000 }],
    closeout: { at: 1, source: "archive-offline", foldAttempted: true, folded: 1, foldOffline: true, partial: true, offlineUncoveredHead: { from: 1, events: 11499 } },
  };
  const planned = planChunkedCloseout(g, { maxTokens: 150_000, maxChunks: 6 });
  t.eq(planned !== null, true, "有缺口就必须能给出计划（以前返回 0 段）");
  t.eq(planned.chunks.length > 0, true, `必须切出分段，实际 ${planned?.chunks?.length}`);
  t.eq(planned.chunks[0].start, 1, "第一段从缺口起点（from=1）开始");
  t.eq(planned.gap.events, 11499, "计划里要带出缺口大小");

  // 尾巴和缺口都没有 ⇒ 仍然返回 null（不伪造工作量）
  const empty = { nodes: { n1: { seq: 1 } }, foldMarks: [], closeout: { at: 1, source: "archive", foldAttempted: true, folded: 1 } };
  t.eq(planChunkedCloseout(empty, { maxTokens: 150_000 }), null, "没有活可干时不许编出一个计划");
};

tests["C531 「调用了」不等于「折了」：空转的段不许计入 folded"] = async (t) => {
  const m = await import("../src/rooms/closeout-plan.mjs");
  const chunks = [{ start: 1, end: 100 }, { start: 101, end: 200 }];

  // 正常：两段都真折了
  const ok = await m.runChunkedCloseout({ chunks, deadline: Date.now() + 10_000, fold: async () => ({ ok: true }) });
  t.eq(ok.folded, 2, "两段都算");

  // 空转：宿主返回但什么都没变 —— 真机 1286ce28 就是这个形状
  const noop = await m.runChunkedCloseout({ chunks, deadline: Date.now() + 10_000, fold: async () => ({ folded: false, skipped: "no-op" }) });
  t.eq(noop.folded, 0, "空转一段都不许算");
  t.eq(noop.stopped, "no-op", "要说明停下来的原因（好让上层去走离线补折）");

  // 第一段成功、第二段空转 ⇒ 只算一段，且停下
  let n = 0;
  const partial = await m.runChunkedCloseout({ chunks, deadline: Date.now() + 10_000, fold: async () => (++n === 1 ? { ok: true } : { folded: false }) });
  t.eq(partial.folded, 1, "只算真正折掉的那一段");
  t.eq(partial.stopped, "no-op", "空转就停（继续折后面也是空转）");
};
