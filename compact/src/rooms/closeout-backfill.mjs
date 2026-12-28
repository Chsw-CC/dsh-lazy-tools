/**
 * closeout-backfill.mjs —— 归档收尾的「补账」房间（C216）
 *
 * ## 为什么会有这个房间
 *
 * 宿主的压缩契约是「**idle agent** 的 durable history」（`compactNow(agent, …)`，
 * 见 `@deepseek-ai/dsh-compaction` 的 api-catalog）。归档会话**没有 agent**：
 * 它的 durable history 是宿主自己的 `session.v4.jsonl.zstd`，插件既不能加载它，
 * 也不该去手改那份日志。所以「归档时没做收尾」的会话**只能等它重新变成 live**
 * （面板 / 命令把它 resume 起来）之后再补 —— 这就是本房间的全部职责：
 *
 *   ① 判定一笔债务（{@link debtOfGraph}）：最后一次 fold 之后还有多少事件、有没有 closeout；
 *   ② 把一批会话按债务大小排序、限量（{@link rankDebts}）；
 *   ③ 逐个**串行**补（{@link runBackfill}），一个失败不影响后面，结果逐条回报。
 *
 * ## 边界
 *
 * 它**不碰磁盘、不碰 ctx、不 import 宿主包**：读写（resume / closeout）都由调用方注入，
 * 于是单测可以拿纯数据把三条路径都跑一遍，生产里由 UI host 接 `sessionController` + 引擎。
 */

/** 与 `closeoutMinEvents` 的默认值一致（太少不值得花一次模型调用）。 */
export const DEFAULT_MIN_EVENTS = 40;

/** 一次请求最多补几个 —— 每个都是一次 resume + 一次模型调用，不能一把梭。 */
export const DEFAULT_LIMIT = 20;

/** 单个会话的收尾预算。还原归档另有同样长的等待上限。 */
export const DEFAULT_PER_ITEM_MS = 180_000;

// 同一工作区的补账批次共享在途状态，包括不需要变更归档的会话。
const backfillCycles = new WeakMap();
const noRegistry = {};
class BackfillTimeout extends Error {}

/**
 * 判一笔债务。
 *
 * `tail` 的口径与引擎的 `closeout.eventsSinceLastFold` **同源**（最大节点 seq − 最后一次 fold 的 seqEnd），
 * 这样面板上看到的数字与 `doctor` / 图上的记录不会互相打架。
 *
 * @param {object} graph 会话棋谱（已重放 delta 的图）
 * @param {{minEvents?: number}} [options]
 * @returns {{maxSeq:number, lastFoldSeq:number|null, tail:number, closedOut:boolean, folded:boolean, due:boolean}}
 */
/**
 * ★ C476：**`closeout` 存在 ≠ 这笔账结清了。**
 *
 * 真机（2026-11-03「发布代码仓库并公开」）：归档后 `closeout` 写下了
 * `{source:"archive", foldAttempted:true, folded:0, foldNote:"nothing-to-fold"}`，
 * 于是 `due: false` —— 而那个会话有 **163 节点 / 200 条边、foldMarks 为 0、尾巴 1205 事件**。
 * 结果是：**只要尝试过一次（哪怕失败了），这笔账就永远不会再被补**。
 *
 * 判据改成"看结局"：
 *   · `folded > 0` / `chunkedFolded > 0` ⇒ 结清；
 *   · `foldNote: "nothing-to-fold:<reason>"` ⇒ 只有 reason 属于**真没内容**那一类才算结清；
 *   · 老记录（没有 reason，也没有 foldAttempted）⇒ 保持原语义（结清），不然会把历史欠账一次性翻出来；
 *   · `foldError` / `timeout` / `planner-null` / `no-target` ⇒ **未结清**，重开该会话时还能补。
 *
 * @param {object|null|undefined} closeout
 * @returns {boolean}
 */
export function closeoutSettles(closeout) {
  if (closeout === null || closeout === undefined || typeof closeout !== "object") return false;
  // ★ C493：**只压了一部分不算结清**。分段离线压缩会留下 `partial: true`，
  //   这时 folded>0 也不能算完成，否则那段没压的内容会永远从欠账里消失。
  if (closeout.partial === true) return false;
  // ★ C572：**`folded: false` 是判决，不是"缺字段"**。C557 之后没折成会显式写 `folded:false`，
  //   但它落到下面的"老记录 ⇒ 结清"分支 ⇒ **一次失败的补账就把欠账从列表里抹掉**。
  if (closeout.foldAttempted === true && Number(closeout.folded) === 0) return false;
  if (Number(closeout.folded) > 0 || Number(closeout.chunkedFolded) > 0) return true;
  if (typeof closeout.foldError === "string" && closeout.foldError !== "") return false;
  const note = String(closeout.foldNote ?? "");
  if (note.startsWith("nothing-to-fold:")) {
    // ★ C474 起才写原因；这些原因意味着"确实没东西可折"，结清
    const reason = note.slice("nothing-to-fold:".length).trim();
    return ["below-min-tokens", "empty", "nothing-to-fold"].includes(reason);
  }
  if (note === "nothing-to-fold") {
    // 老记录：只说"没东西可折"却给不出原因 ⇒ 保守当**未结清**（宁可多补一次）
    return false;
  }
  if (closeout.foldAttempted === true) return false; // 试过但结局不清
  return true; // 老 closeout（C466 之前写的）：保持原语义
}

export function debtOfGraph(graph, { minEvents = DEFAULT_MIN_EVENTS, ignoreRedo = false } = {}) {
  const marks = Array.isArray(graph?.foldMarks) ? graph.foldMarks : [];
  const last = marks.filter((mark) => Number.isFinite(Number(mark?.seqEnd))).at(-1);
  // ★ 架构复审（minor，第九轮）：在线分段的提交游标（chunkedThrough）也是已折边界——
  //   全部在线段已提交、只剩截断重做的会话，tail 必须按游标算 0，否则自动扫描把它当
  //   普通尾债入队（占用排序/尝试名额后执行器 no-range 空转），延误真正有欠账的会话。
  // ★ CodeRabbit Round 63 (minor): offlineVerifiedThrough is also a committed/verified boundary -
  //   closeout-plan transfers chunkedThrough there once online chunks all complete; ignoring it
  //   here re-counts the verified span as tail debt (tail 180 instead of 0) and skews the weight
  //   and token estimate. Events after the verified boundary remain real new tail debt.
  const verifiedThrough = Number(graph?.closeout?.offlineVerifiedThrough);
  const onlineThrough = Math.max(Number(graph?.closeout?.chunkedThrough) || 0,
    Number.isFinite(verifiedThrough) && verifiedThrough > 0 ? verifiedThrough : 0);
  const markFoldSeq = last === undefined ? null : Number(last.seqEnd);
  const lastFoldSeq = Number.isFinite(onlineThrough) && onlineThrough > 0
    ? (markFoldSeq === null ? onlineThrough : Math.max(markFoldSeq, onlineThrough))
    : markFoldSeq;
  let maxSeq = 0;
  for (const node of Object.values(graph?.nodes ?? {})) {
    const seq = Number(node?.seq);
    if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
  }
  const tail = lastFoldSeq === null ? maxSeq : Math.max(0, maxSeq - lastFoldSeq);
  // ★ C476：不是"有 closeout 就算结清"，而是**看结局**（见 closeoutSettles）
  // ★ C569：**「说折了」还要「真有折叠记录」**。真机（2026-11-06 全库扫描 312 个会话）：
  //   **74 个**会话的 closeout 写着 `folded > 0`，而 `foldMarks` 是 **0** —— 旧代码空转留下的假成功。
  //   若仍然按 closeout 判结清，这 74 个会话的尾巴**永远不会进欠账**，也就永远不会被补。
  //   证据与 `folded` 同口径：有 archive/backfill/archive-offline 的 mark，或有 chunkedFolded。
  const closeoutSettlesRaw = closeoutSettles(graph?.closeout);
  const foldedEvidence =
    (Array.isArray(graph?.foldMarks) ? graph.foldMarks : []).some(
      (m) =>
        m?.trigger === "archive" ||
        m?.trigger === "backfill" ||
        m?.trigger === "archive-offline" ||
        // ★ C572：`session/disposed` 收尾走的也是单段折叠，mark 的 trigger 是 "disposed"
        m?.trigger === "disposed",
    ) || Number(graph?.closeout?.chunkedFolded) > 0;
  const claimsFolded = Number(graph?.closeout?.folded) > 0;
  const closedOut = closeoutSettlesRaw && (claimsFolded ? foldedEvidence : true);
  // 有没有一条真正由收尾触发的折叠（archive / backfill）—— 只有 closeout 记录不算折过。
  // ★ C299：**分段收尾不进 foldMarks**（走 compactRegion），只留 `closeout.chunkedFolded`；
  //   不把它算进来，已经折完的会话会被当成"没折过"（与 doctor 的判断口径分裂）。
  // ★ C577（复核发现）：这里与上面的 `foldedEvidence` **必须同一口径** ——
  //   否则同一个函数对同一条 mark 给出相反判断（`disposed` 收尾折过的会话：
  //   `closedOut` 说结清、`folded` 说没折）。
  const folded =
    marks.some(
      (mark) =>
        mark?.trigger === "archive" ||
        mark?.trigger === "backfill" ||
        mark?.trigger === "archive-offline" ||
        mark?.trigger === "disposed",
    ) || Number(graph?.closeout?.chunkedFolded) > 0;
  // ★ C286：估一下这次收尾折叠**大概要花多少输入 token**。
  //   为什么能估：每个 foldMark 都记了「折了多少事件(seqEnd-seqStart) / 遮蔽多少 token(shadowedTokens)」，
  //   用本会话自己的比值最准；没有历史 fold 时退回 0（调用方会跳过估计，不编数字）。
  //   用途：补账前告诉用户"这一次大概多少钱"。冷缓存 = 全额输入价（C284）。
  const ratios = marks
    .map((mark) => {
      const span = Number(mark?.seqEnd) - Number(mark?.seqStart);
      const shadowed = Number(mark?.shadowedTokens);
      return span > 0 && Number.isFinite(shadowed) && shadowed > 0 ? shadowed / span : null;
    })
    .filter((x) => x !== null);
  const tokensPerEvent = ratios.length > 0 ? ratios.reduce((a, b) => a + b, 0) / ratios.length : null;
  // ★ C519：**离线补折留下的"洞"也要算欠账**。
  //   离线补折是"从尾巴往前压"的：压完尾巴后 `foldMarks` 前进到 maxSeq，欠账数字变 0 ——
  //   但前段（head）那段**从来没被压过**，如果不记着它，这个洞就**永久消失**了
  //   （真机 2026-11-04：8cc34e32 前段 8,000+ 事件就是这样被"折过去了"）。
  //   所以把 `closeout.offlineUncoveredHead` 当成**未结清的欠账**带出来。
  const headGapEvents = Math.max(0, Number(graph?.closeout?.offlineUncoveredHead?.events ?? 0));
  // ★ C523：兼容两种历史写法（`from` 是新的，`start` 是脚本早期写的）—— 两种都要认，否则游标永远是 1
  const gapHead = graph?.closeout?.offlineUncoveredHead ?? {};
  // ★ inline 复审（Minor，镜像 PR #40 第二十七轮）：带显式区间的头缺口与显式尾缺口/额外槽同口径
  //   ——构成**独立入队条件**（不受 minEvents 门槛限制）。否则额外槽缺口被移入头槽后（写回清空
  //   额外槽、retain 把早期缺口放进头槽）会失去自动恢复资格：事件数低于门槛、extra 又已清空，
  //   会话从此不再被选中。
  const headStart = Number(gapHead.from ?? gapHead.start);
  const headEnd = Number(gapHead.end ?? gapHead.to);
  const explicitHeadGap = headGapEvents > 0 && Number.isFinite(headStart)
    && Number.isFinite(headEnd) && headStart > 0 && headEnd >= headStart;
  // 前缀日志折叠留下的未核实尾部带明确区间时必须进入筛选；普通尾巴（无区间）仍走 tail 门槛。
  const tailInfo = graph?.closeout?.offlineUncoveredTail ?? {};
  const tailGapEvents = Math.max(0, Number(tailInfo.events ?? 0));
  const tailStart = Number(tailInfo.from ?? tailInfo.start);
  const tailEnd = Number(tailInfo.end ?? tailInfo.to);
  const explicitTailGap =
    tailGapEvents > 0 &&
    Number.isFinite(tailStart) &&
    Number.isFinite(tailEnd) &&
    tailStart > 0 &&
    tailEnd >= tailStart;
  // ★ 架构复审（Major，镜像 PR #40 第二十四轮）：第三槽位的独立普通缺口同样计入欠账——
  //   只因头/尾两槽被占而落入第三槽位的缺口，若不计入则既不触发补账也不会再被推导。
  // ★ inline 复审（Minor，镜像 PR #40 第二十五轮）：多段列表逐段累计；任一有效段都构成**独立
  //   入队条件**（与显式尾缺口同口径，不受入队门槛限制——低于门槛的未核实缺口仍需补折核销）。
  const extraSlots = Array.isArray(graph?.closeout?.offlineUncoveredExtra)
    ? graph.closeout.offlineUncoveredExtra
    : (graph?.closeout?.offlineUncoveredExtra ? [graph.closeout.offlineUncoveredExtra] : []);
  let extraGapEvents = 0;
  // ★ CodeRabbit 第四十四轮（inline minor）：权重口径的额外缺口事件数——排除已完整落在派生尾债范围
  //   [lastFoldSeq+1, maxSeq] 内的额外缺口。tail 已计入这些事件，rankDebts/estTokens 再把 tail 与
  //   gapEvents 相加会对同一欠账重复计权、抬高排序权重与 token 估算。仅影响权重（gapEvents）；
  //   explicitExtraGap 入队资格与 extraGapRange/firstExtraGap 目标区间仍用完整 extraGapEvents，
  //   去重不影响实际补折目标。
  let extraGapWeightEvents = 0;
  let explicitExtraGap = false;
  // ★ inline 复审（Major，镜像 PR #40 第三十三轮）：记录额外缺口的真实包络——extra-only 会话
  //   （只有第三槽位、无头/尾缺口）的 debt.gap 此前是 {from:1,events:0} 占位区间，archive-fold
  //   直接拿 debt.gap.from 当起点、maxSeq 当终点，会把缺口之外的已折历史重送模型。
  let extraGapMinFrom = Infinity;
  let extraGapMaxEnd = -Infinity;
  // ★ inline 复审（Minor，镜像 PR #40 第三十四轮）：debt.gap 指向**第一个实际额外缺口**而非统计
  //   包络——包络 [10,150] 会让 closeoutTargets 的目标并集覆盖缺口之间的已折空洞 [61,99]，引擎
  //   据此选消息把已折历史重送模型。其他独立区间继续由额外槽列表逐个传递。
  let firstExtraGap = null;
  const tailWeightFrom = lastFoldSeq === null ? 1 : lastFoldSeq + 1;
  for (const extraInfo of extraSlots) {
    const events = Math.max(0, Number(extraInfo?.events ?? 0));
    if (events <= 0) continue;
    const start = Number(extraInfo.from ?? extraInfo.start);
    const end = Number(extraInfo.end ?? extraInfo.to);
    if (Number.isFinite(start) && Number.isFinite(end) && start > 0 && end >= start) {
      extraGapEvents += events;
      // 完整落在尾债范围内（start >= tailWeightFrom 且 end <= maxSeq）→ 不计入权重（tail 已覆盖，避免重复计权）。
      if (!(start >= tailWeightFrom && end <= maxSeq)) extraGapWeightEvents += events;
      explicitExtraGap = true;
      extraGapMinFrom = Math.min(extraGapMinFrom, start);
      extraGapMaxEnd = Math.max(extraGapMaxEnd, end);
      if (firstExtraGap === null) firstExtraGap = { from: start, end, events };
    }
  }
  const extraOnly = explicitExtraGap && headGapEvents <= 0 && !explicitTailGap;
  // 权重口径：tail 已经覆盖了当前未折的尾部，显式尾部缺口若落在同一段里就不能再加一次；
  // 只有 tail 未覆盖到的额外尾部缺口才计入。独立的前段缺口始终额外计入。
  const tailGapExtra = explicitTailGap ? Math.max(0, tailGapEvents - tail) : 0;
  const gapEvents = headGapEvents + tailGapExtra + (explicitExtraGap ? extraGapWeightEvents : 0);
  // 截断折痕的独立重做区间：与常规未覆盖头/尾并存，任何区间都不因另一个区间存在而丢失。
  // ignoreRedo（自动补账选队列）：完全忽略重做区间——只有重做欠账的会话不占名额，
  // 但会话的常规头/尾欠账仍照常判定，不因存在重做区间而把整个会话剔除（架构意见）。
  const redoRanges = ignoreRedo ? [] : (Array.isArray(graph?.closeout?.redoRanges) ? graph.closeout.redoRanges : [])
    .filter((r) => r && Number.isFinite(Number(r.from)) && Number.isFinite(Number(r.end)) && Number(r.end) >= Number(r.from))
    // ★ CodeRabbit 第四十五轮（major 1）：欠账读取携带每条重做记录的实发序号 seqs——目标规划
    //   （closeoutTargets）与引擎采集据此把输入限制到真实成员，而不是外包区间；合并发送的不相邻
    //   缺口之间的正文不会再随重做目标重送摘要端点。
    .map((r) => ({ from: Number(r.from), end: Number(r.end), events: Math.max(1, Number(r.events) || (Number(r.end) - Number(r.from) + 1)), ...(Array.isArray(r.seqs) && r.seqs.length > 0 ? { seqs: r.seqs.map(Number).filter(Number.isFinite) } : {}), ...(Array.isArray(r.foldedSeqs) && r.foldedSeqs.length > 0 ? { foldedSeqs: r.foldedSeqs.map(Number).filter(Number.isFinite) } : {}) }));
  const redoEvents = redoRanges.reduce((sum, r) => sum + r.events, 0);
  const gapRangeEvents = headGapEvents > 0 ? headGapEvents : explicitTailGap ? tailGapEvents : (extraOnly && firstExtraGap ? firstExtraGap.events : 0);
  const gapStart = headGapEvents > 0
    ? Number(gapHead.from ?? gapHead.start ?? 1) || 1
    : explicitTailGap ? tailStart : (extraOnly && firstExtraGap ? firstExtraGap.from : 1);
  const gapEnd = headGapEvents > 0
    ? Number(gapHead.end ?? gapHead.to)
    : explicitTailGap ? tailEnd : (extraOnly && firstExtraGap ? firstExtraGap.end : NaN);
  const hasGap = headGapEvents > 0 || explicitTailGap || explicitExtraGap;
  // ★ CodeRabbit CLI Round 49 (minor): standalone tail (no head) — debt.gap is the tail; carry
  //   the tail slot's foldedSeqs so the exclusion evidence survives into closeoutTargets'
  //   addGap(debt.gap) (otherwise folded messages between gaps re-enter the model).
  // ★ CodeRabbit Round 56 (minor): the head gap can ALSO carry foldedSeqs (retainOfflineTargets
  //   writes normal responsibility with foldedSeqs into the head slot). Only preserving the tail's
  //   dropped a head gap's exclusion evidence - a later budget-limited round could re-send an
  //   already-folded message instead of the remaining one. Copy foldedSeqs from whichever slot the
  //   gap actually came from (head when present, else tail).
  const gapIsHead = headGapEvents > 0;
  const gapIsTail = headGapEvents <= 0 && explicitTailGap;
  const gapFoldedSource = gapIsHead ? gapHead : (gapIsTail ? tailInfo : null);
  const gapFolded = gapFoldedSource && Array.isArray(gapFoldedSource.foldedSeqs) && gapFoldedSource.foldedSeqs.length > 0
    ? gapFoldedSource.foldedSeqs : null;
  // ★ CodeRabbit Round 62 (major 4): carry the source slot's pendingSeqs (exact pending coords)
  //   onto debt.gap the same way, or closeoutTargets can never pass the front evidence on.
  const gapPending = gapFoldedSource && Array.isArray(gapFoldedSource.pendingSeqs) && gapFoldedSource.pendingSeqs.length > 0
    ? [...new Set(gapFoldedSource.pendingSeqs.map(Number).filter(Number.isFinite))].sort((a, b) => a - b) : null;
  // ★ CodeRabbit Round 70 (major 1): the incompleteness flag is a property of the BALANCE
  //   evidence, not of the member list - after the listed members are all covered the list
  //   empties while the flag must survive (unknown members can remain), so debt.gap carries
  //   it even without pendingSeqs.
  const gapPendingIncomplete = gapFoldedSource?.pendingIncomplete === true;
  const estTokens = tokensPerEvent === null ? null : Math.round((tail + gapEvents + redoEvents) * tokensPerEvent);
  /* ★ C649：**「有洞」不等于「只看洞」**。老写法是
   *     `due = 有洞 ? 洞 ≥ 阈值 : 未结清 && 尾巴 ≥ 阈值`
   *   —— 只要有一个洞，**整条尾巴就不参与判定**了。
   *
   *   真机（2026-11-05 全库对账，`scripts/tail-gap-audit.mjs`）：
   *   **39 个会话 / 约 2.9 万事件**就这么从欠账里消失。它们的 closeout 里同时写着两件事：
   *     `offlineUncoveredHead: {events: 5}`（前段 5 个事件没压）
   *     `offlineUncoveredTail: {events: 339}`（尾巴 339 个事件没压）
   *   而 `due` 只看了前者（5 < 40 ⇒ 不欠），于是后者永远补不到。
   *   最刺眼的是 `19e24ef7` 那一类：尾巴 363 / 缺口 5 ⇒ 判"不欠"。
   *
   *   本模块自己的另外两处口径都是**相加**的（`estTokens` 的 `tail + gapEvents`、
   *   `rankDebts` 的 `tail + gapEvents`、`closeout-plan` 的 `tooBig.tail + gapEvents`）——
   *   只有 `due` 是"取代"。所以这不是另一种口径，是漏算。
   *
   *   判据改成**各自独立**：洞够大算欠，尾巴够大也算欠。两个方向都只会让 `due` **变宽**
   *   （严格放宽，不会把任何原本 due 的会话变回不欠），已有用例语义不变。 */
  // 已按段开始的补账即使只剩很短一段，也要能进入下一轮继续。
  const through = Number(graph?.closeout?.chunkedThrough);
  const resume = graph?.closeout?.partial === true && through > 0 && (hasGap || through < maxSeq);
  const due = resume || (hasGap && gapEvents >= minEvents) || explicitTailGap || explicitExtraGap || explicitHeadGap || redoRanges.length > 0 || (!closedOut && tail >= minEvents);
  return {
    maxSeq,
    lastFoldSeq,
    tail,
    tokensPerEvent,
    estTokens,
    closedOut,
    folded,
    // 有洞时**仍然欠着**，哪怕尾巴已经归零
    gapEvents: hasGap ? gapEvents : 0,
    // ★ T75（P0）：`gap.end` = 最后一个未覆盖可折事件的**真实 seq**。
    //   旧记录只有 `from + events`，而 `events` 是条数不是跨度 ⇒ 由它推坐标会把 seq 漏在窗外。
    //   新记录带 `end`（也认早期写法的 `to`）；老记录没有时保持原样（下游回退到 from+events-1）。
    ...(extraOnly ? { extraGapOnly: true, gapSource: "extra", extraGapRange: { from: extraGapMinFrom, end: extraGapMaxEnd, events: extraGapEvents } } : {}),
    ...(hasGap ? { gap: { from: gapStart, events: gapRangeEvents, ...(Number.isFinite(gapEnd) ? { end: gapEnd } : {}), ...(gapFolded ? { foldedSeqs: gapFolded } : {}), ...(gapPending ? { pendingSeqs: gapPending } : {}), ...(gapPendingIncomplete ? { pendingIncomplete: true } : {}) } } : {}),
    due,
    ...(redoRanges.length > 0 ? { redoRanges, redoEvents, truncatedRedo: true } : {}),
  };
}

/**
 * 列出「归档时没压完」的会话（`due === true` 的那些），按尾巴从大到小。
 *
 * 磁盘读写由调用方注入（`sessionIds` + `loadGraph`）：房间自己不碰 fs，
 * 单测可以拿纯数据把「有图/没图/坏图」三种情况都跑一遍；生产里 UI host 用
 * `kifu-persist` 的 store（**会重放 delta**，与引擎/doctor 同口径）喂进来。
 *
 * @param {object} options
 * @param {string[]} options.sessionIds 候选会话（通常是 sessions 目录下所有有 graph.json 的）
 * @param {(sessionId: string) => object | null} options.loadGraph 读一张**已重放 delta** 的图；抛错/返回 null = 跳过
 * @param {number} [options.minEvents]
 * @param {number} [options.limit] 最多返回几条（默认 {@link DEFAULT_LIMIT}）
 * @returns {{scanned:number, due:number, items:Array<{sessionId:string, tail:number}>}}
 */
export function listDebts({ sessionIds = [], loadGraph, minEvents = DEFAULT_MIN_EVENTS, limit = DEFAULT_LIMIT, includeRedo = true } = {}) {
  const items = [];
  let scanned = 0;
  for (const raw of sessionIds) {
    const sessionId = String(raw ?? "");
    if (sessionId === "" || typeof loadGraph !== "function") continue;
    scanned += 1;
    let graph = null;
    try {
      graph = loadGraph(sessionId);
    } catch {
      continue; // 坏图/读不出：跳过，不许让一次面板请求整页 500
    }
    if (!graph || typeof graph !== "object") continue;
    // 自动路径（includeRedo=false）按「忽略重做区间」判定欠账：只有重做欠账的会话不占名额，
    // 常规头/尾欠账仍正常入队（不因重做区间把整个会话剔除，架构意见）。
    const debt = debtOfGraph(graph, { minEvents, ignoreRedo: !includeRedo });
    if (!debt.due) continue;
    items.push({ sessionId, ...debt });
  }
  const ranked = rankDebts(items, { limit });
  return { scanned, due: items.length, items: ranked };
}

/**
 * 按债务大小排序并限量（尾巴最大的先补 —— 一次请求只能补几个时，先补最不完整的那几个）。
 * @param {Array<{sessionId:string, tail?:number}>} items
 * @param {{limit?: number}} [options]
 * @returns {Array<{sessionId:string, tail?:number}>}
 */
export function rankDebts(items, { limit = DEFAULT_LIMIT } = {}) {
  const list = Array.isArray(items) ? [...items] : [];
  // ★ C520：排序要算上**前段缺口**。C519 之后 `tail` 可能已经是 0，而 `gapEvents` 还有上万 ——
  //   只按 tail 排，这些会话会永远排在最后，永远轮不到（等于没修）。
  // 与 debtOfGraph 同一去重口径：gapEvents 已是独立于 tail 的额外缺口，不再与 tail 重复计。
  const weight = (x) => (Number(x?.tail) || 0) + (Number(x?.gapEvents) || 0) + (Number(x?.redoEvents) || 0);
  list.sort((a, b) => weight(b) - weight(a));
  const capped = Math.max(0, Number(limit) || 0);
  return list.slice(0, capped);
}

/**
 * 逐个补做收尾：先 resume 成 live agent，再交给注入的 `closeout(agent)`。
 *
 * **串行**是刻意的：每个会话都要读一遍自己的 durable history，并发会把一次重启后的
 * 磁盘/内存峰值放大到不可控；而且模型调用本身也建议一个一个来。
 *
 * @param {object} options
 * @param {Array<{sessionId:string, tail?:number}>} options.items 已经排好序的债务清单
 * @param {(sessionId: string) => Promise<{agent?: object, session?: object, error?: unknown}>} options.resolveAgent
 *       把会话 resume 成 live agent（生产接宿主 `sessionController.agents.resolveAgent`）
 * @param {(agent: object) => Promise<object>} options.closeout 对 live agent 做一次收尾（生产接引擎 `closeoutNow`）
 * @param {boolean} [options.dryRun] 只回报「会补哪些」，不 resume、不调用模型
 * @param {(progress: object) => void} [options.onProgress] 每算完一条回调一次（面板/脚本用它打印进度）
 * @param {number} [options.perItemMs] 取消归档、恢复会话和收尾共用的时限，清理另有等长时限
 * @returns {Promise<{total:number, done:number, folded:number, failed:number, dryRun:boolean, results:object[]}>}
 */
/**
 * ★ C518：把「图上写的结局」翻译成补账记录里的字段。
 *
 * 图上失败可以否决调用成功（C518）。反过来，只更新收尾时间也会沿用历史成功计数，
 * 因而必须同时有本轮 closeoutNow 的折叠回执才能报成功。
 *
 * @param {(sessionId: string) => object|null} readGraph
 * @param {string} sessionId
 * @param {number} budgetMs 最多等多久让异步落盘落定
 * @param {{beforeAt?: number|null, receipt?: object}} options 收尾前时间戳及本次调用回执
 * @returns {Promise<{folded:boolean, foldNote?:string, foldError?:string, partial?:boolean, fromGraph:true}|null>}
 */
async function outcomeFromGraph(readGraph, sessionId, budgetMs, { beforeAt = null, receipt } = {}) {
  const deadline = Date.now() + Math.max(0, Number(budgetMs) || 0);
  const requireFresh = beforeAt !== null && beforeAt !== undefined && Number.isFinite(Number(beforeAt));
  let closeout = null;
  for (;;) {
    try {
      const g = readGraph(sessionId);
      closeout = g?.closeout ?? null;
    } catch {
      closeout = null;
    }
    const fresh = !requireFresh || (closeout !== null && closeout !== undefined && Number.isFinite(Number(closeout.at)) && Number(closeout.at) !== Number(beforeAt));
    if (closeout !== null && closeout !== undefined && fresh) {
      const hasVerdict =
        "folded" in closeout || "chunkedFolded" in closeout || "foldError" in closeout || "foldNote" in closeout || "partial" in closeout;
      if (hasVerdict) break;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(100, remaining)));
  }
  if (closeout === null || closeout === undefined) return null;
  if (requireFresh && !(Number.isFinite(Number(closeout.at)) && Number(closeout.at) !== Number(beforeAt))) return null;
  const folded = Number(receipt?.folded) > 0 && (Number(closeout.folded) > 0 || Number(closeout.chunkedFolded) > 0);
  return {
    fromGraph: true,
    folded,
    ...(closeout.foldNote === undefined || closeout.foldNote === null ? {} : { foldNote: String(closeout.foldNote) }),
    ...(closeout.foldError === undefined || closeout.foldError === null ? {} : { foldError: String(closeout.foldError).slice(0, 300) }),
    ...(closeout.partial === true ? { partial: true } : {}),
    ...(closeout.foldOffline === true ? { foldOffline: true } : {}),
  };
}

export async function runBackfill({
  items = [],
  resolveAgent,
  closeout,
  /**
   * ★ C518：**读回图上的真实结局**。`closeout()` 的返回值是"调用成功"，
   * 不等于"真的折了" —— 真机（2026-11-04 c460d468）面板报 `folded:1`，图上写的是
   * `folded:0 / foldError:"start seq 496 not found in surface"`。
   * 给了这个函数就用图复核本次折叠回执；不给就退回旧行为。
   * @type {((sessionId: string) => object|null) | undefined}
   */
  readGraph,
  // 归档批次可在恢复会话前取消归档，并交回还原归档的清理函数。
  prepareSession,
  dryRun = false,
  onProgress = () => {},
  perItemMs = DEFAULT_PER_ITEM_MS,
} = {}) {
  const results = [];
  const push = (record) => {
    results.push(record);
    try {
      onProgress(record);
    } catch {
      /* 进度回调自己抛错不影响补账 */
    }
  };
  for (const item of items) {
    const sessionId = String(item?.sessionId ?? "");
    if (sessionId === "") continue;
    const base = { sessionId, tail: Number.isFinite(Number(item?.tail)) ? Number(item.tail) : null };
    if (dryRun) {
      push({ ...base, ok: false, skipped: "dry-run" });
      continue;
    }
    if (typeof resolveAgent !== "function" || typeof closeout !== "function") {
      push({ ...base, ok: false, error: "缺少 resolveAgent / closeout（调用方没接线）" });
      continue;
    }
    let beforeCloseoutAt = null;
    if (typeof readGraph === "function") {
      try { beforeCloseoutAt = readGraph(sessionId)?.closeout?.at ?? null; } catch { beforeCloseoutAt = null; }
    }
    const itemDeadline = Date.now() + Number(perItemMs);
    let cleanup = null;
    let activeWork = null;
    const runStage = (name, start) => beforeDeadline(() => {
      // A late receipt may transfer ownership to the underlying host operation.
      // Chain before returning so even an outer timeout sees the full lifetime.
      const result = Promise.resolve(start());
      const lifetime = result.then(value => value?.hostCompletion, () => undefined);
      const clear = () => { if (activeWork === lifetime) activeWork = null; };
      activeWork = lifetime;
      lifetime.then(clear, clear);
      return result;
    }, itemDeadline, `${sessionId}（${name}）`);
    let preparing = Boolean(prepareSession);
    let record;
    try {
      if (prepareSession) cleanup = await prepareSession(sessionId, itemDeadline);
      preparing = false;
      const resolved = await runStage("恢复会话", () => resolveAgent(sessionId));
      if (resolved && resolved.error !== undefined && resolved.error !== null) {
        throw resolved.error;
      }
      // 宿主两种返回都可能：直接给 agent，或 `{ agent }`
      const agent = resolved && typeof resolved === "object" && resolved.session ? resolved : resolved?.agent ?? null;
      if (!agent?.session) throw new Error("resume 没有拿到 live agent");
      const outcome = await runStage("收尾", () => closeout(agent));
      record = { ...base, ok: true, ...(outcome && typeof outcome === "object" ? outcome : {}) };
      // ★ C518：用图上的结局复核回执（最多等 1.5s，让 C514 的异步落盘落定）
      if (typeof readGraph === "function") {
        const truth = await outcomeFromGraph(readGraph, sessionId, Math.min(1500, itemDeadline - Date.now()), {
          beforeAt: beforeCloseoutAt, receipt: outcome,
        });
        if (truth !== null) Object.assign(record, truth);
      }
    } catch (error) {
      record = { ...base, ok: false, error: String(error?.message ?? error).slice(0, 200) };
      if (preparing && error instanceof BackfillTimeout) record.archiveStatus = "unarchive-pending";
    } finally {
      // 超时只停止等待。在途任务退出前保留会话锁，批次返回后不再追发归档。
      if (cleanup) {
        try {
          const unfinished = activeWork;
          const restored = await withinLimit(() => cleanup(unfinished), Number(perItemMs), `${sessionId}（还原归档）`);
          if (restored !== false) record.archiveStatus = "restored";
        } catch (error) {
          record.archiveStatus = error instanceof BackfillTimeout ? "restore-pending" : "restore-failed";
          record.archiveError = String(error?.message ?? error).slice(0, 200);
        }
      }
    }
    push(record);
  }
  const done = results.filter((r) => r.ok === true).length;
  const folded = results.filter((r) => r.ok === true && r.folded === true).length;
  return {
    total: results.length,
    done,
    folded,
    failed: results.filter((r) => r.ok === false && r.skipped === undefined).length,
    dryRun,
    results,
  };
}

/**
 * 补账的完整一圈：**取消归档 → resume → 收尾 → 还原归档状态**。
 *
 * 为什么需要这一圈：归档会话能不能直接 resume 取决于宿主实现（`ArchivedSessionGate` 只拦
 * `agent/pre-step`，但 `sessionController.resolveAgent` 对归档会话的行为没有承诺）。
 * 取消归档按时完成后，收尾失败也尝试还原。宿主不提供归属令牌，迟到的取消归档
 * 无法与用户主动启用区分，报告 unarchive-pending，禁止在批次返回后追发归档。
 *
 * @param {object} options
 * @param {Array<{sessionId:string, tail?:number}>} options.items
 * @param {{archivedSessionIds?: unknown[], pinnedSessionIds?: unknown[], unarchiveSession: Function, archiveSession: Function}} options.registry
 *       宿主的 workspace registry（`ctx.get("workspaceRegistry")`）
 * @param {Function} options.resolveAgent
 * @param {Function} options.closeout
 * @param {Function} [options.readGraph]
 * @param {boolean} [options.dryRun]
 * @param {number} [options.perItemMs]
 * @param {(progress: object) => void} [options.onProgress]
 * @returns {Promise<object>} 与 {@link runBackfill} 同形，另加 `restored`（按时确认归档的条数）。
 *   逐项 `archiveStatus` 为 unarchive-pending、restored、restore-pending 或 restore-failed，独立于折叠结果。
 */
export async function backfillArchivedSessions({ items = [], registry, resolveAgent, closeout, readGraph, dryRun = false, perItemMs = DEFAULT_PER_ITEM_MS, onProgress = () => {} } = {}) {
  const canCycle = Boolean(registry && typeof registry.unarchiveSession === "function" && typeof registry.archiveSession === "function");
  const scope = registry && (typeof registry === "object" || typeof registry === "function") ? registry : noRegistry;
  if (!backfillCycles.has(scope)) backfillCycles.set(scope, new Set());
  const inFlight = backfillCycles.get(scope);
  const itemLimit = Number.isFinite(Number(perItemMs)) && Number(perItemMs) > 0 ? Number(perItemMs) : DEFAULT_PER_ITEM_MS;
  const prepareSession = async (id, deadline) => {
    if (inFlight.has(id)) throw new Error(`会话补账操作仍在途：${id}`);
    // 前一项可能耗时很久，到本项再读归档状态，避免把用户刚启用的会话归档回去。
    const archived = canCycle && registry.archivedSessionIds?.some(value => String(value) === id);
    inFlight.add(id);
    const release = () => inFlight.delete(id);
    if (!archived) return unfinished => {
      if (unfinished) unfinished.then(release, release);
      else release();
      return false;
    };
    let unarchiving;
    try {
      await beforeDeadline(() => {
        unarchiving = Promise.resolve(registry.unarchiveSession(id));
        return unarchiving;
      }, deadline, `${id}（取消归档）`);
    } catch (error) {
      if (unarchiving) unarchiving.then(release, release);
      else release();
      throw error;
    }
    return async (unfinished) => {
      if (unfinished) {
        unfinished.then(release, release);
        throw new Error(`恢复会话或收尾仍在进行，未自动还原归档。请在操作结束后核对会话：${id}`);
      }
      try {
        // 归档会清除置顶。临时启用后被用户置顶的会话已经交还给用户。
        if (registry.pinnedSessionIds?.includes(id)) throw new Error(`会话已被置顶，跳过归档：${id}`);
        // 由宿主在写队列内检查活动，绝不请求停止用户的工作。
        await registry.archiveSession(id, { stopActivity: false });
        return true;
      } finally {
        release();
      }
    };
  };
  const report = await runBackfill({ items, prepareSession, resolveAgent, closeout, readGraph, dryRun, perItemMs: itemLimit, onProgress });
  const restored = report.results.filter(row => row.archiveStatus === "restored").length;
  return { ...report, restored, canCycle };
}

/** 单条超时：超时按失败记，但**不**中断后面的会话。 */
function beforeDeadline(start, deadline, sessionId) {
  return withinLimit(start, deadline - Date.now(), sessionId);
}

function withinLimit(start, limit, sessionId) {
  if (limit <= 0) throw new Error(`补做收尾超时：${sessionId}`);
  const promise = Promise.resolve().then(start);
  if (!Number.isFinite(limit)) return promise;
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new BackfillTimeout(`补做收尾超时（${limit}ms）：${sessionId}`)), limit);
    if (typeof timer?.unref === "function") timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}
