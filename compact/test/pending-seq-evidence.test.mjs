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
import { retainOfflineTargets } from "../src/rooms/closeout-plan.mjs";
import { applyOfflineFoldToGraph, uncoveredFoldable } from "../src/rooms/offline-fold.mjs";
import { fromJSON, GRAPH_VERSION, toJSON } from "../src/rooms/kifu-model.mjs";
import nodeFs from "node:fs";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";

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

tests["Round 63 minor：offlineVerifiedThrough 计入已提交边界"] = (t) => {
  const g = {
    foldMarks: [{ seqStart: 0, seqEnd: 20, shadowedTokens: 1000 }],
    nodes: { n: { seq: 200 } },
    closeout: { partial: true, chunkedFolded: 1, offlineVerifiedThrough: 200 },
  };
  t.eq(debtOfGraph(g).tail, 0, "在线段提交终点转存 offlineVerifiedThrough 后尾巴必须归零");
  const g2 = { ...g, closeout: { ...g.closeout, offlineVerifiedThrough: 100 } };
  t.eq(debtOfGraph(g2).tail, 100, "核实边界之后的仍是真实新尾债");
};

tests["Round 63 major 1：结算游标不得越过剩余成员（截断跳段钳制）"] = (t) => {
  const base = { offlineUncoveredHead: { from: 10, end: 150, events: 4, pendingSeqs: [10, 50, 60, 150] } };
  const out = applyCloseoutOutcome(base, {
    tier: "chunked", folded: 2, chunks: 2,
    covered: [
      { start: 10, end: 10, events: 1, truncated: true },
      { start: 60, end: 60, events: 1 },
    ],
  });
  const head = out.offlineUncoveredHead;
  t.ok(head !== undefined, "消息 50 未被覆盖 ⇒ 缺口保留");
  t.eq(head.from, 50, "游标钳制到被跳过的成员 50，不得写 from:61 丢掉它");
  t.eq(head.pendingSeqs, [50, 150], "剩余成员证据完整");
};

tests["Round 63 major 3：不完整成员集不得按成员数清余额（未核实跨度保留）"] = (t) => {
  // 尾缺口余额 = 已知成员 40 + 日志未及的 51-100 未核实跨度（events 51, pendingSeqs [40], 标记不完整）。
  const base = { offlineUncoveredTail: { from: 40, end: 100, events: 51, pendingSeqs: [40], pendingIncomplete: true } };
  const out = applyCloseoutOutcome(base, {
    tier: "chunked", folded: 1, chunks: 1,
    covered: [{ start: 40, end: 40, events: 1, truncated: true }],
  });
  const tail = out.offlineUncoveredTail;
  t.ok(tail !== undefined, "唯一已知成员被截断段覆盖也不得删除整条缺口");
  t.ok(tail.events >= 50, `未核实跨度必须保留（events=${tail.events}）`);
  t.ok(out.redoRanges?.some((r) => Number(r.from) <= 40 && Number(r.end) >= 40), "成员 40 由截断 redo 承接");
};

tests["Round 63 major 2：普通子区间归并保留 pendingSeqs"] = (t) => {
  const g = {
    foldMarks: [{ seqStart: 0, seqEnd: 100, shadowedTokens: 1000 }],
    nodes: { n: { seq: 150 } },
    closeout: {
      partial: true,
      offlineUncoveredHead: { from: 10, end: 150, events: 4, pendingSeqs: [10, 50, 60, 150] },
      redoRanges: [{ from: 40, end: 70, events: 2 }],
    },
  };
  const debt = debtOfGraph(g);
  const plan = closeoutTargets(debt, g.closeout);
  const mixed = plan.targets.find((target) => Array.isArray(target.normalParts));
  t.ok(mixed !== undefined, "普通缺口与 redo 合并出混合目标");
  t.eq(mixed.normalParts?.[0]?.pendingSeqs, [10, 50, 60, 150], "normalParts 重建保留成员证据");
};

tests["Round 64 major 1：一边有成员一边只有余额的合并必须标记不完整"] = (t) => {
  const g = {
    foldMarks: [{ seqStart: 0, seqEnd: 100, shadowedTokens: 1000 }],
    nodes: { n: { seq: 100 } },
    closeout: {
      partial: true,
      offlineUncoveredHead: { from: 10, end: 20, events: 2, pendingSeqs: [10, 20] },
      offlineUncoveredTail: { from: 20, end: 40, events: 21 },
    },
  };
  const debt = debtOfGraph(g);
  const plan = closeoutTargets(debt, g.closeout);
  const merged = plan.targets[0];
  t.eq(merged.pendingSeqs, [10, 20], "合并保留已知成员");
  t.eq(merged.pendingIncomplete, true, "旧尾缺口的 21-40 无成员证据 ⇒ 合并目标必须标记不完整");
};

tests["Round 64 major 2：archive-fold 生产者提供逐坐标 coveredSeqs 契约（源级断言）"] = (t) => {
  const src = nodeFs.readFileSync(
    nodePath.join(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "archive-fold.mjs"), "utf8");
  t.ok(/coveredSeqs:\s*seqs\b/.test(src), "archive-fold 写回必须传实际发送成员 coveredSeqs: seqs（成员级证据，不是端点推导）");
  t.ok(/headSeqs:\s*foldableStatus\.headSeqs/.test(src), "archive-fold 写回必须传前部逐消息证据");
  t.ok(/tailSeqs:\s*foldableStatus\.tailSeqs/.test(src), "archive-fold 写回必须传尾部逐消息证据");
};

tests["Round 81 major：preferFile 存在时成员确认只信选中日志，不回退其他候选（源级契约）"] = (t) => {
  // 双候选 + 工具预算跳过场景的引擎级夹具很重（需 toolShare 预算跳过中间工具调用）；
  // 这里按 Round 64 的生产者契约风格钉住关键结构，行为逻辑由同名常量注释与回归链共同约束。
  const src = nodeFs.readFileSync(
    nodePath.join(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "src", "engine.mjs"), "utf8");
  t.ok(/#pendingFoldSeqsIn\(session, from, to, parsedCache = null, preferFile = null\)/.test(src),
    "成员确认函数接受 preferFile 参数");
  t.ok(/const candidates = typeof preferFile === "string" && preferFile !== ""\s*\n\s*\? \[preferFile\]\s*\n\s*: discovered;/.test(src),
    "给了 preferFile 时只尝试该文件（不能回退其他候选的空成员集删除 redo）");
  t.ok(/this\.#pendingFoldSeqsIn\(session, rFrom, rTo, parsedCache, logFile\)/.test(src),
    "成功写回的成员细化传入本轮实际选中的 logFile");
};

tests["Round 83 major 1：额外槽含 pending 证据时不得仅凭包络包含转交给尾槽"] = async (t) => {
  // 额外缺口 [50,100] 待处理成员 [50,70,100]（日志缺中间事件 70，端点仍覆盖）。
  // 本轮生成新尾槽 [50,120]（成员 [50,100,120]）且折入 50、100：缩窄后条目剩成员 70。
  // 修复前：eFrom(51)>=tailFrom(50) 且 eEnd(100)<=tailEnd(120) ⇒ 删除条目，70 的责任丢失。
  // 修复后：条目含 pendingSeqs ⇒ 不转移、保留条目（pendingSeqs [70]），70 仍有人负责。
  const g = { foldMarks: [], closeout: {
    offlineUncoveredExtra: [{ from: 50, end: 100, events: 2, pendingSeqs: [50, 70, 100] }],
  } };
  applyOfflineFoldToGraph(g, {
    chunks: [{ start: 50, end: 100, text: "## 目标\n- x", quality: { constraintRecall: 1 }, repaired: 0, model: "m1", ms: 10, usage: null }],
    coveredStart: 50, coveredEnd: 100, coveredSeqs: [50, 100],
    uncoveredHead: 0, uncoveredTail: 2, uncoveredTailStart: 50, uncoveredTailEnd: 120, tailSeqs: [50, 100, 120],
  }, { rangeStart: 50, rangeEnd: 120, now: 1 });
  t.ok(g.closeout.offlineUncoveredTail !== undefined, "新尾槽 [50,120] 已建立");
  const raw = g.closeout.offlineUncoveredExtra;
  const kept = Array.isArray(raw) ? raw.find((e) => Number(e.from) === 51) : raw;
  t.ok(kept !== undefined, "含 pending 证据的额外缺口未被删除");
  t.eq(kept?.pendingSeqs, [70], "未覆盖成员 70 仍登记为待处理");
  t.ok(kept?.events >= 1, "条目余额保留");
};

tests["Round 64 major 3：toJSON/fromJSON 往返保留 pendingSeqs/pendingIncomplete/redo 成员字段"] = (t) => {
  const graph = {
    version: GRAPH_VERSION,
    nodes: { n1: { seq: 1 } },
    edges: {},
    order: [],
    closeout: {
      partial: true,
      offlineUncoveredHead: { from: 10, end: 100, events: 3, pendingSeqs: [10, 50, 100] },
      offlineUncoveredTail: { from: 40, end: 100, events: 51, pendingSeqs: [40], pendingIncomplete: true },
      offlineUncoveredExtra: [{ from: 200, end: 210, events: 11, pendingSeqs: [200], pendingIncomplete: true }],
      redoRanges: [{ from: 1, end: 5, events: 2, seqs: [1, 3], foldedSeqs: [5], membersUnconfirmed: true }],
    },
  };
  const restored = fromJSON(toJSON(graph));
  t.eq(restored.closeout.offlineUncoveredHead.pendingSeqs, [10, 50, 100], "头槽 pendingSeqs 保留");
  t.eq(restored.closeout.offlineUncoveredTail.pendingIncomplete, true, "尾槽 pendingIncomplete 保留");
  t.eq(restored.closeout.offlineUncoveredExtra[0].pendingSeqs, [200], "额外槽 pendingSeqs 保留");
  const redo = restored.closeout.redoRanges[0];
  t.eq(redo.seqs, [1, 3], "redo seqs 保留");
  t.eq(redo.foldedSeqs, [5], "redo foldedSeqs 保留");
  t.eq(redo.membersUnconfirmed, true, "redo membersUnconfirmed 保留");
};

tests["Round 65 major 1：不完整证据禁止截断跳段（未列出成员保留在普通区间）"] = (t) => {
  // 缺口 [10,100]x4 仅列出成员 10（pendingIncomplete），真实待折 10/20/60/100。
  // 截断段 [10,10] + 完整段 [60,60]：jumpAllowed=false ⇒ 游标停在 11，不得跳到 61。
  const base = { offlineUncoveredHead: { from: 10, end: 100, events: 4, pendingSeqs: [10], pendingIncomplete: true } };
  const out = applyCloseoutOutcome(base, {
    tier: "chunked", folded: 2, chunks: 2,
    covered: [
      { start: 10, end: 10, events: 1, truncated: true },
      { start: 60, end: 60, events: 1 },
    ],
  });
  const head = out.offlineUncoveredHead;
  t.ok(head !== undefined, "不完整证据下缺口不得被删");
  t.eq(head.from, 11, "游标不得越过未列出成员可能所在的跨度（保持 11 而非 61）");
  t.eq(head.events, 2, "余额走旧计划扣减（4-1-1=2）");
};

tests["Round 65 major 2：仅 range 带成员的合并在写入前取 prevHasMembers"] = (t) => {
  const g = {
    foldMarks: [{ seqStart: 0, seqEnd: 100, shadowedTokens: 1000 }],
    nodes: { n: { seq: 100 } },
    closeout: {
      partial: true,
      offlineUncoveredHead: { from: 10, end: 20, events: 11 },
      offlineUncoveredTail: { from: 20, end: 40, events: 2, pendingSeqs: [20, 40] },
    },
  };
  const debt = debtOfGraph(g);
  const plan = closeoutTargets(debt, g.closeout);
  const merged = plan.targets[0];
  t.eq(merged.pendingSeqs, [20, 40], "合并保留 range 侧成员");
  t.eq(merged.pendingIncomplete, true, "prev 侧 11 条余额无成员证据 ⇒ 必须标记不完整");
};

tests["Round 66 major 1：计划计数扣到 0 时剩余成员仍保留缺口"] = (t) => {
  const next = { offlineUncoveredHead: {
    from: 10, end: 100, events: 3, resuming: true, pendingSeqs: [10, 50, 100],
  } };
  advanceGap(next, "offlineUncoveredHead", [
    { start: 10, end: 20, events: 2 },
    { start: 30, end: 30, events: 1 },
  ], false);
  t.ok(next.offlineUncoveredHead !== undefined, "events 扣到 0 但成员 50/100 未覆盖 ⇒ 缺口保留");
  t.eq(next.offlineUncoveredHead.pendingSeqs, [50, 100], "剩余成员证据完整");
  t.ok(next.offlineUncoveredHead.events >= 2, "余额按剩余成员数下限");
};

tests["Round 66 major 2：不完整证据禁止 resuming 前缀跳跃"] = (t) => {
  const next = { offlineUncoveredHead: {
    from: 10, end: 100, events: 4, resuming: true, pendingSeqs: [100], pendingIncomplete: true,
  } };
  advanceGap(next, "offlineUncoveredHead", [{ start: 60, end: 60, events: 1 }], false);
  t.eq(next.offlineUncoveredHead.from, 10, "未列出成员可能在前部 ⇒ 游标不得推进到 61");
  t.ok(next.offlineUncoveredHead.events >= 3, "余额保留");
};

tests["Round 67 minor 1：普通缺口先入队时合并保留 redo 自身 foldedSeqs"] = (t) => {
  // 普通头缺口 [10,20]x11 先入队，redo [10,12]x2（自身已折坐标 foldedSeqs:[10]）同起点随后合并：
  // 修复前 rangeRedo 侧的 foldedSeqs 不并入 ⇒ 合并目标排除集丢失 10 ⇒ 引擎把已完成的消息 10 重送模型。
  const g = {
    foldMarks: [{ seqStart: 0, seqEnd: 100, shadowedTokens: 1000 }],
    nodes: { n: { seq: 100 } },
    closeout: {
      partial: true,
      offlineUncoveredHead: { from: 10, end: 20, events: 11 },
      redoRanges: [{ from: 10, end: 12, events: 2, foldedSeqs: [10] }],
    },
  };
  const debt = debtOfGraph(g);
  const plan = closeoutTargets(debt, g.closeout);
  const merged = plan.targets[0];
  t.ok(Array.isArray(merged.foldedSeqs) && merged.foldedSeqs.includes(10),
    "redo 自身已折坐标 10 必须保留在合并目标的排除集");
};

tests["Round 67 minor 2：额外槽收缩同步 pendingSeqs（已折成员移除）"] = async (t) => {
  // 缺口 [10,100]x3 成员 [10,50,100]（完整证据）。本轮离线只折入消息 50：
  // 修复前写回只更新余额与 foldedSeqs，pendingSeqs 仍含 50 ⇒ 50 既「待处理」又「已排除」，
  // 10/100 折完后 advanceGap 因成员 50 永远保槽、条目无法结清。
  const g = { foldMarks: [], closeout: { source: "archive", folded: 0,
    offlineUncoveredExtra: [{ from: 10, end: 100, events: 3, pendingSeqs: [10, 50, 100] }] } };
  applyOfflineFoldToGraph(g, {
    chunks: [{ start: 50, end: 50, text: "## 目标\n- x", quality: { constraintRecall: 1 }, repaired: 0, model: "m1", ms: 10, usage: null }],
    coveredStart: 50, coveredEnd: 50, coveredSeqs: [50], uncoveredHead: 0, uncoveredTail: 0,
  }, { rangeStart: 10, rangeEnd: 100, now: 1 });
  const raw = g.closeout.offlineUncoveredExtra;
  const e = Array.isArray(raw) ? raw[0] : raw;
  t.ok(e !== undefined, "余额 2 > 0 ⇒ 条目保留");
  t.eq(e.events, 2, "余额按新折入数扣减");
  t.eq(e.pendingSeqs, [10, 100], "已折成员 50 从待处理列表移除，未折成员保留");
  t.eq(e.foldedSeqs?.includes(50), true, "排除证据记录 50");

  // 不完整证据的子集仍标不完整（未列出跨度可能还有成员）。
  const g2 = { foldMarks: [], closeout: { source: "archive", folded: 0,
    offlineUncoveredExtra: [{ from: 10, end: 100, events: 3, pendingSeqs: [10, 50], pendingIncomplete: true }] } };
  applyOfflineFoldToGraph(g2, {
    chunks: [{ start: 50, end: 50, text: "## 目标\n- x", quality: { constraintRecall: 1 }, repaired: 0, model: "m1", ms: 10, usage: null }],
    coveredStart: 50, coveredEnd: 50, coveredSeqs: [50], uncoveredHead: 0, uncoveredTail: 0,
  }, { rangeStart: 10, rangeEnd: 100, now: 1 });
  const raw2 = g2.closeout.offlineUncoveredExtra;
  const e2 = Array.isArray(raw2) ? raw2[0] : raw2;
  t.eq(e2.pendingSeqs, [10], "剩余成员 10 保留");
  t.eq(e2.pendingIncomplete, true, "不完整子集保持不完整标记");
};

tests["Round 68 major 1：零计划余额不清除仍有剩余成员的缺口（不完整证据不按节点数结清）"] = (t) => {
  // 缺口 [10,100]x3 成员 [10,100]（不完整证据）。提交 [10,10]x1(截断)+[20,20]x1+[30,30]x1：
  // 修复前计划扣减到 0 ⇒ 整条缺口被删，消息 100 同时失去普通缺口与重做保护。
  const base = { offlineUncoveredHead: { from: 10, end: 100, events: 3, pendingSeqs: [10, 100], pendingIncomplete: true } };
  const out = applyCloseoutOutcome(base, {
    tier: "chunked", folded: 3, chunks: 3,
    covered: [
      { start: 10, end: 10, events: 1, truncated: true },
      { start: 20, end: 20, events: 1 },
      { start: 30, end: 30, events: 1 },
    ],
  });
  const head = out.offlineUncoveredHead;
  t.ok(head !== undefined, "剩余成员 100 未覆盖 ⇒ 缺口保留");
  t.eq(head.from, 11, "游标不得越过未列出成员可能所在的跨度");
  t.ok(head.events >= 1, "余额以剩余成员数为下限");
  t.eq(head.end, 100, "Round 69 major：非空成员写回保留原 end（范围必须仍达 100）");
  t.eq(head.pendingSeqs, [100], "成员 100 保留前部证据");
};

tests["Round 68 minor 2：成员集合清空时显式移除旧 pendingSeqs（收窄路径）"] = (t) => {
  // 不完整证据 + 全部已列成员被覆盖 + 计划余额 0 ⇒ 缺口按最小未验证余额保留，
  // 旧 pendingSeqs 丢弃（不能带着已覆盖成员永远保槽）；Round 70 major 1：未列出成员
  // 仍可能存在 ⇒ pendingIncomplete 必须保留（否则下一轮 resuming 跳跃绕过跳跃禁令）。
  const base = { offlineUncoveredHead: { from: 10, end: 100, events: 3, pendingSeqs: [10], pendingIncomplete: true } };
  const out = applyCloseoutOutcome(base, {
    tier: "chunked", folded: 3, chunks: 3,
    covered: [
      { start: 10, end: 10, events: 1 },
      { start: 20, end: 20, events: 1 },
      { start: 30, end: 30, events: 1 },
    ],
  });
  const head = out.offlineUncoveredHead;
  t.ok(head !== undefined, "不完整证据 + 计划余额 0 ⇒ 保留最小未验证余额");
  t.ok(head.events >= 1, "余额下限 1");
  t.eq(head.pendingSeqs, undefined, "空成员集合丢弃旧 pendingSeqs（回退旧计数语义）");
  t.eq(head.pendingIncomplete, true, "Round 70 major 1：空成员集合保留不完整标记");
};

tests["Round 68 minor 2：成员集合清空时显式移除旧 pendingSeqs（额外槽写回）"] = async (t) => {
  // 缺口 [10,100]x3 成员 [50]（不完整证据）。本轮折入 50 ⇒ 修复前 {...entry, ...{}} 保留旧
  // pendingSeqs[50]/pendingIncomplete ⇒ 50 既「待处理」又「已排除」，条目永远无法结清。
  const g = { foldMarks: [], closeout: { source: "archive", folded: 0,
    offlineUncoveredExtra: [{ from: 10, end: 100, events: 3, pendingSeqs: [50], pendingIncomplete: true }] } };
  applyOfflineFoldToGraph(g, {
    chunks: [{ start: 50, end: 50, text: "## 目标\n- x", quality: { constraintRecall: 1 }, repaired: 0, model: "m1", ms: 10, usage: null }],
    coveredStart: 50, coveredEnd: 50, coveredSeqs: [50], uncoveredHead: 0, uncoveredTail: 0,
  }, { rangeStart: 10, rangeEnd: 100, now: 1 });
  const raw = g.closeout.offlineUncoveredExtra;
  const e = Array.isArray(raw) ? raw[0] : raw;
  t.ok(e !== undefined, "余额 2 > 0 ⇒ 条目保留");
  t.eq(e.events, 2, "余额按新折入数扣减");
  t.eq(e.pendingSeqs, undefined, "空成员集合丢弃旧 pendingSeqs");
  t.eq(e.pendingIncomplete, true, "Round 70 major 1：空成员集合保留不完整标记");
  t.eq(e.foldedSeqs?.includes(50), true, "排除证据记录 50");
};

tests["Round 70 major 2：不完整证据零计划余额不删缺口（保留未核实余额）"] = (t) => {
  // 缺口 [10,100]x3 成员 [10]（不完整证据）。计划段 [10,30]x3 扣到 0、已知成员全被覆盖：
  // 修复前 events<=0 且 remainingPending 空 ⇒ 整条缺口被删，[31,100] 未核实余额丢失。
  const next = { offlineUncoveredHead: { from: 10, end: 100, events: 3, pendingSeqs: [10], pendingIncomplete: true } };
  advanceGap(next, "offlineUncoveredHead", [{ start: 10, end: 30, events: 3 }], false);
  const head = next.offlineUncoveredHead;
  t.ok(head !== undefined, "不完整证据 + 计划余额 0 ⇒ 保留缺口");
  t.ok(head.events >= 1, "未核实余额下限 1");
  t.eq(head.pendingIncomplete, true, "不完整标记保留");
  t.eq(head.pendingSeqs, undefined, "空成员集删 pendingSeqs");
  // 下一轮：标记在场 ⇒ resuming 跳跃被禁（未列出成员 30/90 必须保留责任）。
  advanceGap(next, "offlineUncoveredHead", [{ start: 60, end: 70, events: 2 }], false);
  t.ok(next.offlineUncoveredHead !== undefined, "跳跃被禁 ⇒ 缺口保留");
  t.eq(next.offlineUncoveredHead.from, 31, "游标不得跳到 71");
};

tests["Round 70 major 1：无成员列表的不完整标记全链传播"] = (t) => {
  const g = {
    foldMarks: [{ seqStart: 0, seqEnd: 100, shadowedTokens: 1000 }],
    nodes: { n: { seq: 100 } },
    closeout: { partial: true, offlineUncoveredHead: { from: 10, end: 100, events: 2, pendingIncomplete: true } },
  };
  const debt = debtOfGraph(g);
  t.eq(debt.gap?.pendingIncomplete, true, "debtOfGraph 无成员也传标记");
  const plan = closeoutTargets(debt, g.closeout);
  t.eq(plan.targets[0]?.pendingIncomplete, true, "closeoutTargets 无成员也传标记");
};

tests["Round 71 major：无成员的合并/重建路径保留不完整标记"] = (t) => {
  // 场景（审查者）：advanceGap 已产出 {from:31,end:100,events:1,pendingIncomplete:true}（成员空）。
  // partPending 路径：redo [20,40] 与该普通缺口合并出 normalParts——成员空但标记必须随行，
  // 否则下一轮 [31,40]x1 就能把余额扣到零删掉整条缺口，[41,100] 失去普通补折责任。
  const g = {
    foldMarks: [{ seqStart: 0, seqEnd: 100, shadowedTokens: 1000 }],
    nodes: { n: { seq: 100 } },
    closeout: {
      partial: true,
      offlineUncoveredHead: { from: 31, end: 100, events: 1, pendingIncomplete: true },
      redoRanges: [{ from: 20, end: 40, events: 2 }],
    },
  };
  const debt = debtOfGraph(g);
  const plan = closeoutTargets(debt, g.closeout);
  const mixed = plan.targets.find((target) => Array.isArray(target.normalParts));
  t.ok(mixed !== undefined, "普通缺口与 redo 合并出混合目标");
  t.eq(mixed.pendingIncomplete, true, "合并目标携带标记");
  const part = mixed.normalParts?.find((p) => Number(p.from) === 31);
  t.ok(part !== undefined, "无成员普通缺口进入 normalParts");
  t.eq(part.pendingIncomplete, true, "Round 71 major：成员空但标记随行");

  // attachPending 路径：被跳过的早期目标重建回头槽——标记不得在重建中丢失。
  const next = {};
  retainOfflineTargets(next, [{ from: 31, end: 100, events: 1, pendingIncomplete: true }], 0, 200);
  t.eq(next.offlineUncoveredHead?.pendingIncomplete, true, "attachPending 重建保留标记");
  t.eq(next.offlineUncoveredHead?.from, 31, "重建保留缺口起点");
};

tests["Round 72 minor 1：无 foldedSeqs 的目标也过滤 redo 区间内的 pendingSeqs"] = (t) => {
  // 普通缺口 [10,50] 成员 [10,30,50]（无 foldedSeqs）+ redo seqs [30]：
  // 修复前 foldedSeqs 过滤的 continue 跳过整个循环体 ⇒ 成员 30 留在普通证据里（违反契约）。
  const g = {
    foldMarks: [{ seqStart: 0, seqEnd: 100, shadowedTokens: 1000 }],
    nodes: { n: { seq: 100 } },
    closeout: {
      partial: true,
      offlineUncoveredHead: { from: 10, end: 50, events: 41, pendingSeqs: [10, 30, 50] },
      redoRanges: [{ from: 30, end: 30, events: 1, seqs: [30] }],
    },
  };
  const debt = debtOfGraph(g);
  const plan = closeoutTargets(debt, g.closeout);
  const merged = plan.targets[0];
  t.eq(merged.pendingSeqs, [10, 50], "redo 成员 30 从普通缺口证据中剥离");
};

tests["Round 72 minor 3：两段联合完整覆盖缺口 ⇒ 结清"] = (t) => {
  // 缺口 [50,80]x31，段 [1,60]+[61,120] 都完整提交：逐段「包含缺口/落在缺口内」检查都拒收
  // （两段各越出缺口一侧边界）⇒ 修复前缺口保留全部余额，下轮把已折内容重送模型。
  const base = { offlineUncoveredTail: { from: 50, end: 80, events: 31 } };
  const out = applyCloseoutOutcome(base, {
    tier: "chunked", folded: 2, chunks: 2,
    covered: [
      { start: 1, end: 60, events: 60 },
      { start: 61, end: 120, events: 60 },
    ],
  });
  t.eq(out.offlineUncoveredTail, undefined, "联合覆盖 ⇒ 缺口结清");
};

tests["Round 73 major 1：未确认成员 redo 余额用坐标跨度（非计划事件数）"] = (t) => {
  // 截断段 [10,40] 计划事件数 3：subtractRedoCuts 按实发消息扣减，预算可跳过中间工具消息
  // ⇒ 计划余额先归零不证明区间成员完成。余额必须 = 坐标跨度 31，完整日志确认前保持责任。
  const out = applyCloseoutOutcome({}, {
    tier: "chunked", folded: 1, chunks: 1,
    covered: [{ start: 10, end: 40, events: 3, truncated: true }],
  });
  const redo = out.redoRanges?.[0];
  t.ok(redo !== undefined, "截断段登记重做责任");
  t.eq(redo.membersUnconfirmed, true, "无 seqs ⇒ 成员未确认");
  t.eq(redo.events, 31, "余额 = 坐标跨度 31（非计划事件数 3）");
};

tests["Round 73 major 2：额外槽余额以未覆盖成员数为下限"] = async (t) => {
  // events 1（稀疏合并可产生偏小余额），成员 [10,50,100] 未折。本轮折入 10：
  // 修复前 remain = 1-1 = 0 ⇒ 删条目，成员 50/100 失去责任；修复后 remain = max(0, 0, 2) = 2。
  const g = { foldMarks: [], closeout: { source: "archive", folded: 0,
    offlineUncoveredExtra: [{ from: 10, end: 100, events: 1, pendingSeqs: [10, 50, 100] }] } };
  applyOfflineFoldToGraph(g, {
    chunks: [{ start: 10, end: 10, text: "## 目标\n- x", quality: { constraintRecall: 1 }, repaired: 0, model: "m1", ms: 10, usage: null }],
    coveredStart: 10, coveredEnd: 10, coveredSeqs: [10], uncoveredHead: 0, uncoveredTail: 0,
  }, { rangeStart: 10, rangeEnd: 100, now: 1 });
  const raw = g.closeout.offlineUncoveredExtra;
  const e = Array.isArray(raw) ? raw[0] : raw;
  t.ok(e !== undefined, "未覆盖成员 50/100 ⇒ 条目保留");
  t.ok(e.events >= 2, "余额以未覆盖成员数为下限");
  t.eq(e.pendingSeqs, [50, 100], "未覆盖成员证据保留");
};

tests["Round 74 major 1：不完整证据计数归零不删额外槽条目"] = async (t) => {
  // 已知成员 [10,50] 全部折入、计数余额 2 归零：未列出的未知成员（pendingIncomplete）仍可能存在，
  // 修复前按计数归零删除条目 ⇒ 未发送的工具消息失去恢复责任；修复后保留最小未验证余额，
  // 由完整成员证据或覆盖捷径在后续轮次结清。
  const g = { foldMarks: [], closeout: { source: "archive", folded: 0,
    offlineUncoveredExtra: [{ from: 10, end: 100, events: 2, pendingSeqs: [10, 50], pendingIncomplete: true }] } };
  applyOfflineFoldToGraph(g, {
    chunks: [{ start: 10, end: 50, text: "## 目标\n- x", quality: { constraintRecall: 1 }, repaired: 0, model: "m1", ms: 10, usage: null }],
    coveredStart: 10, coveredEnd: 50, coveredSeqs: [10, 50], uncoveredHead: 0, uncoveredTail: 0,
  }, { rangeStart: 10, rangeEnd: 100, now: 1 });
  const raw = g.closeout.offlineUncoveredExtra;
  const e = Array.isArray(raw) ? raw[0] : raw;
  t.ok(e !== undefined, "不完整证据 + 计数归零 ⇒ 条目保留");
  t.ok(e.events >= 1, "未知成员的最小未验证余额");
  t.eq(e.pendingSeqs, undefined, "空成员集删 pendingSeqs");
  t.eq(e.pendingIncomplete, true, "不完整标记保留（未知成员仍可能存在）");
  t.eq(e.foldedSeqs?.includes(10) && e.foldedSeqs?.includes(50), true, "已折成员记录在排除证据");
};

tests["Round 76 minor 3：收窄写回把完整段覆盖的成员记入 foldedSeqs"] = (t) => {
  // 缺口 [10,100] 成员 [10,50,100]。段 [10,10]x1 截断 + [60,60]x1 + [100,100]x1 完整：
  // 修复前写回只保留剩余 pendingSeqs，不记录已折的 100 ⇒ 下轮离线补折把 100 重送模型
  //（离线采集只用 foldedSeqs 排除，pendingSeqs 不是白名单）。
  const base = { offlineUncoveredHead: { from: 10, end: 100, events: 3, pendingSeqs: [10, 50, 100] } };
  const out = applyCloseoutOutcome(base, {
    tier: "chunked", folded: 3, chunks: 3,
    covered: [
      { start: 10, end: 10, events: 1, truncated: true },
      { start: 60, end: 60, events: 1 },
      { start: 100, end: 100, events: 1 },
    ],
  });
  const head = out.offlineUncoveredHead;
  t.ok(head !== undefined, "截断段保留缺口");
  t.eq(head.from, 50, "游标推进到第一个未覆盖成员");
  t.eq(head.pendingSeqs, [50], "剩余未折成员 50");
  t.ok(Array.isArray(head.foldedSeqs) && head.foldedSeqs.includes(100), "完整段覆盖的成员 100 记入排除证据");
  t.ok(!head.foldedSeqs?.includes(10), "截断段成员 10 归 redoRanges，不入排除集");
};

tests["Round 78 major 2：切割 redo 区间时 foldedSeqs 只保留在片段范围内"] = (t) => {
  // 旧 redo [1,100] foldedSeqs [30]：完整段 [1,60] 扣减后只剩右片段 [61,100]，
  // 越界的 30 不得再进入排除集（否则新截断段重新承担 30 时会被误排除）。
  const res = applyCloseoutOutcome(
    { redoRanges: [{ from: 1, end: 100, events: 100, foldedSeqs: [30] }] },
    { tier: "chunked", folded: 1, chunks: 1, covered: [{ start: 1, end: 60, events: 60 }], remaining: [] },
    null, 1000,
  );
  const frag = res.redoRanges?.find((r) => Number(r.from) === 61);
  t.ok(frag !== undefined, "完整段 [1,60] 扣减后保留右片段 [61,100]");
  t.eq(frag.foldedSeqs, undefined, "越界 foldedSeqs 30 不随片段保留");

  // 截断段 [1,60] 走 cutRedoByCoordinates：带 seqs 的旧 redo [1,100]（seqs [10,50,90]）
  // 被切成右片段 [61,100]（seqs [90]）；foldedSeqs [30] 越界，必须丢弃。
  const res2 = applyCloseoutOutcome(
    { redoRanges: [{ from: 1, end: 100, events: 3, seqs: [10, 50, 90], foldedSeqs: [30] }] },
    { tier: "chunked", folded: 1, chunks: 1, covered: [{ start: 1, end: 60, events: 60, truncated: true }], remaining: [] },
    null, 1000,
  );
  const right = res2.redoRanges?.find((r) => Number(r.from) === 61);
  t.ok(right !== undefined, "截断切割保留右片段 [61,100]");
  t.eq(right.seqs, [90], "右片段保留范围内 seqs");
  t.eq(right.foldedSeqs, undefined, "越界 foldedSeqs 30 不随右片段保留");
};
