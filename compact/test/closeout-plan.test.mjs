/**
 * closeout-plan.test.mjs —— 分段收尾的计划（C520）
 *
 * 由来：C519 让「离线补折留下的前段缺口」计入欠账，但**计划**还是按尾巴算的 ——
 * 缺口型会话 `tail=0` ⇒ `closeoutExceedsLimit` 返回 null ⇒ 0 段 ⇒ 永远补不了
 * （真机 session-00b50089：尾巴 0 事件、缺口 1,043k tok、**0 段**）。
 */
import { planChunkedCloseout, closeoutExceedsLimit, applyCloseoutOutcome, retainOfflineTargets, advanceGap, closeoutTargets } from "../src/rooms/closeout-plan.mjs";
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

tests["retainOfflineTargets 纯 redo 目标跳过后槽位留空，第三个显式目标不被丢弃"] = (t) => {
  // 第十七轮要防的数据丢失（第三个显式目标被丢弃）如今由责任分离保证：写回层把截断重做只登记进
  // redoRanges（offline-fold 不再借用缺口槽），closeoutTargets 给纯 redo 目标打 pureRedo 来源标记，
  // 本函数跳过它、不占用槽位——两个显式缺口分别落进头/尾槽，无需再驱逐任何槽。
  const next = { redoRanges: [{ from: 1, end: 10, events: 10 }] };
  const targets = [
    { from: 1, end: 10, events: 10, pureRedo: true },
    { from: 20, end: 30, events: 11, pureRedo: false },
    { from: 40, end: 50, events: 11, pureRedo: false },
  ];
  retainOfflineTargets(next, targets, 10);
  const kept = [next.offlineUncoveredHead, next.offlineUncoveredTail].filter(Boolean);
  const spans = kept.map((g) => `${g.from}-${g.end}`).sort();
  t.eq(spans, ["20-30", "40-50"], "两个显式缺口都保留（纯 redo 目标未占槽）");
  t.eq(next.partial, true, "有保留目标时 partial");
};

tests["retainOfflineTargets 部分覆盖的重做槽不驱逐（未覆盖部分仍是欠账）"] = (t) => {
  // 尾槽 [2,30] 只被重做 [5,10] 部分覆盖：未覆盖的 [2,4]/[11,30] 仍是欠账，不得驱逐。
  const next = {
    offlineUncoveredTail: { from: 2, end: 30, events: 20 },
    redoRanges: [{ from: 5, end: 10, events: 6 }],
  };
  retainOfflineTargets(next, [{ from: 40, end: 50, events: 11 }], 10);
  const kept = [next.offlineUncoveredHead, next.offlineUncoveredTail].filter(Boolean);
  const spans = kept.map((g) => `${g.from}-${g.end}`);
  t.eq(spans.includes("2-30"), true, "部分覆盖的尾槽 [2,30] 保留未驱逐（未覆盖部分仍是欠账）");
  t.eq(spans.includes("40-50"), true, "新目标 [40,50] 也进入另一槽");
};

tests["retainOfflineTargets 稀疏重做不驱逐普通缺口（端点包络不等于 seqs 承接）"] = (t) => {
  // 稀疏重做 {from:1,end:100,events:2,seqs:[1,100]} 只承接坐标 1 和 100；普通缺口含消息 49、50。
  // 端点包络虽覆盖 [49,50]，但重做 seqs 不含它们，而自动补折忽略 redo ⇒ 不得驱逐，否则 49、50
  // 永久退出自动恢复（镜像 PR #40 第十八轮 minor + 未证实意见）。
  const next = {
    offlineUncoveredTail: { from: 49, end: 50, events: 2 },
    redoRanges: [{ from: 1, end: 100, events: 2, seqs: [1, 100] }],
  };
  retainOfflineTargets(next, [], 0);
  t.eq(next.offlineUncoveredTail?.from, 49, "稀疏重做端点包络不驱逐普通缺口");
  t.eq(next.offlineUncoveredTail?.end, 50, "普通缺口完整保留");
  t.eq(next.offlineUncoveredTail?.events, 2, "事件数不变");
};

tests["retainOfflineTargets 真实缺口槽不被重做删除（稠密重做也不行）"] = (t) => {
  // 第二十二轮 major：写回刚登记的未核实尾缺口 [2,10] 不得因稠密重做 [1,10] 包住它而被删除——
  // 稠密重做只是手动重做责任，不是日志核验证据；自动补折忽略 redo，删除后该尾部永久退出自动恢复。
  const next = {
    offlineUncoveredTail: { from: 2, end: 10, events: 9 },
    redoRanges: [{ from: 1, end: 10, events: 10 }],
  };
  retainOfflineTargets(next, [{ from: 1, end: 10, events: 10, pureRedo: true }], 10);
  t.eq(next.offlineUncoveredTail?.from, 2, "真实尾缺口保留");
  t.eq(next.offlineUncoveredTail?.end, 10, "真实尾缺口完整保留");
  t.eq(next.offlineUncoveredTail?.events, 9, "事件数不变");
};

tests["retainOfflineTargets 保留扫描跳过的早期缺口（foldStart 之前的目标本次没折）"] = (t) => {
  // 扫描跳过 redo [1,10] 与头缺口 [20,30]（无输入），改折尾段 [100,110]。写回时 foldStart=100，
  // 头缺口 [20,30] 早于 foldStart、本次没折，必须独立保留回头缺口槽，不得因 end ≤ coveredEnd
  // 被当作已覆盖跳过（镜像 PR #40 第十九轮 Major：被跳过的普通头缺口就此退出自动恢复）。
  const next = {
    offlineUncoveredTail: { from: 100, end: 110, events: 11 },
    redoRanges: [{ from: 1, end: 10, events: 2 }],
  };
  const targets = [
    { from: 1, end: 10, events: 2, pureRedo: true },
    { from: 20, end: 30, events: 11, pureRedo: false },
    { from: 100, end: 110, events: 11, pureRedo: false },
  ];
  retainOfflineTargets(next, targets, 110, 100);
  t.eq(next.offlineUncoveredHead?.from, 20, "被跳过的头缺口 [20,30] 保留回头槽");
  t.eq(next.offlineUncoveredHead?.end, 30, "头缺口终点不变");
  t.eq(next.offlineUncoveredHead?.events, 11, "头缺口事件数不变");
  t.eq(next.offlineUncoveredTail?.from, 100, "本次折掉的尾段保持不变");
};

tests["retainOfflineTargets foldStart 缺省为 0 时行为不变（向后兼容）"] = (t) => {
  // 不传 foldStart（旧调用点）时不得触发新的早期保留分支，沿用 accountedEnd 跳过逻辑。
  const next = { offlineUncoveredTail: { from: 50, end: 60, events: 5 } };
  retainOfflineTargets(next, [{ from: 20, end: 30, events: 4 }], 60);
  t.eq(next.offlineUncoveredHead, undefined, "缺省 foldStart=0 时早目标仍按旧逻辑跳过");
};

tests["advanceGap resuming 尾段不当前缀：触及缺口终点的段保留未覆盖前缀"] = (t) => {
  // 镜像 PR #39 第十九轮 Arch Major：离线写回给头缺口打 resuming；下一轮只提交缺口**末端**的段
  // （chunk.start > from 且 chunk.end >= end）。仅凭 resuming 当前缀扣会让 cursor 越过终点、在仍有
  // 余额时删掉整条缺口，早于该段起点的消息既没折也没移交重做。修复后尾段走后端扣减，
  // 保留 [from, chunk.start-1] 的未覆盖前缀。
  const next = { offlineUncoveredHead: { from: 1, end: 100, events: 10, resuming: true } };
  advanceGap(next, "offlineUncoveredHead", [{ start: 50, end: 100, events: 5 }], false);
  const gap = next.offlineUncoveredHead;
  t.eq(gap?.from, 1, "前缀起点不变");
  t.eq(gap?.end, 49, "尾段 [50,100] 走后端扣减，保留未覆盖前缀 [1,49]");
  t.eq(gap?.events, 5, "剩余事件数 = 10 - 5（不得在仍有余额时删缺口）");
};

tests["advanceGap resuming 续段未触及终点仍当前缀（第十六轮稀疏合法分段不回退）"] = (t) => {
  // 稀疏缺口 [1,100] events:10，上一轮分段后 from 停在 30；本轮首段 [31,60] events:4 未触及终点，
  // 靠 resuming 继续当前缀扣（第十六轮 r3-00 语义），cursor 推进到 61。
  const next = { offlineUncoveredHead: { from: 30, end: 100, events: 10, resuming: true } };
  advanceGap(next, "offlineUncoveredHead", [{ start: 31, end: 60, events: 4 }], false);
  const gap = next.offlineUncoveredHead;
  t.eq(gap?.from, 61, "续段未触及终点，resuming 仍当前缀，cursor 推进到 61");
  t.eq(gap?.events, 6, "剩余事件数 = 10 - 4");
};

tests["advanceGap 缺事件数时不按坐标跨度核销稀疏额外槽（部分覆盖保留消息责任）"] = (t) => {
  // 镜像 PR #39 CLI 审查发现 2：引擎单段收尾（engine.mjs:2953）传入的 covered 只有起止坐标、
  // 没有 events。稀疏额外槽条目 {from:10,end:100,events:3}（消息在 10/50/100）被 [10,50] 部分
  // 覆盖时，前缀分支（chunk.start<=cursor）按坐标跨度 41 扣减 ⇒ min(41,3)=3 清空整条，消息 100
  // 失去折入责任。无事件数证据的稀疏条目必须保留（与尾分支稀疏守卫一致），交给有逐坐标证据的
  // 离线/收窄路径结算。
  const next = { offlineUncoveredExtra: [{ from: 10, end: 100, events: 3 }] };
  advanceGap(next, "offlineUncoveredExtra", [{ start: 10, end: 50 }], false);
  const e = next.offlineUncoveredExtra;
  const entry = Array.isArray(e) ? e[0] : e;
  t.ok(entry !== undefined, "无事件数的部分覆盖不得按跨度误删稀疏额外槽条目");
  t.eq(entry?.events, 3, "余额保留（消息 100 仍欠，无逐坐标证据不扣减）");
};

tests["advanceGap 完整包含缺口的无事件成功段整体核销稀疏额外槽"] = (t) => {
  // CodeRabbit 第三十八轮（closeout-plan.mjs:505）：Finding 2 的稀疏守卫曾太保守——完整包含缺口
  // （chunk.start<=from && chunk.end>=originalEnd）的无事件成功段已折过缺口内全部坐标，应整体结清。
  const next = { offlineUncoveredExtra: [{ from: 10, end: 100, events: 3 }] };
  advanceGap(next, "offlineUncoveredExtra", [{ start: 10, end: 100 }], false);
  t.ok(next.offlineUncoveredExtra === undefined, "完整包含的无事件段整体核销稀疏缺口");
};

tests["advanceGap 前缀推进保留额外槽 foldedSeqs（不丢已折坐标证据）"] = (t) => {
  // CodeRabbit 第三十八轮（closeout-plan.mjs:535，镜像 CLI 审查 Finding 1）：稀疏额外槽带 foldedSeqs，
  // 在线前缀推进后重建条目必须保留 foldedSeqs，否则下一轮离线补折不再排除已折消息、重复送模型。
  const next = { offlineUncoveredExtra: [{ from: 10, end: 100, events: 3, foldedSeqs: [10, 50] }] };
  // 带 events 的覆盖段触发前缀推进（重建分支），foldedSeqs 必须保留。
  advanceGap(next, "offlineUncoveredExtra", [{ start: 10, end: 50, events: 2 }], false);
  const e = next.offlineUncoveredExtra;
  const entry = Array.isArray(e) ? e[0] : e;
  t.ok(entry !== undefined, "部分覆盖（带 events）推进后条目保留");
  t.ok(Array.isArray(entry?.foldedSeqs) && entry.foldedSeqs.includes(10) && entry.foldedSeqs.includes(50),
    "重建条目保留 foldedSeqs 已折坐标");
};

tests["retainOfflineTargets 稀疏 redo 端点包络不吞掉普通缺口 [49,90]"] = (t) => {
  // 镜像 PR #40 第二十轮 Inline Major：普通缺口 [49,90]，稀疏 redo {from:1,end:100,events:2,
  // seqs:[1,100]} 只承接坐标 1 和 100，并未承接 49..90。跳过目标不得凭端点包络吞掉它——
  // 它必须独立保留为普通恢复目标，否则补齐日志后也不会自行重建。
  const next = { redoRanges: [{ from: 1, end: 100, events: 2, seqs: [1, 100] }] };
  retainOfflineTargets(next, [{ from: 49, end: 90, events: 42, pureRedo: false }], 200, 150);
  const kept = [next.offlineUncoveredHead, next.offlineUncoveredTail].filter(Boolean);
  t.eq(kept.some((g) => Number(g.from) <= 49 && Number(g.end) >= 90), true, "普通缺口 [49,90] 保留为恢复目标，不被稀疏 redo 包络吞掉");
};

tests["retainOfflineTargets 纯 redo 目标按来源标记跳过，不占槽位"] = (t) => {
  // 对照：稠密 redo [1,10] events:10 完整覆盖目标 [1,10]，重做责任已承载，跳过成立。
  const next = { redoRanges: [{ from: 1, end: 10, events: 10 }] };
  retainOfflineTargets(next, [{ from: 1, end: 10, events: 10, pureRedo: true }], 200, 150);
  t.eq(next.offlineUncoveredHead, undefined, "稠密 redo 覆盖的目标被跳过（不重复登记为缺口）");
  t.eq(next.offlineUncoveredTail, undefined, "尾槽保持空");
};

tests["retainOfflineTargets 头槽占用时第二个不相邻早期缺口进尾槽"] = (t) => {
  // 镜像 PR #40 第二十轮 Inline Major：redo [1,10]、头缺口 [40,80]、尾缺口 [200,250]，折痕终点 300、
  // maxSeq=400，日志只在 301..400。扫描跳过前三个、折 301..400。写回清除头尾槽后保留跳过的目标：
  // [40,80] 进头槽，[200,250] 与头槽不相邻——必须用空闲尾槽保存，不得静默丢弃（此前直接 continue）。
  const next = { redoRanges: [{ from: 1, end: 10, events: 10 }] };
  const targets = [
    { from: 1, end: 10, events: 10, pureRedo: true },
    { from: 40, end: 80, events: 41, pureRedo: false },
    { from: 200, end: 250, events: 51, pureRedo: false },
  ];
  retainOfflineTargets(next, targets, 400, 301);
  t.eq(next.offlineUncoveredHead?.from, 40, "头缺口 [40,80] 进头槽");
  t.eq(next.offlineUncoveredHead?.end, 80, "头缺口终点不变");
  t.eq(next.offlineUncoveredTail?.from, 200, "第二个不相邻缺口 [200,250] 进空闲尾槽");
  t.eq(next.offlineUncoveredTail?.end, 250, "尾槽缺口终点不变");
};

tests["retainOfflineTargets 合并目标端点等于稀疏 redo 但事件数更大时不被误跳过"] = (t) => {
  // 镜像 PR #39 第二十一轮 Inline Major：普通缺口 [49,90] 与稀疏 redo {from:1,end:100,events:2}
  // 经 closeoutTargets 合并成 [1,100]，事件数因并入缺口而 > 2。端点虽与 redo 相等，但事件数更大
  // ⇒ 不是纯 redo，不得跳过——它携带未被稀疏 redo 承接的普通缺口 [49,90]，跳过即永久丢失。
  const next = { redoRanges: [{ from: 1, end: 100, events: 2, seqs: [1, 100] }] };
  retainOfflineTargets(next, [{ from: 1, end: 100, events: 42, pureRedo: false }], 200, 150);
  const kept = [next.offlineUncoveredHead, next.offlineUncoveredTail].filter(Boolean);
  t.eq(kept.some((g) => Number(g.from) <= 49 && Number(g.end) >= 90), true, "合并目标 [1,100] 未被误跳过，[49,90] 得以恢复");
};

tests["retainOfflineTargets 纯 redo 目标（来源标记 pureRedo）仍被跳过"] = (t) => {
  // 对照：目标就是那条 redo 本身（closeoutTargets 标记 pureRedo:true），重做责任已由 redoRanges
  // 承载，跳过成立。来源追踪不再靠端点/事件数反推。
  const next = { redoRanges: [{ from: 1, end: 10, events: 2 }] };
  retainOfflineTargets(next, [{ from: 1, end: 10, events: 2, pureRedo: true }], 200, 150);
  t.eq(next.offlineUncoveredHead, undefined, "纯 redo 目标被跳过");
  t.eq(next.offlineUncoveredTail, undefined, "尾槽保持空");
};

tests["closeoutTargets 来源追踪：纯 redo 目标带 pureRedo，含普通缺口的合并目标不带"] = (t) => {
  // 镜像 PR #40 第二十二轮 major 2：来源追踪而非计数反推。
  // ① 纯 redo（无普通缺口并入）：带 pureRedo:true，写回方可安全跳过（重做责任已由 redoRanges 承载）。
  const pureDebt = { gap: null, redoRanges: [{ from: 1, end: 10, events: 2 }], maxSeq: 10, lastFoldSeq: 10, tokensPerEvent: null };
  const pure = closeoutTargets(pureDebt, {}).targets.find((r) => r.from === 1 && r.end === 10);
  t.eq(pure?.pureRedo, true, "纯 redo 目标带 pureRedo:true");
  // ② 普通缺口 [10,20] 完全落入稀疏 redo [1,100] 包络内：合并目标端点与计数都可能与纯 redo 相同，
  //    但来源追踪保证合并目标**不带** pureRedo（含普通缺口责任）。写回方据此不会把它当纯 redo 跳过，
  //    [10,20] 的自动恢复责任得以保留——这正是「从合并窗口计数反推来源」做不到的。
  const mergedDebt = { gap: { from: 10, end: 20, events: 2 }, redoRanges: [{ from: 1, end: 100, events: 2, seqs: [1, 100] }], maxSeq: 100, lastFoldSeq: 100, tokensPerEvent: null };
  const merged = closeoutTargets(mergedDebt, {}).targets.find((r) => r.from === 1 && r.end === 100);
  t.eq(merged?.pureRedo, undefined, "含普通缺口的合并目标不带 pureRedo（不被误判纯 redo）");
};

tests["closeoutTargets 混合合并记录普通责任子区间 normalParts"] = (t) => {
  // 第二十二轮 minor：普通缺口 [49,90] 与稀疏 redo [1,100] 合并成 [1,100] 时，记录普通子区间，
  // 供写回方只保留未处理的普通部分，而不是把整个包络登记成普通缺口。
  const debt = { gap: { from: 49, end: 90, events: 42 }, redoRanges: [{ from: 1, end: 100, events: 2, seqs: [1, 100] }], maxSeq: 100, lastFoldSeq: 100, tokensPerEvent: null };
  const merged = closeoutTargets(debt, {}).targets.find((r) => r.from === 1 && r.end === 100);
  t.eq(merged?.pureRedo, undefined, "混合合并不带 pureRedo");
  t.eq(merged?.normalParts?.length, 1, "普通责任子区间已记录");
  t.eq(merged?.normalParts?.[0]?.from, 49, "子区间起点 = 普通缺口起点");
  t.eq(merged?.normalParts?.[0]?.end, 90, "子区间终点 = 普通缺口终点");
};

tests["closeoutTargets 混合合并序 A（redo 在前）merged 目标同时携带 seqs 与 normalParts"] = (t) => {
  // ★ CodeRabbit Round 53 (arch minor): order A - the redo starts first, so prev=redo and the merged
  //   target keeps prev.seqs. The engine's member whitelist (df89ce2) needs seqs AND normalParts to
  //   coexist on a merged target; pin the contract so a later "cleanup" can't silently drop seqs.
  const debt = { gap: { from: 49, end: 90, events: 42 }, redoRanges: [{ from: 1, end: 100, events: 2, seqs: [1, 100] }], maxSeq: 100, lastFoldSeq: 100, tokensPerEvent: null };
  const merged = closeoutTargets(debt, {}).targets.find((r) => r.from === 1 && r.end === 100);
  t.eq(JSON.stringify(merged?.seqs), "[1,100]", "order A merged target keeps the redo seqs");
  t.eq(merged?.normalParts?.length, 1, "normal responsibility recorded");
  t.eq(merged?.pureRedo, undefined, "mixed merge drops pureRedo");
};

tests["closeoutTargets 混合合并序 B（普通缺口在前）merged 目标携带 redo 侧 seqs"] = (t) => {
  // ★ CodeRabbit Round 53 (arch minor): order B - the normal gap starts before the redo, so prev=normal
  //   and range=redo. Before caf200e the merged target dropped range.seqs with the range object, so the
  //   engine's member whitelist never engaged and the redo envelope's non-member body entered the
  //   request. The merged target must carry the redo side's seqs.
  const debt = { gap: { from: 1, end: 60, events: 60 }, redoRanges: [{ from: 40, end: 80, events: 3, seqs: [41, 45, 50] }], maxSeq: 80, lastFoldSeq: 80, tokensPerEvent: null };
  const merged = closeoutTargets(debt, {}).targets.find((r) => r.from === 1 && r.end === 80);
  t.ok(merged, "merged target exists");
  t.eq(merged?.pureRedo, undefined, "mixed merge drops pureRedo");
  t.eq(JSON.stringify(merged?.seqs), "[41,45,50]", "order B carries the redo seqs onto the merged target");
  t.eq(merged?.normalParts?.length, 1, "normal responsibility recorded");
  t.eq(merged?.normalParts?.[0]?.from, 1, "normal part starts at the normal gap");
  t.eq(merged?.normalParts?.[0]?.end, 60, "normal part ends at the normal gap");
};

tests["closeoutTargets 混合合并任一侧 redo 无 seqs 时删除 seqs 回退区间采集"] = (t) => {
  // ★ CodeRabbit Round 53 (arch minor): a redo side without seqs (legacy / online-truncated record)
  //   means incomplete member evidence - drop seqs so the engine falls back to range collection,
  //   matching the both-redo branch's rule (round 45/47).
  const debt = { gap: { from: 1, end: 60, events: 60 }, redoRanges: [{ from: 40, end: 80, events: 3 }], maxSeq: 80, lastFoldSeq: 80, tokensPerEvent: null };
  const merged = closeoutTargets(debt, {}).targets.find((r) => r.from === 1 && r.end === 80);
  t.eq(merged?.seqs, undefined, "redo side without seqs -> merged target has no seqs (range collection)");
  t.eq(merged?.normalParts?.length, 1, "normal responsibility still recorded");
};

tests["retainOfflineTargets 混合目标只保留普通子区间，不登记整个包络"] = (t) => {
  // 扫描跳过混合目标 [1,100]（无输入）、改折更晚区间（foldStart=150）时，写回只保留普通子区间
  // [49,90]——重做部分已由 redoRanges 承载，登记整包络会让自动补折白折重做内容（额外费用）。
  const next = {};
  retainOfflineTargets(next, [{ from: 1, end: 100, events: 42, normalParts: [{ from: 49, end: 90, events: 42 }] }], 200, 150);
  t.eq(next.offlineUncoveredHead?.from, 49, "只保留普通子区间起点");
  t.eq(next.offlineUncoveredHead?.end, 90, "只保留普通子区间终点");
  t.eq(next.offlineUncoveredTail, undefined, "包络 [1,100] 未被登记");
};

tests["retainOfflineTargets 头尾都占用时第三个早期缺口进第三槽位，不静默丢弃"] = (t) => {
  // 镜像 PR #40 第二十四轮 Major：写回先写入本轮尾槽剩余，retain 再处理两个早期普通缺口——
  // 第一个进头槽，第二个与头槽不相邻且尾槽已占用。该缺口早于本轮窗口起点，lastFoldSeq 不早于
  // 窗口终点，下一轮不会再推导出它；丢弃即永久退出自动恢复。必须落入第三槽位。
  const next = { offlineUncoveredTail: { from: 300, end: 340, events: 41 } };
  const targets = [
    { from: 40, end: 80, events: 41, pureRedo: false },
    { from: 150, end: 190, events: 41, pureRedo: false },
  ];
  retainOfflineTargets(next, targets, 400, 301);
  t.eq(next.offlineUncoveredHead?.from, 40, "第一个早期缺口进头槽");
  t.eq(next.offlineUncoveredExtra?.[0]?.from, 150, "第二个不相邻早期缺口进第三槽位（不丢弃）");
  t.eq(next.offlineUncoveredExtra?.[0]?.end, 190, "第三槽位缺口终点不变");
  t.eq(next.offlineUncoveredExtra?.[0]?.events, 41, "第三槽位缺口事件数不变");
  t.eq(next.partial, true, "有保留目标时 partial");
};

tests["retainOfflineTargets 四个早期缺口饱和三槽后仍全部保留（多段列表）"] = (t) => {
  // 镜像 PR #40 第二十五轮：第三槽位为多段列表——头/尾槽占用后再来三个不相邻早期缺口，
  // 全部进入列表，不静默丢弃；相邻段就地合并。
  const next = { offlineUncoveredTail: { from: 300, end: 340, events: 41 } };
  const targets = [
    { from: 40, end: 80, events: 41, pureRedo: false },
    { from: 150, end: 190, events: 41, pureRedo: false },
    { from: 200, end: 240, events: 41, pureRedo: false },
    { from: 250, end: 260, events: 11, pureRedo: false },
  ];
  retainOfflineTargets(next, targets, 400, 301);
  t.eq(next.offlineUncoveredHead?.from, 40, "第一个进头槽");
  t.eq(next.offlineUncoveredExtra?.length, 3, "其余三个进入多段列表");
  t.eq(next.offlineUncoveredExtra?.[0]?.from, 150, "列表第 1 段起点");
  t.eq(next.offlineUncoveredExtra?.[1]?.from, 200, "列表第 2 段起点");
  t.eq(next.offlineUncoveredExtra?.[2]?.from, 250, "与第 2 段相邻的第 4 个缺口并入为一段");
  t.eq(next.offlineUncoveredExtra?.[2]?.end, 260, "合并段终点");
};

tests["closeoutTargets 第三槽位缺口进入目标并集"] = (t) => {
  // 第三槽位的独立普通缺口必须显式列出为目标，否则后续轮次无法折掉它。
  const debt = { gap: { from: 40, end: 80, events: 41 }, redoRanges: [], maxSeq: 400, lastFoldSeq: 300, tokensPerEvent: null };
  const targets = closeoutTargets(debt, { offlineUncoveredExtra: [{ from: 150, end: 190, events: 41 }] }).targets;
  t.eq(targets.some((r) => r.from === 150 && r.end === 190), true, "第三槽位缺口 [150,190] 进入目标");
};

tests["closeoutTargets 派生尾目标继承尾槽 foldedSeqs（第三十九轮 #7）"] = (t) => {
  // CodeRabbit 第三十九轮（#7）：尾槽继承额外槽转移来的 foldedSeqs 后，目标生成必须携带——
  // 引擎以 target.foldedSeqs 作 excludeSeqs 排除已折消息。无头缺口时派生尾（图末端尾段）
  // 是尾缺口的主要承载者。
  const debt = { gap: null, redoRanges: [], maxSeq: 100, lastFoldSeq: 40, tokensPerEvent: null };
  const closeout = { offlineUncoveredTail: { from: 51, end: 60, events: 1, foldedSeqs: [50] } };
  const targets = closeoutTargets(debt, closeout).targets;
  const derived = targets.find((r) => r.derivedTail === true);
  t.ok(derived !== undefined, "派生尾目标存在");
  t.ok(Array.isArray(derived?.foldedSeqs), "派生尾目标继承尾槽 foldedSeqs");
  t.eq(derived?.foldedSeqs?.includes(50), true, "继承已折消息 50");
};

tests["applyCloseoutOutcome 老缺口缺显式终点仍按 from+events 推进"] = (t) => {
  // 镜像 PR #40 第二十五轮：老记录 {from:1,events:200}（无 end/to）。gapCovered 与排除块沿用
  // advanceGap 的兼容规则推导终点，成功提交 [1,20] 后缺口推进到 {from:21,...}，不原样保留。
  const next = { offlineUncoveredHead: { from: 1, events: 200 } };
  const out = applyCloseoutOutcome(next, {
    tier: "chunked", folded: 1, chunks: 1, remaining: [],
    covered: [{ start: 1, end: 20, events: 20 }],
  }, null, 1000);
  t.eq(out.offlineUncoveredHead?.from, 21, "游标推进到已提交段之后");
  t.eq(out.offlineUncoveredHead?.events, 180, "剩余事件数 = 200 - 20");
  t.eq(out.offlineUncoveredHead?.end, 200, "推导终点保留");
};

tests["retainOfflineTargets 后方第三个不相邻缺口进多段列表（derivedTail 照旧丢弃）"] = (t) => {
  // 镜像 PR #40 第二十六轮 Major：写回清空额外槽后，后方目标仍受两槽限制——[100,150]、
  // [200,250] 占头尾槽，显式缺口 [300,350] 此前被静默丢弃且不再推导。derivedTail（图末端
  // 推导的尾债）下一轮仍从 tailThrough+1 重建，照旧丢弃；显式缺口进多段列表保留。
  const next = {};
  const targets = [
    { from: 100, end: 150, events: 51, pureRedo: false },
    { from: 200, end: 250, events: 51, pureRedo: false },
    { from: 300, end: 350, events: 51, pureRedo: false },
  ];
  retainOfflineTargets(next, targets, 60);
  t.eq(next.offlineUncoveredHead?.from, 100, "第一个进头槽");
  t.eq(next.offlineUncoveredTail?.from, 200, "第二个进尾槽");
  t.eq(next.offlineUncoveredExtra?.[0]?.from, 300, "显式缺口进多段列表（不丢弃）");
  t.eq(next.offlineUncoveredExtra?.[0]?.end, 350, "多段列表缺口终点不变");
  const next2 = {};
  const targets2 = [
    { from: 100, end: 150, events: 51, pureRedo: false },
    { from: 200, end: 250, events: 51, pureRedo: false },
    { from: 301, end: 400, events: 100, pureRedo: false, derivedTail: true },
  ];
  retainOfflineTargets(next2, targets2, 60);
  t.eq(next2.offlineUncoveredExtra, undefined, "derivedTail 饱和时照旧丢弃（下轮重建）");
  t.eq(next2.offlineUncoveredTail?.end, 250, "尾槽保持第二段");
};

tests["retainOfflineTargets 目标已被额外槽记录时跳过（不双份记账）"] = (t) => {
  // 镜像 PR #40 第二十七轮：写回保留窗口外额外槽条目后，retain 对精确同区间目标跳过登记。
  const next = { offlineUncoveredExtra: [{ from: 200, end: 250, events: 51 }] };
  retainOfflineTargets(next, [{ from: 200, end: 250, events: 51, pureRedo: false }], 100);
  t.eq(next.offlineUncoveredExtra?.length, 1, "额外槽不重复登记");
  t.eq(next.offlineUncoveredTail, undefined, "不进尾槽");
  t.eq(next.offlineUncoveredHead, undefined, "不进头槽");
  t.eq(next.partial, true, "跳过重复登记仍保住 partial（欠账存在，完成状态不得相反）");
};

tests["applyCloseoutOutcome 历史头缺口缺起点按 1 推进"] = (t) => {
  // 镜像 PR #40 第二十七轮：{events:100}（无 from/end）沿用 advanceGap 的头缺口默认起点 1。
  const next = { offlineUncoveredHead: { events: 100 } };
  const out = applyCloseoutOutcome(next, {
    tier: "chunked", folded: 1, chunks: 1, remaining: [],
    covered: [{ start: 1, end: 10, events: 10 }],
  }, null, 1000);
  t.eq(out.offlineUncoveredHead?.from, 11, "游标推进到已提交段之后（起点默认 1）");
  t.eq(out.offlineUncoveredHead?.events, 90, "剩余事件数 = 100 - 10");
};
