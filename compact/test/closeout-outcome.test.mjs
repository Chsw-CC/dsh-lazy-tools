/**
 * closeout-outcome.test.mjs —— 归档收尾「折了没有」必须落账（C466）
 *
 * 由来（2026-11-03 真机验证单）：两次归档都记下了 `closeout`（source=archive、尾巴 7706 / 1069 事件），
 * 但 `foldMarks` 是 0、会话日志里只有 `compaction/start` 没有 `end`，另一次是上游 **400**。
 * ⇒ 验证单要回答的问题（"尾巴压了没有"）在图上看不出来，只能人去翻日志。三种结局都要留痕。
 */
import { applyCloseoutOutcome } from "../src/rooms/closeout-plan.mjs";

export const tests = {};

tests["C466 折成功：分段折了几段要记下（不分段就是 1）"] = (t) => {
  const chunked = applyCloseoutOutcome({ source: "archive" }, { tier: "chunked", folded: 2, chunks: 3 }, null, 1000);
  t.eq(chunked.foldAttempted, true, "标记尝试过");
  t.eq(chunked.folded, 2, "折了 2 段");
  t.eq(chunked.chunkedChunks, 3, "总段数");
  t.eq(chunked.foldAt, 1000, "记录时刻");
  t.eq(chunked.source, "archive", "原有字段不许丢");
  const single = applyCloseoutOutcome({}, { tier: "single" }, null);
  t.eq(single.folded, 1, "不分段 = 1");
};

tests["C466 没东西可折 与 折失败 必须分开（这两种在运维上的含义完全相反）"] = (t) => {
  const nothing = applyCloseoutOutcome({}, null, null);
  t.eq(nothing.folded, 0, "没折");
  t.eq(nothing.foldNote, "nothing-to-fold", "说清是'没东西可折'");
  t.eq(nothing.foldError, undefined, "不是错误");
  const failed = applyCloseoutOutcome({}, null, new Error("400: upstream rejected"));
  t.eq(failed.folded, 0, "失败也是 0");
  t.includes(failed.foldError ?? "", "400", "错误文本留在图上 —— doctor 直接显示，不用翻日志");
  t.eq(failed.foldNote, undefined, "失败不许被打成'没东西可折'");
};

tests["C466 错误文本要截断（别让一整段 HTML 错误页把图撑爆）"] = (t) => {
  const long = applyCloseoutOutcome({}, null, new Error("x".repeat(5000)));
  t.eq((long.foldError ?? "").length <= 300, true, "最多 300 字符");
  // 字符串错误（不是 Error 实例）也要能处理
  const str = applyCloseoutOutcome({}, null, "boom");
  t.includes(str.foldError ?? "", "boom", "字符串错误照样记");
  // 老 closeout 没有 foldAttempted 时不许被当成已折过
  const legacy = applyCloseoutOutcome({ at: 1, eventsSinceLastFold: 7706, folds: 0, source: "archive" }, { tier: "chunked", folded: 1, chunks: 1 }, null);
  t.eq(legacy.foldAttempted, true, "补齐标记");
  t.eq(legacy.eventsSinceLastFold, 7706, "原有尾巴数保留（验证单要对账这个数）");
};

tests["C474 「没折」必须带原因：foldNote 要能区分'没内容'与'拿不到区间/超时'"] = (t) => {
  const noContent = applyCloseoutOutcome({ source: "archive" }, { tier: "single", skipped: "below-min-tokens" }, null);
  t.eq(noContent.folded, 0, "没折");
  t.includes(noContent.foldNote ?? "", "below-min-tokens", "原因要写进 closeout，而不是一句笼统的 nothing-to-fold");
  const timeout = applyCloseoutOutcome({}, { tier: "single", skipped: "timeout" }, null);
  t.includes(timeout.foldNote ?? "", "timeout", "超时也要单独能看出来");
  // 老行为（没有 skipped 字段）仍然是 nothing-to-fold
  const legacy = applyCloseoutOutcome({}, null, null);
  t.eq(legacy.foldNote, "nothing-to-fold", "没有原因时保持旧文案");
};

tests["C479 分段收尾没折完也要留原因（真机 c460d468：0/2 段、无任何原因）"] = (t) => {
  const partial = applyCloseoutOutcome({ source: "archive" }, { tier: "chunked", folded: 0, chunks: 2, stopped: "deadline", error: null }, null);
  t.eq(partial.folded, 0, "0 段折成");
  t.eq(partial.chunkedChunks, 2, "计划 2 段");
  t.eq(partial.chunkStopped, "deadline", "停在哪必须记下（deadline / error / done）");
  t.includes(partial.foldNote ?? "", "chunked-incomplete", "没折完要有可读结论");
  // 有错误时，错误优先于"没折完"
  const errored = applyCloseoutOutcome({}, { tier: "chunked", folded: 1, chunks: 3, stopped: "error", error: "429 rate limit" }, null);
  t.includes(errored.foldError ?? "", "429", "错误要原样留下");
  t.eq(errored.foldNote, undefined, "有错误就不该再写'没折完'");
  // 全部折完 ⇒ 不加噪音字段
  const all = applyCloseoutOutcome({}, { tier: "chunked", folded: 3, chunks: 3, stopped: "done", error: null }, null);
  t.eq(all.foldNote, undefined, "折完了不许写'没折完'");
  t.eq(all.folded, 3, "段数照记");
};

tests["在线分段成功扣除已完成重做区间：完整覆盖则清空，部分覆盖则按真实可折 seq 收敛碎片"] = (t) => {
  // 完整覆盖：重做区间 [40,60]（可折 seq 40/60），分段成功 covered [40,60] ⇒ 重做清空。
  const full = applyCloseoutOutcome(
    { source: "archive", redoRanges: [{ from: 40, end: 60, events: 2, seqs: [40, 60] }] },
    { tier: "chunked", folded: 1, chunks: 1, covered: [{ start: 40, end: 60, events: 2 }], remaining: [] },
    null, 1000,
  );
  t.eq(full.redoRanges, undefined, "完整覆盖后重做区间清空");
  t.eq(full.partial, undefined, "无剩余缺口时清除 partial");
  // 部分覆盖：重做区间 [10,60]（seq 10/40/60），分段只成功 covered [40,60] ⇒ 只剩 seq10 碎片。
  const part = applyCloseoutOutcome(
    { source: "archive", redoRanges: [{ from: 10, end: 60, events: 3, seqs: [10, 40, 60] }] },
    { tier: "chunked", folded: 1, chunks: 1, covered: [{ start: 40, end: 60, events: 2 }], remaining: [] },
    null, 1000,
  );
  const redos = part.redoRanges ?? [];
  t.eq(redos.length, 1, "部分覆盖后只剩未覆盖碎片");
  t.eq(redos[0].from, 10, "碎片起点收敛到真实可折 seq10");
  t.eq(redos[0].end, 10, "碎片终点按真实坐标，不是序号跨度 39");
  t.eq(redos[0].events, 1, "碎片事件数是真实可折条数 1，不是跨度 30");
  t.eq(part.partial, true, "仍有重做碎片时保留 partial");
};

tests["在线分段截断段不扣重做区间：max-tokens 段保留重做责任，未截断段完整覆盖才清空"] = (t) => {
  // 重做区间 [40,60]（可折 seq 40/60）；在线分段 covered 含一个截断段 ⇒ 不扣减，重做保留。
  const trunc = applyCloseoutOutcome(
    { source: "archive", redoRanges: [{ from: 40, end: 60, events: 2, seqs: [40, 60] }] },
    { tier: "chunked", folded: 1, chunks: 1, covered: [{ start: 40, end: 60, events: 2, truncated: true }], remaining: [] },
    null, 1000,
  );
  const redos = trunc.redoRanges ?? [];
  t.eq(redos.length, 1, "截断段不扣减，重做区间保留");
  t.eq(redos[0].from, 40, "重做区间起点不变");
  t.eq(redos[0].end, 60, "重做区间终点不变");
  t.eq(trunc.partial, true, "有截断段时保留 partial");
  // 未截断段 [40,60] 完整覆盖 ⇒ 重做清空、partial 清除。
  const ok = applyCloseoutOutcome(
    { source: "archive", redoRanges: [{ from: 40, end: 60, events: 2, seqs: [40, 60] }] },
    { tier: "chunked", folded: 1, chunks: 1, covered: [{ start: 40, end: 60, events: 2, truncated: false }], remaining: [] },
    null, 1000,
  );
  t.eq(ok.redoRanges, undefined, "未截断段完整覆盖后重做清空");
  t.eq(ok.partial, undefined, "完整覆盖且无缺口时清除 partial");
};

tests["在线分段截断段持久化重做责任：无剩余计划时截断段仍记入 redoRanges"] = (t) => {
  // 单段截断、无剩余计划：必须持久化重做责任，否则 closeoutSettles 见 chunkedFolded>0
  // 即认为已结清，下一轮会跳过截断段（漏折）。
  const res = applyCloseoutOutcome(
    { source: "archive" },
    { tier: "chunked", folded: 1, chunks: 1, covered: [{ start: 11, end: 20, events: 10, truncated: true }], remaining: [] },
    null, 1000,
  );
  const redos = res.redoRanges ?? [];
  t.eq(redos.length, 1, "截断段被持久化为重做区间");
  t.eq(redos[0].from, 11, "重做区间起点是截断段起点");
  t.eq(redos[0].end, 20, "重做区间终点是截断段终点");
  t.eq(res.partial, true, "有截断段时保留 partial");
};

tests["缺口内截断段与已提交后缀被精确排除，责任转移到 redo（不丢不重）"] = (t) => {
  // 稀疏头缺口 {from:10,end:60,events:6}；首段 [10,30] 截断、后段 [40,60] 完整。
  // 缺口坐标全部有着落：[10,30] 由截断段 redo 承载、[40,60] 已完整提交——缺口本身
  // 清空（否则 gap 与 redo/已提交在 debtOfGraph 里重复计数），责任一个不丢。
  const res = applyCloseoutOutcome(
    { source: "archive", offlineUncoveredHead: { from: 10, end: 60, events: 6 } },
    { tier: "chunked", folded: 2, chunks: 2, covered: [
      { start: 10, end: 30, events: 3, truncated: true },
      { start: 40, end: 60, events: 3, truncated: false },
    ], remaining: [] },
    null, 1000,
  );
  t.eq(res.offlineUncoveredHead, undefined, "缺口清空：坐标全部由 redo/已提交覆盖");
  const redos = res.redoRanges ?? [];
  t.eq(redos.length, 1, "截断段 [10,30] 登记为重做（责任转移到 redo）");
  t.eq(redos[0].from, 10, "重做起点");
  t.eq(redos[0].end, 30, "重做终点只到截断段，后段 [40,60] 已提交不进 redo");
  t.eq(res.partial, true, "有截断段时保留 partial");
};

tests["截断子段被既有重做区间覆盖时不重复登记（含包含关系）"] = (t) => {
  // 既有 redo [1,100]；本轮 [1,40] 截断后因 deadline 停止（无完整段、原区间完整保留）。
  // 旧的端点相同判断不命中（100 ≠ 40），会追加 [1,40] ⇒ debtOfGraph 把重做计成 140 条；
  // 包含关系判断必须拦截（debtOfGraph 重复计数会放大费用估计与补折排序权重）。
  const res = applyCloseoutOutcome(
    { source: "archive", redoRanges: [{ from: 1, end: 100, events: 100 }] },
    { tier: "chunked", folded: 1, chunks: 3, covered: [
      { start: 1, end: 40, events: 40, truncated: true },
    ], remaining: [] },
    null, 1000,
  );
  const redos = res.redoRanges ?? [];
  t.eq(redos.length, 1, "截断子段被原区间包含，不追加重复记录");
  t.eq(redos[0].from, 1, "原区间起点保留");
  t.eq(redos[0].end, 100, "原区间终点保留");
  t.eq(redos[0].events, 100, "保留稀疏区间真实事件计数（不是 140）");
  t.eq(res.partial, true, "未折完保留 partial");
};

tests["新截断段完整包含旧重做区间时先扣除再追加：并集不重复累计"] = (t) => {
  // 旧重做 [1,40]；本轮首段 [1,60] 截断后 deadline 停止。重做并集是 [1,60]=60 条，
  // 不得累计成 40+60=100（debtOfGraph 的 redoEvents 会放大费用估计与补折排序权重）。
  const res = applyCloseoutOutcome(
    { source: "archive", redoRanges: [{ from: 1, end: 40, events: 40 }] },
    { tier: "chunked", folded: 1, chunks: 2, covered: [
      { start: 1, end: 60, events: 60, truncated: true },
    ], remaining: [] },
    null, 1000,
  );
  const redos = res.redoRanges ?? [];
  t.eq(redos.length, 1, "旧区间被新段完整包含：扣除后只剩并集一条");
  t.eq(redos[0].from, 1, "并集起点");
  t.eq(redos[0].end, 60, "并集终点");
  t.eq(redos[0].events, 60, "并集事件数 60，不是 100");
  t.eq(res.partial, true, "截断段保留 partial");
};

tests["合并截断区间时保留旧稀疏区间不相交的坐标责任"] = (t) => {
  // 旧 {1,100,events:2}（稀疏、无 seqs）；同轮先截断 [1,50]（被包含、跳过）、再截断 [51,150]。
  // 事件比例估算会把旧记录整条扣光（round(3×50/100)=2 ⇒ events 归零、[1,50] 责任消失）；
  // 坐标切割必须保留 [1,50] 的责任，最终 redo = [1,50] ∪ [51,150]。
  const res = applyCloseoutOutcome(
    { source: "archive", redoRanges: [{ from: 1, end: 100, events: 2 }] },
    { tier: "chunked", folded: 2, chunks: 2, covered: [
      { start: 1, end: 50, events: 1, truncated: true },
      { start: 51, end: 150, events: 3, truncated: true },
    ], remaining: [] },
    null, 1000,
  );
  const redos = res.redoRanges ?? [];
  t.eq(redos.length, 2, "旧稀疏记录不整条消失：保留 [1,50] + 追加 [51,150]");
  t.eq(redos[0].from, 1, "不相交责任起点保留");
  t.eq(redos[0].end, 50, "不相交责任终点保留");
  t.eq(redos[0].events, 1, "保留段 events 按剩余跨度比例缩减（round(2×50/100)=1），既不用跨度 50 放大、也不继承全量 2 重复计数");
  t.eq(redos[1].from, 51, "新段起点");
  t.eq(redos[1].end, 150, "新段终点");
  // Round 73 major 1：无 seqs 的截断段余额 = 坐标跨度（to-from+1 = 100），与单段收尾及离线
  // 截断登记一致——计划计数可被 subtractRedoCuts 按实发消息逐条扣零（预算跳过中间工具消息），
  // 归零不证明区间成员完成；跨度余额由成员确认或坐标切割结清。
  t.eq(redos[1].events, 100, "新段无 seqs ⇒ 余额用坐标跨度 100（非计划计数 3）");
  t.ok(redos[0].events + redos[1].events <= 150, "redoEvents 仍不超过并集跨度");
  t.eq(res.partial, true, "截断段保留 partial");
};

tests["切割密集重做区间时用剩余跨度计数：redoEvents 不超过并集"] = (t) => {
  // 密集 redo[1,100] events=100；同轮截断 [1,75]（被包含跳过）与 [76,150]。
  // 保留段 [1,75] 必须用剩余跨度 75，而不是复制原全量 100 ⇒ redoEvents=75+75=150=并集，
  // 不得累计成 100+75=175（费用估计与补折排序会被放大）。
  const res = applyCloseoutOutcome(
    { source: "archive", redoRanges: [{ from: 1, end: 100, events: 100 }] },
    { tier: "chunked", folded: 2, chunks: 2, covered: [
      { start: 1, end: 75, events: 75, truncated: true },
      { start: 76, end: 150, events: 75, truncated: true },
    ], remaining: [] },
    null, 1000,
  );
  const redos = res.redoRanges ?? [];
  t.eq(redos.length, 2, "保留 [1,75] + 追加 [76,150]");
  t.eq(redos[0].from, 1, "保留段起点");
  t.eq(redos[0].end, 75, "保留段终点");
  t.eq(redos[0].events, 75, "密集区间用剩余跨度 75，不是原全量 100");
  t.eq(redos[1].events, 75, "新段 events 75");
  t.eq(redos.reduce((sum, r) => sum + r.events, 0), 150, "redoEvents 等于并集 150");
};

tests["在线结清转存边界包含本轮 covered 的结束坐标"] = (t) => {
  // 上一轮 partial、chunkedThrough=10；本轮 [11,20]、[21,30] 全部折完（无截断、无剩余）。
  // 结清转存的 offlineVerifiedThrough 必须是 30（本轮已提交终点），不是旧游标 10。
  const res = applyCloseoutOutcome(
    { source: "archive", partial: true, chunkedThrough: 10 },
    { tier: "chunked", folded: 2, chunks: 2, covered: [
      { start: 11, end: 20, events: 10, truncated: false },
      { start: 21, end: 30, events: 10, truncated: false },
    ], remaining: [] },
    null, 1000,
  );
  t.eq(res.partial, undefined, "全部折完结清");
  t.eq(res.chunkedThrough, undefined, "游标删除");
  t.eq(res.offlineVerifiedThrough, 30, "边界转存为本轮已提交终点 30");
};

tests["已完整提交的后缀从剩余缺口末端排除（不跨过截断段推进起点）"] = (t) => {
  // 头缺口 [1,100]；本轮 [1,40] 完整、[41,80] 截断、[81,100] 完整。
  // advanceGap 只推进截断前前缀（缺口剩 [41,100]）；redo[41,80] 由截断段登记；
  // 已提交后缀 [81,100] 必须从缺口末端排除，否则下一轮合并目标重发 [81,100]。
  const res = applyCloseoutOutcome(
    { source: "archive", offlineUncoveredHead: { from: 1, end: 100, events: 100 } },
    { tier: "chunked", folded: 3, chunks: 3, covered: [
      { start: 1, end: 40, events: 40, truncated: false },
      { start: 41, end: 80, events: 40, truncated: true },
      { start: 81, end: 100, events: 20, truncated: false },
    ], remaining: [] },
    null, 1000,
  );
  t.eq(res.offlineUncoveredHead, undefined, "缺口清空：[41,80] 由截断段 redo 覆盖、[81,100] 已完整提交，均从缺口排除");
  t.eq(res.partial, true, "截断段保留 partial");
  const redos = res.redoRanges ?? [];
  t.eq(redos.length, 1, "截断段 [41,80] 登记为重做（下一轮唯一目标）");
  t.eq(redos[0].from, 41, "重做起点");
  t.eq(redos[0].end, 80, "重做终点");
};

tests["缺口只提交首段且截断时，未提交后缀原样保留（不因截断回执注销）"] = (t) => {
  // 头缺口 [1,100]（后方折痕 [101,200] 不在本轮）；计划五段只执行了首段 [1,20] 且截断。
  // redo[1,20] 由截断段登记；[21,100] 没有提交证据，必须保留在缺口里（from 推进到 21），
  // 不得像收窄实现那样从截断段起点把整个缺口删掉。
  const res = applyCloseoutOutcome(
    { source: "archive", offlineUncoveredHead: { from: 1, end: 100, events: 100 } },
    { tier: "chunked", folded: 1, chunks: 5, covered: [
      { start: 1, end: 20, events: 20, truncated: true },
    ], remaining: [] },
    null, 1000,
  );
  const gap = res.offlineUncoveredHead;
  t.eq(gap?.events > 0, true, "未提交部分保留在缺口");
  t.eq(gap.from, 21, "缺口起点推进到最后一个重叠段之后");
  t.eq(gap.end, 100, "缺口终点不变");
  t.eq(gap.events, 80, "缺口事件数按实际扣减（100-20）");
  const redos = res.redoRanges ?? [];
  t.eq(redos.length, 1, "截断段 [1,20] 登记为重做");
  t.eq(redos[0].from, 1, "重做起点");
  t.eq(redos[0].end, 20, "重做终点");
  t.eq(res.partial, true, "截断段保留 partial");
};

tests["覆盖只抵达缺口末端时不删前部：计数与坐标分别保留"] = (t) => {
  // 计划段只落在显式缺口 [1,100] 的末端（[80,100] 提交 20 条），前部 [1,79] 不在本轮范围。
  // advanceGap 的后端扣减语义是保留前部——结算器不得因覆盖抵达缺口终点就删整条缺口。
  const res = applyCloseoutOutcome(
    { source: "archive", offlineUncoveredHead: { from: 1, end: 100, events: 50 } },
    { tier: "chunked", folded: 1, chunks: 1, covered: [
      { start: 80, end: 100, events: 20, truncated: false },
    ], remaining: [] },
    null, 1000,
  );
  const gap = res.offlineUncoveredHead;
  t.eq(gap?.events > 0, true, "前部未提交坐标保留在缺口（后端扣减，不删整条）");
  t.eq(gap.from, 1, "缺口起点不动");
  t.eq(gap.end, 79, "缺口终点收窄到已提交段之前");
  t.eq(gap.events, 30, "事件数按实际扣减（50-20）");
  t.eq(res.partial, true, "缺口仍有 30 条未折余额，保持 partial");
};

tests["稀疏续折缺口首段起点晚于缺口起点时仍按前缀推进（不重折已提交段）"] = (t) => {
  // offline-fold 续折写回的缺口带 resuming 计划前缀证据。稀疏缺口按真实节点切段时，
  // 首段 [30,40] 起点晚于缺口起点 21（缺口起点是日志消息坐标、首段是节点坐标）。
  // 必须识别为前缀推进到 41；否则下一轮节点数(4)≠事件数(2)走稀疏插值、重折已提交的 [30,40]。
  const res = applyCloseoutOutcome(
    { offlineUncoveredHead: { from: 21, end: 60, events: 4, resuming: true } },
    { tier: "chunked", folded: 1, chunks: 2, covered: [{ start: 30, end: 40, events: 2 }], remaining: [{ start: 50, end: 60, events: 2 }] },
    null, 1000,
  );
  const gap = res.offlineUncoveredHead;
  t.eq(gap?.from, 41, "前缀推进到已提交段之后");
  t.eq(gap?.end, 60, "缺口终点不变");
  t.eq(gap?.events, 2, "事件数扣减 [30,40] 的 2 条");
  t.eq(gap?.resuming, true, "推进后仍带 resuming 供下一轮衔接");
};

tests["截断段只覆盖稀疏缺口末端时不删前部：前部消息坐标保留"] = (t) => {
  // 稀疏缺口 [10,60] 有 2 条待折消息（位于 10 和 60），图节点在 59 和 60，计划只提交
  // [59,60] 且截断。redo 只承接 [59,60]；缺口前部坐标 10 没有任何提交/重做证据——
  // 节点条数(2)与缺口消息条数(2)相等不证明消息相同，不得据此把整条缺口扣光删除。
  const res = applyCloseoutOutcome(
    { offlineUncoveredHead: { from: 10, end: 60, events: 2 } },
    { tier: "chunked", folded: 1, chunks: 1, covered: [{ start: 59, end: 60, events: 2, truncated: true }], remaining: [] },
    null, 1000,
  );
  const gap = res.offlineUncoveredHead;
  t.eq(gap?.events > 0, true, "前部消息保留在缺口（不被截断段扣光）");
  t.eq(gap?.from, 10, "缺口起点不动");
  t.eq(gap?.end, 60, "缺口终点不变");
  t.eq(gap?.events, 2, "事件数不变（前部未覆盖，不扣减）");
  const redos = res.redoRanges ?? [];
  t.eq(redos.length, 1, "截断段 [59,60] 登记为重做");
  t.eq(redos[0].from, 59, "重做起点");
  t.eq(redos[0].end, 60, "重做终点");
};

tests["截断段之后已完整提交的后续段从普通缺口排除（不交回下一轮补折）"] = (t) => {
  // 稀疏缺口 [10,60] 规划 [10,20]/[30,40]/[50,60]：首段 [10,20] 截断（转 redo），
  // 第二段 [30,40] 完整提交，第三段 [50,60] 未执行。已提交的 [30,40] 必须从普通缺口
  // 排除（游标推进到 41），否则下一轮按仍含 [30,40] 的坐标范围重折已提交段。
  const res = applyCloseoutOutcome(
    { offlineUncoveredHead: { from: 10, end: 60, events: 6 } },
    { tier: "chunked", folded: 2, chunks: 3, covered: [
      { start: 10, end: 20, events: 2, truncated: true },
      { start: 30, end: 40, events: 2, truncated: false },
    ], remaining: [{ start: 50, end: 60, events: 2 }] },
    null, 1000,
  );
  const gap = res.offlineUncoveredHead;
  t.eq(gap?.from, 41, "已提交后缀 [30,40] 从缺口排除，游标推进到 41");
  t.eq(gap?.end, 60, "缺口终点不变");
  t.eq(gap?.events, 2, "剩余 [50,60] 的 2 条");
  const redos = res.redoRanges ?? [];
  t.eq(redos.length, 1, "截断段 [10,20] 登记为重做");
  t.eq(redos[0].from, 10, "重做起点");
};

tests["applyCloseoutOutcome 无关截断 redo 不阻止后方缺口按完整提交段结清"] = (t) => {
  // 镜像 PR #40 第二十四轮 Minor：redo [1,5] 截断，普通缺口 [21,60]×4（resuming）的两段
  // [30,40]、[50,60] 完整提交——旧的全局前缀在无关截断处停止，缺口收不到任何成功段而原样
  // 保留、下轮重折；新逻辑按缺口筛相交成功段，缺口被完整结清。
  const next = { offlineUncoveredHead: { from: 21, end: 60, events: 4, resuming: true } };
  const out = applyCloseoutOutcome(next, {
    tier: "chunked", folded: 3, chunks: 3, remaining: [],
    covered: [
      { start: 1, end: 5, events: 2, truncated: true },
      { start: 30, end: 40, events: 2 },
      { start: 50, end: 60, events: 2 },
    ],
  }, null, 1000);
  t.eq(out.offlineUncoveredHead, undefined, "已完整提交的普通缺口被结清，不被无关截断 redo 阻挡");
};

tests["applyCloseoutOutcome 缺口内部截断仍停止推进（保护不回退）"] = (t) => {
  // 缺口内部 [45,55] 截断：其后的完整段 [58,60] 不得跨过截断点推进游标；只结清 [30,40]。
  const next = { offlineUncoveredHead: { from: 21, end: 60, events: 4, resuming: true } };
  const out = applyCloseoutOutcome(next, {
    tier: "chunked", folded: 3, chunks: 3, remaining: [],
    covered: [
      { start: 30, end: 40, events: 2 },
      { start: 45, end: 55, events: 2, truncated: true },
      { start: 58, end: 60, events: 2 },
    ],
  }, null, 1000);
  t.eq(out.offlineUncoveredHead?.from, 41, "游标推进到首个成功段之后");
  t.eq(out.offlineUncoveredHead?.events, 2, "只结清已提交的 2 个事件");
  t.eq(out.offlineUncoveredHead?.end, 60, "缺口终点保留");
};

tests["applyCloseoutOutcome 完整包含的覆盖段结清额外槽（第三十九轮 #6）"] = (t) => {
  // CodeRabbit 第三十九轮（#6，closeout-plan.mjs:765）：gapCoveredClipped 曾跳过「完整包含缺口」
  // 的覆盖段（cStart<gFrom || cEnd>gEnd），但这类段已折入缺口内全部消息、应放行结清；第三十二轮
  // 的超扣担忧只适用于单侧超出缺口的「部分相交」段。头/尾槽的 gapCovered 按相交选段（:734）本就
  // 放行完整包含段，额外槽与之对齐。缺口 [40,80]×2（稀疏），覆盖段 [1,100] 完整包含它。
  const next = { offlineUncoveredExtra: [{ from: 40, end: 80, events: 2 }] };
  const out = applyCloseoutOutcome(next, {
    tier: "chunked", folded: 1, chunks: 1, remaining: [],
    covered: [{ start: 1, end: 100 }],
  }, null, 1000);
  t.eq(out.offlineUncoveredExtra, undefined, "完整包含的覆盖段结清额外槽（无事件数也整体核销）");
};
