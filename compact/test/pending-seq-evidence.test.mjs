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
import { advanceGap } from "../src/rooms/closeout-plan.mjs";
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
