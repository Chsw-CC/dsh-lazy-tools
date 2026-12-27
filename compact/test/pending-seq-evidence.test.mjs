/**
 * pending-seq-evidence.test.mjs —— B 方向：缺口携带逐消息前部证据（Round 60 Major 2 根治）
 *
 * 由来：`planChunkedCloseout` 按棋谱节点坐标切段，而 `offlineUncoveredHead` 按日志可折消息坐标
 * 重建。两者不一致时，resuming 前缀跳跃会越过缺口前部尚未折到的消息：
 *   缺口 [10,100]、待折消息 10/50/100、棋谱节点 50/60/100 ⇒ 首段 [50,60]、次段 [100,100]，
 *   余额被扣光、缺口被删，消息 10 既没进模型也没移交重做。
 *
 * 解法（数据格式层，向后兼容）：离线写回把真实可折消息坐标写进缺口的 `pendingSeqs`；
 * `advanceGap` 拒绝越过任何 pendingSeq 的前缀跳跃，并在结清前核对剩余 pendingSeq。
 * 旧格式（无 pendingSeqs）保持 Round 16 稀疏续段语义，不受影响。
 */
import { advanceGap, applyCloseoutOutcome, closeoutTargets } from "../src/rooms/closeout-plan.mjs";
import { debtOfGraph } from "../src/rooms/closeout-backfill.mjs";
import { uncoveredFoldable } from "../src/rooms/offline-fold.mjs";

export const tests = {};

tests["uncoveredFoldable 输出前部/尾部逐消息坐标证据"] = (t) => {
  const events = [
    { seq: 10, type: "user/message", data: { content: "a" } },
    { seq: 20, type: "turn", text: "" },
    { seq: 50, type: "user/message", data: { content: "b" } },
    { seq: 60, type: "assistant/message", data: { content: "c" } },
    { seq: 100, type: "user/message", data: { content: "d" } },
  ];
  const r = uncoveredFoldable(events, { rangeStart: 10, rangeEnd: 100, coveredStart: 50, coveredEnd: 60 });
  t.eq(r.uncoveredHead, 1, "前部 1 条可折消息");
  t.eq(r.headSeqs, [10], "前部精确坐标 = [10]");
  t.eq(r.tailSeqs, [100], "尾部精确坐标 = [100]");
};

tests["pendingSeqs 阻止 resuming 前缀跳跃越过缺口前部消息"] = (t) => {
  // Round 60 Major 2 原样反例：两段节点坐标段扣光 3 条余额，但消息 10 从未被提交。
  const next = { offlineUncoveredHead: {
    from: 10, end: 100, events: 3, resuming: true, pendingSeqs: [10, 50, 100],
  } };
  advanceGap(next, "offlineUncoveredHead", [
    { start: 50, end: 60, events: 2 },
    { start: 100, end: 100, events: 1 },
  ], false);
  t.ok(next.offlineUncoveredHead !== undefined, "缺口不得被删——消息 10 仍未覆盖");
  t.eq(next.offlineUncoveredHead.from, 10, "缺口前部保持 10");
  t.eq(next.offlineUncoveredHead.pendingSeqs, [10, 50], "剩余前部证据 = [10,50]");
  t.ok(next.offlineUncoveredHead.events >= 2, "余额至少覆盖两条剩余消息");
};

tests["pendingSeqs 在全部消息确实被提交后可结清"] = (t) => {
  const next = { offlineUncoveredHead: {
    from: 10, end: 100, events: 3, resuming: true, pendingSeqs: [10, 50, 100],
  } };
  advanceGap(next, "offlineUncoveredHead", [
    { start: 10, end: 60, events: 2 },
    { start: 100, end: 100, events: 1 },
  ], false);
  t.eq(next.offlineUncoveredHead, undefined, "首段从缺口起点起且覆盖证据齐全 ⇒ 可结清");
};

tests["无 pendingSeqs 的旧格式保持 Round 16 稀疏续段语义"] = (t) => {
  const next = { offlineUncoveredHead: { from: 30, end: 100, events: 10, resuming: true } };
  advanceGap(next, "offlineUncoveredHead", [{ start: 31, end: 60, events: 4 }], false);
  t.eq(next.offlineUncoveredHead.from, 61, "旧稀疏续段仍推进游标到 61");
  t.eq(next.offlineUncoveredHead.pendingSeqs, undefined, "旧格式不凭空新增证据字段");
};

tests["Round 62 major 1：后续段也不得跳过未处理坐标（逐段守卫）"] = (t) => {
  const next = { offlineUncoveredHead: {
    from: 10, end: 100, events: 3, resuming: true, pendingSeqs: [10, 50, 100],
  } };
  advanceGap(next, "offlineUncoveredHead", [
    { start: 10, end: 10, events: 1 },
    { start: 60, end: 60, events: 1 },
    { start: 100, end: 100, events: 1 },
  ], false);
  t.ok(next.offlineUncoveredHead !== undefined, "首段推进后，后续段不得跳过消息 50");
  // 消息 10 由首段 [10,10] 覆盖；消息 100 由尾对齐段 [100,100] 经后端扣减合法覆盖；
  // 只有消息 50 被中段 [60,60] 跳过 ⇒ 剩余证据恰为 [50]。
  t.eq(next.offlineUncoveredHead.pendingSeqs, [50], "剩余前部证据 = [50]");
};

tests["Round 62 major 2：结算按真实成员扣减，未覆盖成员保留在缺口"] = (t) => {
  const base = { offlineUncoveredHead: { from: 10, end: 100, events: 3, pendingSeqs: [10, 50, 100] } };
  // applyCloseoutOutcome 是纯函数：结果在返回值里，不改入参。
  const out = applyCloseoutOutcome(base, {
    tier: "chunked", folded: 3, chunks: 3,
    covered: [
      { start: 10, end: 10, events: 1, truncated: true },
      { start: 60, end: 60, events: 1 },
      { start: 100, end: 100, events: 1 },
    ],
  });
  const head = out.offlineUncoveredHead;
  t.ok(head !== undefined, "计划计数扣到 0 也不得删除带成员证据的缺口");
  t.eq(head.pendingSeqs, [50], "消息 50 未被任何段覆盖 ⇒ 保留成员证据");
  t.eq(head.events, 1, "余额按剩余成员数（1）");
};

tests["Round 62 major 4：pendingSeqs 贯通 debtOfGraph 与 closeoutTargets"] = (t) => {
  const g = {
    foldMarks: [{ seqStart: 0, seqEnd: 100, shadowedTokens: 1000 }],
    nodes: { n: { seq: 100 } },
    closeout: { partial: true, offlineUncoveredHead: { from: 10, end: 100, events: 3, pendingSeqs: [10, 50, 100] } },
  };
  const debt = debtOfGraph(g);
  t.eq(debt.gap?.pendingSeqs, [10, 50, 100], "debt.gap 携带精确坐标");
  const plan = closeoutTargets(debt, g.closeout);
  t.eq(plan.targets[0]?.pendingSeqs, [10, 50, 100], "closeoutTargets 目标携带精确坐标");
};
