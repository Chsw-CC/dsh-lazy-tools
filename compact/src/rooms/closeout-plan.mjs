/**
 * closeout-plan.mjs —— 归档收尾折叠的**规划**（要不要分段、怎么切）
 *
 * 为什么单独成房间（C339）：这三件事原本都写在 `src/engine.mjs` 里，而 engine 顶部
 * `import "@deepseek-ai/schemastery"` 等宿主包 —— **离线脚本 import 不了**（测试靠打桩副本绕）。
 * 于是 `scripts/backfill-plan.mjs` 想复用它就只能复制一份逻辑，那正是 C300/C302 反复清理的重复。
 *
 * 这里只放**纯函数**：不碰 ctx、不碰模型、不碰文件。engine 与脚本共用同一份。
 *
 * 依赖约束：只许依赖 `./closeout-backfill.mjs`（欠账口径）与 `./kifu-model.mjs`。
 */
import { debtOfGraph } from "./closeout-backfill.mjs";

/** 分段收尾时的**单段输入上限**（保守值；宿主窗口大时可经 `closeoutMaxFoldTokens` 调大）。 */
export const CLOSEOUT_MAX_FOLD_TOKENS = 150_000;

/**
 * 超出上限或上次分段尚未完成时，按明确区间规划。最后一个小缺口也要沿用续折游标。
 * @param {object} graph
 * @param {number} [maxTokens]
 * @returns {{est:number, tail:number}|null}
 */
export function closeoutExceedsLimit(graph, maxTokens = CLOSEOUT_MAX_FOLD_TOKENS) {
  if (graph === null || typeof graph !== "object") return null;
  let debt;
  try {
    debt = debtOfGraph(graph);
  } catch {
    return null;
  }
  if (!(debt.tokensPerEvent > 0)) return null;
  const { est, tail, resume } = closeoutTargets(debt, graph.closeout);
  if (!tail || (!resume && est <= maxTokens)) return null;
  return { est, tail };
}

/**
 * 把尾巴切成首尾相接的若干段，每段不超过 `maxTokens`。
 * @param {{fromSeq?:number, tail?:number, tokensPerEvent?:number|null, maxTokens?:number, maxChunks?:number}} options
 * @returns {Array<{start:number, end:number, estTokens:number}>}
 */
export function planCloseoutChunks({
  fromSeq = 0,
  tail = 0,
  tokensPerEvent = null,
  maxTokens = CLOSEOUT_MAX_FOLD_TOKENS,
  maxChunks = 6,
} = {}) {
  const start0 = Number(fromSeq);
  const total = Number(tail);
  const per = Number(tokensPerEvent);
  if (!Number.isFinite(start0) || start0 < 0) return [];
  if (!Number.isFinite(total) || total <= 0) return [];
  if (!Number.isFinite(per) || per <= 0) return [];
  const chunkEvents = Math.floor(maxTokens / per);
  if (!(chunkEvents >= 1)) return [];
  const chunks = [];
  let cursor = start0;
  const end0 = start0 + total;
  while (cursor < end0 && chunks.length < Math.floor(maxChunks)) {
    const end = Math.min(end0, cursor + chunkEvents);
    chunks.push({ start: cursor, end, estTokens: Math.round((end - cursor) * per) });
    cursor = end;
  }
  return chunks;
}

// 宿主区间首尾都包含。先取并集再分段，独立的前段缺口和尾段不合并。
export function closeoutTargets(debt, closeout) {
  const ranges = [];
  // ★ CodeRabbit Round 62 (major 4): pendingSeqs helpers shared by the merge block below.
  const unionPendingSeqs = (...lists) => {
    const merged = [];
    for (const l of lists) if (Array.isArray(l)) merged.push(...l);
    const clean = [...new Set(merged.map(Number).filter(Number.isFinite))];
    return clean.length > 0 ? clean.sort((a, b) => a - b) : null;
  };
  const partPending = (src, lo, hi) => {
    if (!Array.isArray(src?.pendingSeqs) && src?.pendingIncomplete !== true) return {};
    const kept = Array.isArray(src?.pendingSeqs)
      ? src.pendingSeqs.map(Number).filter((s) => Number.isFinite(s) && s >= lo && s <= hi)
      : [];
    // ★ CodeRabbit Round 63 (major 3): a subset of an incomplete member set stays incomplete -
    //   carry the marker so the settle path never re-derives the balance from members alone.
    // ★ CodeRabbit Round 71 (major): the flag is BALANCE evidence - it survives even when the
    //   member list is empty or every listed member falls outside [lo,hi] (unknown members can
    //   remain), so normalParts carry it independently of pendingSeqs.
    return {
      ...(kept.length > 0 ? { pendingSeqs: [...new Set(kept)].sort((a, b) => a - b) } : {}),
      ...(src.pendingIncomplete === true ? { pendingIncomplete: true } : {}),
    };
  };
  // ★ 架构重构（镜像 PR #40 第二十二轮）：标记每个区间的**责任来源**。pureRedo=true 当且仅当区间
  //   完全来自 redoRanges（手动重做责任）；来自普通头/尾缺口或图末端尾段时为 false（自动补折责任）。
  //   合并重叠区间时取「与」：只有全部被并区间都承担手动重做责任，合并目标才是纯 redo。写回方据此
  //   区分责任，而不是从合并窗口的端点/计数反推来源（那会在普通缺口落入稀疏 redo 包络、或事件数
  //   恰等于 redo 计数时误判，丢失普通缺口的自动恢复责任）。
  const addGap = (gap, pureRedo = false, foldedSeqs = null, seqs = null) => {
    const from = Number(gap?.from ?? gap?.start);
    const events = Number(gap?.events);
    const end = Number(gap?.end ?? gap?.to ?? (from + events - 1));
    if (from > 0 && events > 0 && end >= from && Number.isFinite(end)) {
      const range = { from, end, events };
      // ★ inline 复审（Major，镜像 PR #40 第三十五轮）：额外槽目标附 foldedSeqs——引擎据此
      //   作为 excludeSeqs 传给 collectMessages，窗口选取跳过已折坐标。
    if (Array.isArray(foldedSeqs) && foldedSeqs.length > 0) range.foldedSeqs = foldedSeqs;
    // ★ CodeRabbit Round 62 (major 4): carry the gap's exact pending coords onto the target so
    //   merges and writeback rebuilds keep the front evidence alive across rounds.
    if (Array.isArray(gap?.pendingSeqs) && gap.pendingSeqs.length > 0) {
      const pending = [...new Set(gap.pendingSeqs.map(Number).filter(Number.isFinite))].sort((a, b) => a - b);
      if (pending.length > 0) {
        range.pendingSeqs = pending;
        if (gap.pendingIncomplete === true) range.pendingIncomplete = true;
      }
    }
    // ★ CodeRabbit Round 70 (major 1): the incompleteness flag is a property of the BALANCE
    //   evidence, not of the member list - after the listed members are all covered the list
    //   empties while the flag must survive (unknown members can remain), so targets carry it
    //   even without pendingSeqs.
    if (gap.pendingIncomplete === true) range.pendingIncomplete = true;
      // 仅在承担纯手动重做责任时附加 pureRedo:true；普通/合并缺口不带该字段，目标形状保持不变。
      if (pureRedo === true) range.pureRedo = true;
      // ★ CodeRabbit 第四十五轮（major 1）：redo 目标携带实发序号 seqs——引擎把采集限制到真实成员，
      //   而不是外包区间；合并发送的不相邻缺口之间的正文不会随重做目标重送摘要端点。
      if (Array.isArray(seqs) && seqs.length > 0) {
        const clean = seqs.map(Number).filter(Number.isFinite);
        if (clean.length > 0) range.seqs = clean;
      }
      ranges.push(range);
    }
  };
  // ★ CodeRabbit CLI Round 49 (minor): pass debt.gap's foldedSeqs (standalone tail carries the
  //   tail slot's exclusion evidence via debtOfGraph) so addGap keeps it.
  addGap(debt.gap, false, Array.isArray(debt.gap?.foldedSeqs) ? debt.gap.foldedSeqs : null);
  // 截断部分折痕的独立重做区间：与头尾未覆盖区间一起进入目标并集。foldedSeqs（已扣坐标）传入
  // 引擎排除集——保留余额的区间不再重选已折消息（CodeRabbit Round 49 inline minor）。
  for (const redo of Array.isArray(debt?.redoRanges) ? debt.redoRanges : []) addGap(redo, true, Array.isArray(redo?.foldedSeqs) ? redo.foldedSeqs : null, Array.isArray(redo?.seqs) ? redo.seqs : null);
  // 同时有头尾缺口时，debt.gap 只给出前者。
  const tail = closeout?.offlineUncoveredTail;
  if (closeout?.offlineUncoveredHead?.events > 0 && (tail?.end ?? tail?.to) != null) addGap(tail, false, tail.foldedSeqs);
  // ★ 架构复审（Major，镜像 PR #40 第二十四轮）：第三槽位的独立普通缺口同样进入目标并集——
  //   它早于最近窗口起点，只有显式列出才能被后续轮次折掉。多段列表逐段列出。
  const extraSlots = Array.isArray(closeout?.offlineUncoveredExtra)
    ? closeout.offlineUncoveredExtra
    : (closeout?.offlineUncoveredExtra ? [closeout.offlineUncoveredExtra] : []);
  for (const extraGap of extraSlots) {
    if (extraGap?.events > 0) addGap(extraGap, false, extraGap.foldedSeqs);
  }
  // compactRegion 不写 foldMark。续折时跳过上次已有成功凭据的前缀。
  const through = closeout?.partial === true ? Number(closeout.chunkedThrough) || 0 : 0;
  // 完整日志核实的纯步骤尾段不会新增折痕，续折也应越过它。
  const tailThrough = Math.max(debt.lastFoldSeq ?? 0, through, Number(closeout?.offlineVerifiedThrough) || 0);
  const from = tailThrough + 1;
  // ★ inline 复审（Major，镜像 PR #40 第二十六轮）：图末端推导的尾债打来源标记——它下一轮仍会
  //   从 tailThrough+1 重建，写回时两槽饱和可安全丢弃；显式缺口没有标记，饱和时必须进多段列表。
  if (from <= debt.maxSeq) ranges.push({ from, end: debt.maxSeq, events: debt.maxSeq - from + 1, derivedTail: true,
    // ★ inline 复审（Minor，镜像 PR #42 第三十九轮 #7）：派生尾继承尾槽 foldedSeqs——引擎据此
    //   排除已折消息，避免额外槽转移继承后重送模型。
    ...(Array.isArray(tail?.foldedSeqs) && tail.foldedSeqs.length > 0 ? { foldedSeqs: tail.foldedSeqs } : {}) });
  const targets = [];
  for (const range of ranges.sort((a, b) => a.from - b.from)) {
    const prev = targets.at(-1);
    if (!prev || range.from > prev.end) {
      targets.push(range);
      continue;
    }
    // ★ 架构重构（minor，镜像 PR #40 第二十二轮）：混合合并（重做 + 普通缺口）时记录**普通责任的
    //   子区间**（normalParts，取合并前形状）。写回方据此只保留未处理的普通部分，而不是把整个合并
    //   包络登记成普通缺口——否则自动补折会把仅属重做责任的会话内容也送进当前模型（额外费用）。
    const prevRedo = prev.pureRedo === true;
    const rangeRedo = range.pureRedo === true;
    let normalParts;
    if (prevRedo !== rangeRedo) {
      normalParts = [];
      if (!prevRedo) {
        normalParts.push(...(Array.isArray(prev.normalParts) ? prev.normalParts : [{ from: prev.from, end: prev.end, events: prev.events, ...(Array.isArray(prev.foldedSeqs) && prev.foldedSeqs.length > 0 ? { foldedSeqs: prev.foldedSeqs } : {}), ...partPending(prev, prev.from, prev.end) }]));
      } else if (Array.isArray(prev.normalParts)) {
        normalParts.push(...prev.normalParts);
      }
      if (!rangeRedo) normalParts.push({ from: range.from, end: range.end, events: range.events, ...(Array.isArray(range.foldedSeqs) && range.foldedSeqs.length > 0 ? { foldedSeqs: range.foldedSeqs } : {}), ...partPending(range, range.from, range.end) });
    } else if (!rangeRedo && Array.isArray(prev.normalParts)) {
      // 混合目标继续并入普通区间：追加进普通责任子区间。
      normalParts = [...prev.normalParts, { from: range.from, end: range.end, events: range.events, ...(Array.isArray(range.foldedSeqs) && range.foldedSeqs.length > 0 ? { foldedSeqs: range.foldedSeqs } : {}), ...partPending(range, range.from, range.end) }];
    }
    const overlap = Math.min(prev.end, range.end) - range.from + 1;
    prev.events = Math.max(prev.events, range.events, prev.events + range.events - overlap);
    prev.end = Math.max(prev.end, range.end);
    // ★ inline 复审（Minor，镜像 PR #40 第三十六轮）：合并保留普通缺口的 foldedSeqs——extra-only
    //   会话 debt.gap 先生成不带排除集的目标、额外槽随后生成同区间带 foldedSeqs 的目标，合并若
    //   丢失排除信息，引擎无法排除已折消息、重复折叠。redo 责任坐标不并入排除集（与 redo 重叠
    //   的坐标可能仍需重折），故仅非 redo 区间合并其 foldedSeqs。
    // ★ CodeRabbit Round 67 (minor 1): a redo's OWN foldedSeqs are its ALREADY-deducted coords
    //   (not members to re-do) - union them too, or a normal-gap-first + redo merge loses the
    //   exclusion and re-sends the folded message (redo {foldedSeqs:[10]} + gap [10,20] must keep
    //   10 excluded). The ownRedoFolded strip filter below already keeps these on merged targets.
    if (Array.isArray(range.foldedSeqs) && range.foldedSeqs.length > 0) {
      prev.foldedSeqs = [...new Set([...(Array.isArray(prev.foldedSeqs) ? prev.foldedSeqs : []), ...range.foldedSeqs])];
    }
    // ★ CodeRabbit Round 62 (major 4): union pendingSeqs across merged targets - evidence from
    //   either side must survive the merge or an unrelated commit drops the front protection.
    {
      // ★ CodeRabbit Round 65 (major 2): capture prev's member state BEFORE overwriting
      //   prev.pendingSeqs with the union - reading it after the write made prevHasMembers
      //   always true when only `range` carried members, silently skipping the
      //   pendingIncomplete marker for exactly the legacy+members merge the flag exists for
      //   (head [10,20]x11 no members + tail [20,40]x2 pending [20,40] must stay incomplete).
      const prevHasMembers = Array.isArray(prev.pendingSeqs) && prev.pendingSeqs.length > 0;
      const mergedPending = unionPendingSeqs(prev.pendingSeqs, range.pendingSeqs);
      if (mergedPending) prev.pendingSeqs = mergedPending;
      // ★ CodeRabbit Round 63 (major 3): incompleteness is a property of the member set - the
      //   union of either-incomplete evidence stays incomplete.
      // ★ CodeRabbit Round 64 (major 1): the member union covers the merged balance only when
      //   EVERY balance-carrying source contributed members. One side with a member list plus one
      //   legacy side with only a range/balance would otherwise let the settle path re-derive the
      //   whole balance from the partial union and delete the other side's unexecuted
      //   responsibility (head [10,20]x2 pending [10,20] + tail [20,40]x21 no members -> merged
      //   [10,40]x22 with members [10,20] must stay incomplete).
      const rangeHasMembers = Array.isArray(range?.pendingSeqs) && range.pendingSeqs.length > 0;
      const mixedMemberEvidence = mergedPending !== null && prevHasMembers !== rangeHasMembers;
      if (prev.pendingIncomplete === true || range?.pendingIncomplete === true || mixedMemberEvidence) prev.pendingIncomplete = true;
    }
    // ★ CodeRabbit 第四十五轮（major 1/2）+ 第四十七轮（inline major）：两个纯 redo 目标合并时并集
    //   各自的实发序号 seqs。但只要任一方无 seqs（在线截断产生无成员记录），合并后的成员集就不完整
    //   ——若仍限制采集到 seqs，无 seqs 一方的坐标会被排除、其重做责任丢失。此时删除 seqs，让引擎
    //   回退区间采集，保留两部分的坐标采集（审查者认可「保留该区间的坐标采集」）。
    if (prevRedo && rangeRedo) {
      const prevHasSeqs = Array.isArray(prev.seqs) && prev.seqs.length > 0;
      const rangeHasSeqs = Array.isArray(range.seqs) && range.seqs.length > 0;
      if (prevHasSeqs && rangeHasSeqs) {
        prev.seqs = [...new Set([...prev.seqs, ...range.seqs])];
      } else {
        delete prev.seqs;
      }
    } else if (prevRedo !== rangeRedo) {
      // ★ CodeRabbit Round 53 (arch minor): mixed merge - carry the redo side's seqs onto the merged
      //   target so the engine's member whitelist (seqs ∪ normalParts) works in BOTH merge orders.
      //   Order A (prev=redo) already kept prev.seqs; order B (prev=normal) dropped range.seqs with
      //   the range object, leaving the merged target seqs-less and the whitelist off - the redo
      //   envelope's non-member body then entered the request.
      // ★ CodeRabbit Round 54 (minor): a chained merge (R1+N then +R2) leaves prev as a mixed target
      //   (pureRedo already deleted) that still carries R1's members - preserve them in the union
      //   instead of overwriting with R2's, or R1's pending redo members get excluded by the whitelist.
      //   And once ANY redo side lacked seqs the member evidence is incomplete: keep seqs dropped
      //   (tracked via redoMembersIncomplete, which persists across the chain) so a later precise
      //   range can't re-enable an incomplete whitelist.
      const prevHasSeqs = Array.isArray(prev.seqs) && prev.seqs.length > 0;
      const rangeHasSeqs = Array.isArray(range.seqs) && range.seqs.length > 0;
      const redoMissingSeqs = (prevRedo && !prevHasSeqs) || (rangeRedo && !rangeHasSeqs) || prev.redoMembersIncomplete === true;
      if (redoMissingSeqs) {
        delete prev.seqs;
        prev.redoMembersIncomplete = true;
      } else {
        const mergedSeqs = new Set();
        if (prevHasSeqs) for (const s of prev.seqs) mergedSeqs.add(Number(s));
        if (rangeRedo && rangeHasSeqs) for (const s of range.seqs) mergedSeqs.add(Number(s));
        prev.seqs = [...mergedSeqs].filter(Number.isFinite);
      }
    }
    if (normalParts) {
      // ★ inline 复审（Minor，镜像 PR #40 第三十二轮）：普通责任子区间写回前归并重叠段——混合合并
      //   （重做 R=[40,60] + 尾 T=[50,80] + 派生 D=[50,100]）会让 normalParts 出现重叠的 [T,D]，
      //   retainOfflineTargets 逐段展开时重复登记。按 from 排序后合并相交/相邻段。
      const parts = [...normalParts].sort((a, b) => Number(a.from) - Number(b.from));
      const mergedParts = [];
      for (const part of parts) {
        const pFrom = Number(part.from);
        const pEnd = Number(part.end);
        const pEvents = Number(part.events) || 0;
        const partFolded = Array.isArray(part.foldedSeqs) ? [...new Set(part.foldedSeqs.map(Number).filter(Number.isFinite))] : [];
        const partPending = Array.isArray(part.pendingSeqs) ? [...new Set(part.pendingSeqs.map(Number).filter(Number.isFinite))] : [];
        const partPendingIncomplete = part.pendingIncomplete === true;
        const last = mergedParts.at(-1);
        if (last && pFrom <= Number(last.end)) {
          const lEnd = Number(last.end);
          const overlapSpan = Math.min(lEnd, pEnd) - Math.max(Number(last.from), pFrom) + 1;
          last.end = Math.max(lEnd, pEnd);
          last.events = Math.max(Number(last.events) || 0, pEvents, (Number(last.events) || 0) + pEvents - Math.max(0, overlapSpan));
          // ★ CodeRabbit Round 56 (minor): union the foldedSeqs when merging overlapping sub-intervals -
          //   dropping them lost the exclusion evidence, so retainOfflineTargets rebuilding the gap
          //   slot would re-send already-folded messages.
          if (partFolded.length > 0) {
            const lastFolded = Array.isArray(last.foldedSeqs) ? last.foldedSeqs.map(Number).filter(Number.isFinite) : [];
            last.foldedSeqs = [...new Set([...lastFolded, ...partFolded])];
          }
          // ★ CodeRabbit Round 63 (major 2): union pendingSeqs (+ the incompleteness marker) when
          //   merging overlapping sub-intervals - the foldedSeqs-only union dropped the exact
          //   member evidence and the rebuilt slot lost the front guard.
          const lastHasMembers = Array.isArray(last.pendingSeqs) && last.pendingSeqs.length > 0;
          if (partPending.length > 0) {
            const lastPending = Array.isArray(last.pendingSeqs) ? last.pendingSeqs.map(Number).filter(Number.isFinite) : [];
            last.pendingSeqs = [...new Set([...lastPending, ...partPending])].sort((a, b) => a - b);
          }
          const mixedPartEvidence = (lastHasMembers || partPending.length > 0)
            && lastHasMembers !== (partPending.length > 0);
          if (partPendingIncomplete || mixedPartEvidence) last.pendingIncomplete = true;
        } else {
          // ★ CodeRabbit Round 56 (minor): carry foldedSeqs into the new sub-interval (was dropped,
          //   losing the exclusion evidence when the write-back rebuilds the gap slot).
          // ★ CodeRabbit Round 71 (major): the incompleteness flag travels independently of the
          //   member list (partPending may be empty while the flag stands).
          mergedParts.push({ from: part.from, end: part.end, events: part.events, ...(partFolded.length > 0 ? { foldedSeqs: partFolded } : {}), ...(partPending.length > 0 ? { pendingSeqs: partPending } : {}), ...(partPendingIncomplete ? { pendingIncomplete: true } : {}) });
        }
      }
      prev.normalParts = mergedParts;
    }
    // 合并取「与」：只有全部被并区间都承担纯手动重做责任，合并目标才保留 pureRedo；否则删除，
    // 让普通缺口（含落入稀疏 redo 包络者）回到无标记形状，写回方不会把它当纯 redo 跳过。
    if (!(prevRedo && rangeRedo)) delete prev.pureRedo;
  }
  // ★ CodeRabbit 第四十二轮（inline major）：混合目标合并后从 foldedSeqs 移除落在 redo 区间内的坐标——
  //   普通额外缺口与 redo 区间合并后 pureRedo 被删、foldedSeqs 却保留；排除集若含 redo 区间内坐标，
  //   预选与正式折叠都会跳过它，随后 redo 扣减按完整覆盖把整条区间删掉，坐标既未重做也失去责任记录。
  //   移除 redo 区间内坐标让预选与正式收集同时生效；自动路径（ignoreRedo）不产生 redo 区间，行为不变。
  const redoRanges = Array.isArray(debt?.redoRanges) ? debt.redoRanges : [];
  if (redoRanges.length > 0) {
    // ★ CodeRabbit Round 61 (major 2): a no-seqs redo's own foldedSeqs are coordinates it has
    //   ALREADY deducted; they must stay excluded so they are never re-sent. When that redo merges
    //   with a normal gap, `pureRedo` is deleted and the range-based filter below would strip the
    //   redo's own foldedSeqs too. Distinguish them from the normal gap's foldedSeqs (which may
    //   block redo members and are the ones this filter is meant to remove).
    const ownRedoFolded = new Set();
    for (const r of redoRanges) {
      if (!Array.isArray(r?.foldedSeqs)) continue;
      for (const s of r.foldedSeqs) {
        const n = Number(s);
        if (Number.isFinite(n)) ownRedoFolded.add(n);
      }
    }
    for (const target of targets) {
      // ★ CodeRabbit Round 50 (arch minor): a pure-redo target's own foldedSeqs are its deducted
      //   coords (Fix C) — preserve them. This filter only strips NORMAL targets' foldedSeqs that
      //   fall inside a redo range (so redo members aren't excluded from the normal target); it
      //   must not delete the redo target's own exclusion evidence.
      if (target.pureRedo === true) continue;
      // ★ CodeRabbit Round 72 (minor 1): the two strips decide their OWN fields - a target
      //   with no foldedSeqs still needs its pendingSeqs filtered against redo ranges
      //   (normal gap [10,50] pending [10,30,50] + redo seqs [30] must drop 30 even though
      //   there is nothing to strip on the foldedSeqs side).
      if (Array.isArray(target.foldedSeqs) && target.foldedSeqs.length > 0) {
        const kept = target.foldedSeqs.filter((seq) => {
          const n = Number(seq);
          if (ownRedoFolded.has(n)) return true;
          return !redoRanges.some((r) => {
            // ★ CodeRabbit Round 48 (inline minor): redo carrying valid seqs — only remove the
            //   exclusion for actual redo members; a folded non-member (e.g. 50 between gaps
            //   1,100) stays excluded so it can't re-enter the model. Legacy no-seqs redo keeps
            //   range-based removal.
            if (Array.isArray(r?.seqs) && r.seqs.length > 0) return r.seqs.map(Number).includes(n);
            const from = Number(r?.from ?? r?.start);
            const end = Number(r?.end ?? r?.to);
            return Number.isFinite(from) && Number.isFinite(end) && n >= from && n <= end;
          });
        });
        if (kept.length === 0) delete target.foldedSeqs;
        else if (kept.length !== target.foldedSeqs.length) target.foldedSeqs = kept;
      }
      // ★ CodeRabbit Round 62 (major 4): mirror the foldedSeqs filter for pendingSeqs - a pending
      //   coord inside a redo range is redo responsibility (seqs-carrying redo: only actual members;
      //   legacy no-seqs redo: the whole envelope), not normal-gap evidence.
      if (Array.isArray(target.pendingSeqs) && target.pendingSeqs.length > 0) {
        const keptPending = target.pendingSeqs.filter((seq) => {
          const n = Number(seq);
          return !redoRanges.some((r) => {
            if (Array.isArray(r?.seqs) && r.seqs.length > 0) return r.seqs.map(Number).includes(n);
            const from = Number(r?.from ?? r?.start);
            const end = Number(r?.end ?? r?.to);
            return Number.isFinite(from) && Number.isFinite(end) && n >= from && n <= end;
          });
        });
        if (keptPending.length === 0) delete target.pendingSeqs;
        else if (keptPending.length !== target.pendingSeqs.length) target.pendingSeqs = keptPending;
      }
    }
  }
  const events = targets.reduce((sum, r) => sum + r.events, 0);
  const est = debt.tokensPerEvent === null ? null : Math.round(events * debt.tokensPerEvent);
  return { targets, tail: events, est, resume: through > 0, tailThrough };
}

// 按实际覆盖终点扣除本段。窗口内已记下的未折消息保留其真实条数和坐标，
// 仅追加尚未入账的目标。旧缺口与新增事件可能属于同一目标。
export function retainOfflineTargets(next, targets, coveredEnd, foldStart = 0) {
  // ★ 架构重构（Major，镜像 PR #40 第二十二轮）：缺口槽不再因重做区间覆盖而被驱逐。第十七/十八轮的
  //   驱逐建立在「残余重做会占住缺口槽」的前提上；写回层已把两种责任分离——截断重做只登记进
  //   redoRanges（offline-fold：截断区间独立保留，不再借用 offlineUncoveredTail），缺口槽只装真实
  //   未核实缺口。稠密重做只是手动重做责任，不是日志核验证据：删除被它包住的真实缺口会让自动补折
  //   永久失去对该尾部的恢复。残余重做目标由 pureRedo 来源标记跳过、不占用槽位，第十七轮要防的
  //   「重做挤占槽位、第三个显式目标被丢弃」从源头消失，驱逐随之移除。
  const accountedEnd = Math.max(coveredEnd, next.offlineUncoveredTail?.end ?? 0);
  // ★ 架构重构（minor，镜像 PR #40 第二十二轮）：混合合并目标只保留普通责任子区间。重做部分已由
  //   redoRanges 承载；把整个合并包络登记成普通缺口会让自动补折把仅属重做责任的会话内容也送进
  //   当前模型（额外费用）。普通责任子区间由 closeoutTargets 在混合合并时记录（normalParts）。
  // 纯 redo 目标（来源标记 pureRedo）整体跳过：重做责任已由 redoRanges 承载，不重复登记为缺口，
  // 也不占用缺口槽位。普通缺口（含落入重做包络者）一律保留——自动补折忽略 redo，只有缺口槽能
  // 恢复它们。
  const expanded = [];
  for (const target of targets) {
    if (target.pureRedo === true) continue;
    expanded.push(...(Array.isArray(target.normalParts) ? target.normalParts : [target]));
  }
  // ★ CodeRabbit Round 49 (inline minor): gap-slot rebuilds must carry foldedSeqs (exclusion
  //   evidence) — otherwise folded messages between gaps lose their exclusion and re-enter the
  //   model next round. keepFolded attaches a target's foldedSeqs to a rebuilt range;
  //   unionFolded merges two slots' foldedSeqs when a range is merged into another.
  const keepFolded = (range, folded) => (Array.isArray(folded) && folded.length > 0 ? { ...range, foldedSeqs: [...folded] } : range);
  const unionFolded = (...lists) => {
    const merged = [];
    for (const l of lists) if (Array.isArray(l)) merged.push(...l);
    return merged.length > 0 ? [...new Set(merged)] : null;
  };
  // ★ CodeRabbit Round 62 (major 4) + Round 63 (major 3): attachPending mirrors the foldedSeqs
  //   helpers so gap-slot rebuilds carry (and range-filter) the exact pending coords - and the
  //   pendingIncomplete marker - instead of dropping them.
  const attachPending = (range, ...sources) => {
    const merged = [];
    let incomplete = false;
    let sawMembers = 0;
    let sawBalanceWithoutMembers = 0;
    for (const src of sources) {
      if (Array.isArray(src?.pendingSeqs) && src.pendingSeqs.length > 0) { merged.push(...src.pendingSeqs); sawMembers += 1; }
      else if (src !== null && src !== undefined) sawBalanceWithoutMembers += 1;
      if (src?.pendingIncomplete === true) incomplete = true;
    }
    // ★ CodeRabbit Round 71 (major): a flag-only source (no members at all) still marks the
    //   rebuilt range - returning early would drop the marker and re-enable jumps.
    if (merged.length === 0) return incomplete ? { ...range, pendingIncomplete: true } : range;
    const lo = Number(range.from);
    const hi = Number(range.end);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return range;
    const kept = [...new Set(merged.map(Number).filter(Number.isFinite))].filter((s) => s >= lo && s <= hi).sort((a, b) => a - b);
    // ★ CodeRabbit Round 64 (major 1): same mixed-evidence rule as the target merge - a member
    //   union beside a balance-only source does not cover the merged balance.
    const mixedSourceEvidence = sawMembers > 0 && sawBalanceWithoutMembers > 0;
    if (kept.length === 0) return (incomplete || mixedSourceEvidence) ? { ...range, pendingIncomplete: true } : range;
    return { ...range, pendingSeqs: kept, ...(incomplete || mixedSourceEvidence ? { pendingIncomplete: true } : {}) };
  };
  for (const target of expanded) {
    // ★ inline 复审（Minor，镜像 PR #40 第二十七轮）：写回现在只删除被本轮覆盖的额外槽条目、
    //   保留窗口外条目——若 retain 再按同一目标重新登记就会双份记账。精确同区间的目标跳过。
    const extrasNow = Array.isArray(next.offlineUncoveredExtra)
      ? next.offlineUncoveredExtra
      : (next.offlineUncoveredExtra ? [next.offlineUncoveredExtra] : []);
    if (extrasNow.some((entry) => Number(entry?.from) === Number(target.from) && Number(entry?.end) === Number(target.end))) {
      // ★ inline 复审（Minor，镜像 PR #40 第二十九轮）：跳过重复登记时仍要保住 partial——保留的
      //   额外槽欠账存在，完成状态不得与欠账相反（否则 chunkedThrough 被清、续折游标丢失）。
      next.partial = true;
      continue;
    }
    // ★ 架构复审（Major，镜像 PR #40 第十九轮）：目标扫描会跳过无输入的目标、改折更晚的目标。
    //   早于本次折叠窗口起点（foldStart）的目标这次根本没被折——它不能因为 end ≤ coveredEnd 就被
    //   当作「已覆盖」跳过，那是数据丢失（被跳过的普通头缺口就此退出自动恢复）。把这类被跳过的
    //   早期缺口独立保留回头缺口槽；头槽已占用且不相邻时不强行合并，留给下一轮按图重建。
    if (Number(target.end) < foldStart) {
      const tFrom = Number(target.from);
      const tEnd = Number(target.end);
      const tEvents = Number(target.events);
      if (!Number.isFinite(tFrom) || !Number.isFinite(tEnd) || tEnd < tFrom) continue;
      const head = next.offlineUncoveredHead;
      if (!head) {
        next.offlineUncoveredHead = attachPending(keepFolded({ from: tFrom, end: tEnd, events: tEvents }, target.foldedSeqs), target);
        next.partial = true;
      } else if (Number(head.end) + 1 === tFrom) {
        const mergedHeadFolded = unionFolded(head.foldedSeqs, target.foldedSeqs);
        next.offlineUncoveredHead = attachPending({ from: Number(head.from), end: tEnd, events: Number(head.events) + tEvents, ...(mergedHeadFolded ? { foldedSeqs: mergedHeadFolded } : {}) }, head, target);
        next.partial = true;
      } else if (!next.offlineUncoveredTail) {
        // ★ 架构复审（Major，镜像 PR #40 第二十轮）：头槽已占用且新缺口不与头槽相邻时，用空闲
        //   尾槽保存第二个被跳过的缺口。此前这里直接 continue，第二个不相邻目标既不进尾槽也不
        //   另行记录，成功提交后永久漏记（尾槽此时仍为空）。
        next.offlineUncoveredTail = attachPending(keepFolded({ from: tFrom, end: tEnd, events: tEvents }, target.foldedSeqs), target);
        next.partial = true;
      } else {
        // ★ 架构复审（Major，镜像 PR #40 第二十四轮）：头/尾槽都被占用且都不相邻时不得静默丢弃。
        //   该缺口早于本轮窗口起点，lastFoldSeq 不早于窗口终点，下一轮 closeoutTargets 不会再推导
        //   出它（debtOfGraph 也只读头/尾两槽），丢弃即永久退出自动恢复。
        // ★ inline 复审（Minor，镜像 PR #40 第二十五轮）：第三槽位改为**多段列表**——4 个以上独立
        //   早期缺口饱和三槽时仍不得静默丢弃，列表容量随需扩展；相邻段就地合并。
        const list = Array.isArray(next.offlineUncoveredExtra)
          ? next.offlineUncoveredExtra
          : (next.offlineUncoveredExtra ? [next.offlineUncoveredExtra] : []);
        const adjacent = list.find((entry) => Number(entry?.end) + 1 === tFrom);
        if (adjacent) {
          adjacent.end = tEnd;
          adjacent.events = Number(adjacent.events) + tEvents;
          const adjFolded = unionFolded(adjacent.foldedSeqs, target.foldedSeqs);
          if (adjFolded) adjacent.foldedSeqs = adjFolded;
          const mergedAdj = attachPending(adjacent, adjacent, target);
          if (mergedAdj !== adjacent) Object.assign(adjacent, { ...mergedAdj, from: adjacent.from, end: adjacent.end, events: adjacent.events });
        } else {
          list.push(attachPending(keepFolded({ from: tFrom, end: tEnd, events: tEvents }, target.foldedSeqs), target));
        }
        next.offlineUncoveredExtra = list;
        next.partial = true;
      }
      continue;
    }
    if (target.end <= accountedEnd) continue;
    const from = Math.max(target.from, accountedEnd + 1);
    const events = Math.min(target.events, target.end - from + 1);
    const tail = next.offlineUncoveredTail;
    if (tail && tail.end + 1 === from) {
      const mergedTailFolded = unionFolded(tail.foldedSeqs, target.foldedSeqs);
      next.offlineUncoveredTail = attachPending({ from: tail.from, end: target.end, events: tail.events + events, ...(mergedTailFolded ? { foldedSeqs: mergedTailFolded } : {}) }, tail, target);
    } else {
      if (tail) {
        const head = next.offlineUncoveredHead;
        if (head && (head.from !== tail.from || head.end !== tail.end)) {
          // ★ inline 复审（Major，镜像 PR #40 第二十六轮）：后方目标也受两槽限制——第三个不相邻
          //   目标此前被静默丢弃。写回刚清空的额外槽欠账若落到这一支，缺口早于最新折痕、下一轮
          //   不会再推导，永久退出自动恢复。图末端推导的尾债（derivedTail 标记）下一轮仍从
          //   tailThrough+1 重建，照旧丢弃；其余独立显式缺口进多段列表保留。
          if (target.derivedTail === true) continue;
          const list = Array.isArray(next.offlineUncoveredExtra)
            ? next.offlineUncoveredExtra
            : (next.offlineUncoveredExtra ? [next.offlineUncoveredExtra] : []);
          const adjacent = list.find((entry) => Number(entry?.end) + 1 === from);
          if (adjacent) {
            adjacent.end = target.end;
            adjacent.events = Number(adjacent.events) + events;
            const adjFolded = unionFolded(adjacent.foldedSeqs, target.foldedSeqs);
            if (adjFolded) adjacent.foldedSeqs = adjFolded;
            const mergedAdj = attachPending(adjacent, adjacent, target);
            if (mergedAdj !== adjacent) Object.assign(adjacent, { ...mergedAdj, from: adjacent.from, end: adjacent.end, events: adjacent.events });
          } else {
            list.push(attachPending(keepFolded({ from, end: target.end, events }, target.foldedSeqs), target));
          }
          next.offlineUncoveredExtra = list;
          next.partial = true;
          continue;
        }
        if (!head) next.offlineUncoveredHead = tail;
      }
      next.offlineUncoveredTail = attachPending(keepFolded({ from, end: target.end, events }, target.foldedSeqs), target);
    }
    next.partial = true;
  }
  // ★ inline 复审（Minor，镜像 PR #39 第三十七轮）：跳过纯 redo 目标后，若 redoRanges 仍有余额，
  //   完成状态不得与存储余额相反——否则回执 partial:false 但 redoRanges 仍有待重做坐标，
  //   chunkedThrough 被清、续折游标丢失。
  if (Array.isArray(next.redoRanges) && next.redoRanges.some((r) => r && Number(r.end) >= Number(r.from))) {
    next.partial = true;
  }
  // ★ CodeRabbit 第四十二轮（inline minor）：额外槽仍有余额时完成状态不得与余额相反。额外槽条目与尾缺口
  //   目标重叠合并后，retainOfflineTargets 会跳过终点不超已核验边界的合并目标（上方 target.end <=
  //   accountedEnd 一支）；若不按仍保留的 offlineUncoveredExtra 余额置 partial，chunkedThrough 会被按
  //   partial 为假删除，debtOfGraph 遂把已折区间重算为尾债。与上方 redoRanges 余额检查同理。
  const extraBalance = Array.isArray(next.offlineUncoveredExtra)
    ? next.offlineUncoveredExtra
    : (next.offlineUncoveredExtra ? [next.offlineUncoveredExtra] : []);
  if (extraBalance.some((e) => e && Number(e.events) > 0)) {
    next.partial = true;
  }
  if (!next.partial) delete next.chunkedThrough;
  return next.partial === true;
}

/**
 * 预检 + 切分合成一条链：给一张图，直接算出要折成哪几段。
 * @param {object} graph
 * @param {{maxTokens?:number, maxChunks?:number}} [options]
 * @returns {{est:number|null, tail:number, tailThrough:number, chunks:Array<{start:number,end:number,estTokens:number}>, remaining:Array<{from:number,end:number,events:number}>}|null}
 *          null = 不需要分段（或估不出来）
 */
export function planChunkedCloseout(graph, { maxTokens = CLOSEOUT_MAX_FOLD_TOKENS, maxChunks = 6 } = {}) {
  let debt = null;
  try {
    debt = debtOfGraph(graph);
  } catch {
    debt = null;
  }
  // ★ C520：**有前段缺口时，要压的是那个洞**（C519 之后 `tail` 可能已经是 0）。
  //   不处理的话：`closeoutExceedsLimit` 看到 tail=0 直接返回 null ⇒ 分段计划 0 段 ⇒
  //   这类会话永远补不了（真机 session-example：尾巴 0 事件、缺口 1,043k tok、0 段）。
  if (!debt) return null;
  const gap = debt.gap;
  const { targets, tail, est, resume, tailThrough } = closeoutTargets(debt, graph?.closeout);
  if (!tail || (!gap && !resume && !(est > maxTokens))) return null;
  const per = debt.tokensPerEvent;
  const chunkEvents = per > 0 ? Math.floor(maxTokens / per) : Infinity;
  const maxParts = Math.floor(maxChunks);
  const chunks = [];
  const remaining = [];
  // 图上有真实事件坐标（节点 seq）时优先按这些坐标切分：稀疏缺口里按 seq 跨度均分
  // 会造出不存在的起点/终点，并让每段实际事件数超过预算。
  const nodeSeqs = [...new Set(Object.values(graph?.nodes ?? {})
    .map((node) => Number(node?.seq))
    .filter((seq) => Number.isFinite(seq) && seq > 0))]
    .sort((a, b) => a - b);
  for (const { from, end, events } of targets) {
    const coords = nodeSeqs.filter((seq) => seq >= from && seq <= end);
    if (coords.length === events && chunkEvents > 0) {
      let index = 0;
      while (index < coords.length && chunks.length < maxParts) {
        const count = Math.min(chunkEvents, coords.length - index);
        chunks.push({ start: coords[index], end: coords[index + count - 1], events: count, estTokens: Math.round(count * per) });
        index += count;
      }
      if (index < coords.length) remaining.push({ from: coords[index], end, events: coords.length - index });
      continue;
    }
    // 稀疏缺口：按事件预算切分，再按比例映射到真实 seq 跨度。段数上限只截断，不扩大单段。
    const span = end - from + 1;
    let start = from;
    let planned = 0;
    while (planned < events && chunkEvents > 0 && chunks.length < maxParts) {
      const count = Math.min(chunkEvents, events - planned);
      const stop = from + Math.floor(span * (planned + count) / events) - 1;
      if (stop < start) break;
      chunks.push({ start, end: stop, events: count, estTokens: Math.round(count * per) });
      planned += count;
      start = stop + 1;
    }
    if (planned < events) remaining.push({ from: start, end, events: events - planned });
  }
  return { est, tail, tailThrough, chunks, remaining, ...(gap ? { gap } : {}) };
}

/**
 * 逐段执行（C296）：`fold` 由调用方注入 —— 这样"全部成功 / 中途抛错 / 时间用完"三种结局
 * 都能用假 fold 直接跑出来，不用造完整引擎夹具。
 *
 * @param {object} options
 * @param {Array<{start:number,end:number}>} options.chunks
 * @param {number} options.deadline 绝对时间戳（Date.now() 口径）
 * @param {(start:number, end:number, remaining:number) => Promise<unknown>} options.fold
 * @param {() => number} [options.now]
 * @returns {Promise<{folded:number, stopped:"done"|"deadline"|"error", error:unknown}>}
 */
export async function runChunkedCloseout({ chunks = [], deadline = 0, fold, now = Date.now } = {}) {
  let folded = 0;
  // ★ inline 复审（Major）：把每段截断状态带进 covered，供 applyCloseoutOutcome 只用
  //   “真正完整折成”的段去扣重做区间 / 推进缺口；截断段保留重做责任。
  const covered = [];
  for (const chunk of chunks) {
    const remaining = deadline - now();
    if (remaining <= 0) return { folded, stopped: "deadline", error: null, covered };
    try {
      // ★ C531：**"调用了"不等于"折了"**。宿主 `compactRegion` 可能安静地什么都不做
      //   （真机 1286ce28：closeout.folded=1，而 ledgerBudget 为 null、foldMarks 一条没多）。
      //   `fold` 返回 `{folded:false}` 就说明这一段是空转 ⇒ 不计入，并且停下来说明原因。
      const r = await fold(chunk.start, chunk.end, remaining);
      if (r !== null && r !== undefined && typeof r === "object" && r.folded === false) {
        return { folded, stopped: "no-op", error: null, covered };
      }
      folded += 1;
      covered.push({ start: chunk.start, end: chunk.end, events: chunk.events, truncated: r?.chunkTruncated === true });
    } catch (error) {
      return { folded, stopped: "error", error, covered };
    }
  }
  return { folded, stopped: "done", error: null, covered };
}

/**
 * ★ C369：分段收尾的**超时建议**。纯函数。
 *
 * 依据：真机 63 次 fold 的耗时中位 **11.7s**、p90 **19.0s**（C368）。
 * 而默认单会话收尾超时是 90s —— 6 段 × p90 = 114s **会超**。
 *
 * @param {number} chunks 段数
 * @param {number} timeoutMs 当前配置的超时
 * @param {number|null} p90Ms 真机 p90（拿不到就留 null，不瞎报）
 * @returns {{ok:boolean, worstMs:number|null, message:string}}
 */
export function closeoutTimeoutAdvice(chunks, timeoutMs, p90Ms) {
  const n = Math.max(1, Number(chunks) || 1);
  if (!Number.isFinite(p90Ms) || p90Ms <= 0) {
    return { ok: true, worstMs: null, message: "" };
  }
  const worstMs = Math.round(n * p90Ms);
  if (worstMs <= timeoutMs) return { ok: true, worstMs, message: "" };
  return {
    ok: false,
    worstMs,
    message: `分段 ${n} 段 × p90 ${(p90Ms / 1000).toFixed(1)}s = ${(worstMs / 1000).toFixed(0)}s > 超时 ${(timeoutMs / 1000).toFixed(0)}s：建议调大 closeoutTimeoutMs 或 closeoutMaxFoldTokens`,
  };
}

/**
 * ★ C370（K-23）：从 foldMark.ms 里取耗时分位数。纯函数，引擎与离线脚本共用。
 * 真机（63 次）：中位 11.7s / p90 19.0s / max 34.5s。
 * @param {number[]} values 毫秒
 * @returns {{n:number, median:number|null, p90:number|null, max:number|null}}
 */
export function foldDurationStats(values) {
  const ms = (values ?? []).map(Number).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (ms.length === 0) return { n: 0, median: null, p90: null, max: null };
  const at = (p) => ms[Math.min(ms.length - 1, Math.floor(ms.length * p))];
  return { n: ms.length, median: at(0.5), p90: at(0.9), max: ms[ms.length - 1] };
}

/**
 * ★ C370：从一批 foldMark 里算 p90（只看最近 `window` 条）。纯函数。
 * @param {Array<{ms?:number}>} marks
 * @param {number} [window]
 * @returns {number|null}
 */
export function recentFoldP90(marks, window = 20) {
  const list = (Array.isArray(marks) ? marks : []).slice(-Math.max(1, window));
  return foldDurationStats(list.map((m) => m?.ms)).p90;
}

// 从缺口两端扣除连续覆盖的成功段，不能越过未折的部分。老尾债没有坐标，只能按全部完成结算。
export function advanceGap(next, key, covered, complete) {
  // ★ inline 复审（Minor，镜像 PR #40 第二十五轮）：第三槽位是多段列表——逐段按同一覆盖证据
  //   结算，只保留仍有余额的段；全部结清则删除整个列表。
  if (Array.isArray(next[key])) {
    const survivors = [];
    for (const entry of next[key]) {
      next[key] = entry;
      advanceGap(next, key, covered, complete);
      if (next[key]?.events > 0) survivors.push(next[key]);
      else delete next[key];
    }
    if (survivors.length > 0) next[key] = survivors;
    else delete next[key];
    return;
  }
  const gap = next[key];
  if (!(gap?.events > 0)) return;
  const from = Number(gap.from ?? gap.start ?? (key === "offlineUncoveredHead" ? 1 : NaN));
  if (!Number.isFinite(from)) {
    if (complete) delete next[key];
    return;
  }
  let end = Number(gap.end ?? gap.to ?? (from + Number(gap.events) - 1));
  const originalEnd = end;
  let cursor = from;
  let events = Number(gap.events);
  const chunks = (Array.isArray(covered) ? covered : [])
    .filter((chunk) => chunk !== null && typeof chunk === "object"
      && Number.isFinite(chunk.start) && Number.isFinite(chunk.end) && chunk.end >= chunk.start)
    .slice()
    .sort((a, b) => a.start - b.start);
  let touched = false;
  // 稀疏缺口（事件数 < 坐标跨度）上一轮成功分段后 from 可能停在 chunk.end+1（下一真实事件坐标之前）；
  // 本轮第一段仍属于计划前缀，必须继续按 chunk.events 扣减，而不能当成只有后缀被覆盖（r3-00）。
  // 仅当覆盖区间自带真实 events 计数时才启用该推断：无 events 的普通覆盖不允许把单个尾段当整段前缀
  // （unverified finding：{from:10,end:60,events:6} 只覆盖 [50,60] 时不得清空整个缺口）。
  const sparseGap = events < end - from + 1;
  // ★ inline 复审（Minor，镜像 PR #41 第三十八轮）：完整包含缺口的成功覆盖已折过缺口内全部坐标，
  //   无需事件计数即可整体结清（Finding 2 的稀疏守卫只该拦部分相交的无证据段，不该拦完整包含）。
  if (sparseGap && chunks.some((chunk) => chunk.start <= from && chunk.end >= originalEnd
    && !(Number.isFinite(chunk.events) && chunk.events > 0))) {
    delete next[key];
    return;
  }
  // ★ inline 复审（架构，镜像 PR #39）：前缀推断需要**计划前缀证据**——gap.resuming 标记
  //   （分段推进痕迹）或段与 cursor 坐标衔接。孤立落在缺口中部/末端的段（如 redo/尾债目标，
  //   原始缺口无 resuming）不是计划前缀，当前缀扣会让 cursor 越过缺口终点而误删整条缺口；
  //   而稀疏缺口的合法计划段（按真实节点坐标切分，段间坐标可跳）靠 resuming 证据继续衔接，
  //   不会因起点晚于 from 被误拒。
  // ★ 架构复审（Major，镜像 PR #39 第十九轮）：resuming 只在「段未触及缺口终点」时才作为前缀证据。
  //   离线写回会给按日志消息坐标重建的头缺口打 resuming；下一轮若只提交缺口**末端**的段
  //   （chunk.start > from 且 chunk.end >= end），仅凭 resuming 就当前缀扣会让 cursor 越过终点、
  //   在仍有余额时删掉整条缺口，早于该段起点的消息既没折也没移交给重做。触及终点的尾段应交
  //   后端扣减分支（保留 [from, chunk.start-1] 的未覆盖前缀），不得走前缀分支。未触及终点的
  //   续段（第十六轮的稀疏合法分段）仍靠 resuming 衔接，行为不变。
  // ★ CodeRabbit Round 60 (major) / data-format fix: `pendingSeqs` on the gap carries the exact
  //   pending foldable message coords from the offline log (written by offline-fold.mjs). The
  //   resuming prefix jump must NOT step over any pending coord, because planChunkedCloseout
  //   segments by CHESS-NODE coords that differ from log message coords (gap [10,100], messages
  //   10/50/100, nodes 50/60/100 -> first chunk [50,60] starts after message 10). Legacy gaps
  //   without pendingSeqs keep the Round 16 sparse-continuation behavior (additive format change).
  const pendingSeqs = Array.isArray(gap?.pendingSeqs)
    ? gap.pendingSeqs.map(Number).filter(Number.isFinite) : null;
  const hasPending = Array.isArray(pendingSeqs) && pendingSeqs.length > 0;
  const remainingPending = (lo, hi) => hasPending
    ? pendingSeqs.filter((s) => s >= lo && s <= hi) : [];
  const frontBlocked = hasPending
    && remainingPending(from, Number(chunks[0]?.start) - 1).length > 0;
  const settlePending = (lo, hi, currentEvents) => {
    const left = remainingPending(lo, hi);
    return left.length > 0 ? Math.max(1, currentEvents, left.length) : Math.max(0, currentEvents);
  };
  // ★ CodeRabbit Round 66 (major 2): with INCOMPLETE member evidence the listed pendingSeqs
  //   cannot vouch for the unlisted span - a resuming/prefixStarted jump may step over an
  //   unlisted pending message (gap [10,100]x4 pending [100] incomplete, chunk [60,60] would
  //   push the front to 61 and orphan unlisted message 20). Only contiguous chunks
  //   (chunk.start <= cursor) may advance; jumps need complete evidence (or the legacy
  //   no-pendingSeqs path, unchanged).
  const jumpAllowed = gap.pendingIncomplete !== true;
  let prefixStarted = sparseGap && chunks.length > 0 && Number.isFinite(chunks[0].events) && chunks[0].events > 0
    && (Number(chunks[0].start) <= from
      || (gap?.resuming === true && Number(chunks[0].end) < end && !frontBlocked && jumpAllowed));
  for (const chunk of chunks) {
    if (chunk.end < cursor) continue;
    if (chunk.start > end) break;
    // 覆盖从缺口起点开始的前缀：新稀疏坐标分段按真实事件数（chunk.events）扣减，
    // 相邻分段的 seq 坐标可以不连续——covered 是计划前缀，中间没有未覆盖事件。
    // ★ inline 复审（Major，镜像 PR #39 CLI 审查发现 2）：坐标兜底（chunk.start<=cursor）也要受
    //   稀疏守卫——稀疏缺口缺事件数证据时坐标跨度会超扣（跨度 41 ≥ 余额 3 清空整条，未覆盖的尾部
    //   消息失去责任）。与下方尾分支守卫一致：无 events 的稀疏条目不按跨度结算，保留给有逐坐标证据
    //   的离线/收窄路径结算（引擎单段收尾 engine.mjs:2953 的 covered 只有起止坐标）。
    // ★ CodeRabbit Round 62 (major 1): the per-chunk guard - frontBlocked only protected the FIRST
    //   chunk; after it set prefixStarted, a later chunk could jump from cursor past a pending
    //   coord (chunks [10,10]+[60,60]+[100,100] vs pending [10,50,100] lost message 50). Check
    //   [cursor, chunk.start) for EVERY prefix-advancing chunk; continuous coverage without skips
    //   keeps advancing normally.
    const chunkSkipsPending = hasPending
      && remainingPending(cursor, Number(chunk.start) - 1).length > 0;
    if ((chunk.start <= cursor || (prefixStarted && jumpAllowed)) && !chunkSkipsPending
      && !(sparseGap && !(Number.isFinite(chunk.events) && chunk.events > 0))) {
      const coordCount = chunk.end - Math.max(chunk.start, cursor) + 1;
      const count = Number.isFinite(chunk.events) && chunk.events > 0
        ? Math.min(chunk.events, events)
        : Math.min(coordCount, events);
      events -= Math.max(0, count);
      cursor = chunk.end + 1;
      prefixStarted = true;
      touched = true;
      // ★ CodeRabbit Round 70 (major 2): a zero planned balance with EMPTY remaining members
      //   still does not prove settlement under INCOMPLETE evidence - the listed members cannot
      //   vouch for the unlisted span (gap [10,100]x3 pending [10] incomplete, chunk [10,30]x3
      //   reaches events 0 while [31,100] has no coverage evidence). Full-coordinate coverage
      //   (cursor > end) stays a valid settlement for all evidence kinds.
      if (cursor > end || (events <= 0 && gap.pendingIncomplete !== true && remainingPending(cursor, end).length === 0)) {
        delete next[key];
        return;
      }
      continue;
    }
    // 只在成功段正好对齐缺口尾部时从后端扣减（保留中间未覆盖的事件）。
    // 稀疏缺口且区间未携带 events 计数时无法判断尾段实际事件数：保守跳过，不清账。
    if (chunk.start > from && chunk.end >= end && !(sparseGap && !(Number.isFinite(chunk.events) && chunk.events > 0))) {
      const backEvents = Number.isFinite(chunk.events) && chunk.events > 0 ? Math.min(chunk.events, events) : Math.min(end - chunk.start + 1, events);
      events -= Math.max(0, backEvents);
      end = chunk.start - 1;
      touched = true;
      if ((events <= 0 && gap.pendingIncomplete !== true && remainingPending(cursor, end).length === 0) || end < cursor) {
        delete next[key];
        return;
      }
    }
  }
  if (touched || cursor > from || end < originalEnd) {
    // ★ CodeRabbit Round 66 (major 1): the final delete must not discard a gap whose member
    //   evidence still shows uncovered coords - planned node counts can reach 0 while real
    //   pending messages remain (gap [10,100]x3 pending [10,50,100], chunks [10,20]x2 +
    //   [30,30]x1 -> events 0 but messages 50/100 uncovered).
    if ((events <= 0 && gap.pendingIncomplete !== true && remainingPending(cursor, end).length === 0) || cursor > end) delete next[key];
    else {
      const left = remainingPending(cursor, end);
      if (left.length > 0) {
        next[key] = { ...gap, from: cursor, end, events: settlePending(cursor, end, events), resuming: true,
          pendingSeqs: [...new Set(left)].sort((a, b) => a - b) };
      } else {
        // ★ CodeRabbit Round 68 (minor 2) + Round 70 (major 1): an EMPTY remaining-member set
        //   must DROP the stale pendingSeqs - spreading {} over {...gap} keeps a covered member
        //   "to process" forever while folded evidence simultaneously excludes it. But KEEP
        //   pendingIncomplete: the flag means "the listed members do not vouch for the whole
        //   balance" - unknown members can remain after every listed one is covered, and losing
        //   the flag would re-enable the resuming jumps the flag exists to ban.
        const { pendingSeqs: _dropSeqs, ...rest } = gap;
        next[key] = { ...rest, from: cursor, end,
          events: gap.pendingIncomplete === true ? Math.max(1, events) : settlePending(cursor, end, events),
          resuming: true };
      }
    }
  }
}

/**
 * 在线分段收尾成功后，从 closeout.redoRanges 中扣除已完整成功的 covered 区间。
 * 优先用重做区间携带的真实可折 seqs；历史区间缺少 seqs 时按事件数（covered.events）
 * 与坐标重叠扣减，生成碎片只保留剩余事件计数，避免把纯步骤跨度重新记为欠账。
 */
function deductRedoRanges(redoRanges, covered) {
  const cuts = (Array.isArray(covered) ? covered : [])
    .map((chunk) => ({ start: Number(chunk?.start), end: Number(chunk?.end), events: Number(chunk?.events) }))
    .filter((chunk) => Number.isFinite(chunk.start) && Number.isFinite(chunk.end) && chunk.end >= chunk.start);
  let out = (Array.isArray(redoRanges) ? redoRanges : [])
    .filter((r) => r && Number.isFinite(Number(r.from)) && Number.isFinite(Number(r.end)) && Number(r.end) >= Number(r.from))
    .map((r) => ({
      from: Number(r.from),
      end: Number(r.end),
      events: Math.max(1, Number(r.events) || (Number(r.end) - Number(r.from) + 1)),
      ...(Array.isArray(r.seqs) ? { seqs: r.seqs.map(Number).filter(Number.isFinite) } : {}),
      // ★ CodeRabbit Round 57 (major): preserve membersUnconfirmed through the rebuild so an
      //   unconfirmed record stays recognizable for later member refinement / empty-cleanup.
      ...(r.membersUnconfirmed === true ? { membersUnconfirmed: true } : {}),
      // ★ CodeRabbit Round 60 (major): preserve foldedSeqs (exclusion evidence) through the rebuild.
      //   Dropping it lost the folded-coord evidence even for a DISJOINT online commit (the record is
      //   pushed unchanged from this mapped list), so the next offline round could re-send an
      //   already-folded message and re-deduct it from the balance.
      ...(Array.isArray(r.foldedSeqs) ? { foldedSeqs: r.foldedSeqs.map(Number).filter(Number.isFinite) } : {}),
    }));
  const stripSeqs = (r) => {
    const { seqs: _ignored, ...rest } = r;
    return rest;
  };
  // ★ CodeRabbit Round 78 (major 2): a shrunk fragment must only carry exclusion evidence
  //   relevant to its OWN [from, end] - spreading `...r` kept foldedSeqs coords outside the
  //   fragment, which then leaked into closeoutTargets' ownRedoFolded set and the engine's
  //   merged exclusion set (a fresh truncation re-taking that coord could stay excluded).
  //   Mirrors the offline-fold shrunkRedo helper.
  const shrinkFolded = (r, patch) => {
    const { foldedSeqs, ...rest } = r;
    const merged = { ...rest, ...patch };
    const folded = Array.isArray(foldedSeqs)
      ? [...new Set(foldedSeqs.map(Number).filter((s) => Number.isFinite(s) && s >= merged.from && s <= merged.end))]
      : [];
    return folded.length > 0 ? { ...merged, foldedSeqs: folded } : merged;
  };
  for (const cut of cuts) {
    const next = [];
    const cutSpan = cut.end - cut.start + 1;
    for (const r of out) {
      if (cut.end < r.from || cut.start > r.end) { next.push(r); continue; }
      const rSeqs = Array.isArray(r.seqs) && r.seqs.length > 0 ? r.seqs : null;
      if (rSeqs) {
        const remain = rSeqs.filter((seq) => seq < cut.start || seq > cut.end);
        if (remain.length === rSeqs.length) { next.push(r); continue; }
        if (remain.length === 0) continue;
        next.push(shrinkFolded(r, { from: Math.min(...remain), end: Math.max(...remain), events: remain.length, seqs: remain }));
        continue;
      }
      const overlapFrom = Math.max(r.from, cut.start);
      const overlapTo = Math.min(r.end, cut.end);
      if (overlapTo < overlapFrom) { next.push(r); continue; }
      const rEvents = Math.max(1, Number(r.events) || r.end - r.from + 1);
      if (overlapFrom === r.from && overlapTo === r.end) continue;
      const overlapSpan = overlapTo - overlapFrom + 1;
      const coveredEvents = Number.isFinite(cut.events) && cut.events > 0
        ? Math.max(1, Math.min(rEvents, Math.round(cut.events * overlapSpan / Math.max(1, cutSpan))))
        : overlapSpan;
      const remainEvents = Math.max(0, rEvents - coveredEvents);
      if (remainEvents === 0) continue;
      if (overlapFrom === r.from) {
        next.push(shrinkFolded(stripSeqs(r), { from: overlapTo + 1, events: remainEvents }));
      } else if (overlapTo === r.end) {
        next.push(shrinkFolded(stripSeqs(r), { end: overlapFrom - 1, events: remainEvents }));
      } else {
        const leftSpan = overlapFrom - r.from;
        const rightSpan = r.end - overlapTo;
        const leftEvents = remainEvents > 1
          ? Math.min(remainEvents - 1, Math.max(1, Math.round(remainEvents * leftSpan / Math.max(1, leftSpan + rightSpan))))
          : 0;
        const rightEvents = remainEvents - leftEvents;
        if (leftEvents > 0) next.push(shrinkFolded(stripSeqs(r), { end: overlapFrom - 1, events: leftEvents }));
        if (rightEvents > 0) next.push(shrinkFolded(stripSeqs(r), { from: overlapTo + 1, events: rightEvents }));
      }
    }
    out = next.filter((r) => r.end >= r.from && (r.events === undefined || r.events > 0));
  }
  return out;
}

/**
 * ★ C466：收尾折叠的**结局**怎么写回 `closeout`（纯函数，好测）。
 *
 * 由来（2026-11-03 真机验证单）：两次归档都记下了 `closeout`（source=archive、尾巴 7706 / 1069 事件），
 * 但 `foldMarks` 是 0、日志里只有 `compaction/start` 没有 `end`，另一次是上游 400 —— 
 * **"折了没有 / 失败了没有"在图上看不出来**，只能人去翻日志。这个函数把三种结局都写清楚：
 *
 *   · 折成功（分段）⇒ `folded = 段数`，并带 `chunkedChunks`；
 *   · 可折但没折（`result == null`）⇒ `folded = 0` + `foldNote: "nothing-to-fold"`；
 *   · 抛错/超时 ⇒ `folded = 0` + `foldError`（doctor 直接显示）。
 *
 * @param {object|null} closeout 现有 closeout（可为空）
 * @param {{tier?:string, folded?:number, chunks?:number, tailThrough?:number, covered?:Array<object>, remaining?:Array<object>}|null} result
 * @param {unknown} [error]
 * @param {number} [at]
 * @returns {object}
 */
/** ★ inline 复审（Minor，第九轮）：截断段不是已完成覆盖——不能用 deductRedoRanges 的
 *  事件比例估算去切旧重做区间（稀疏旧记录会被按比例扣光、不相交部分的坐标责任整条消失）。
 *  这里按纯坐标切割：保留旧区间在新段之外的坐标责任（带 seqs 时按剩余坐标过滤），
 *  新段与旧区间的并集只登记一次。
 */
function cutRedoByCoordinates(ranges, from, to) {
  const out = [];
  for (const r of Array.isArray(ranges) ? ranges : []) {
    const a = Number(r?.from);
    const b = Number(r?.end);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a || b < from || a > to) { out.push(r); continue; }
    const keepSeqs = (lo, hi) => (Array.isArray(r.seqs)
      ? r.seqs.map(Number).filter((sq) => Number.isFinite(sq) && sq >= lo && sq <= hi)
      : undefined);
    // ★ inline 复审（Minor，第十一轮）：剩余事件数依据已有证据计算——密集区间
    //   （events === 坐标跨度）用剩余跨度，否则会把已被新段接管的事件重复计入
    //   （redo[1,100,100] 切剩 [1,75] 仍记 100 ⇒ redoEvents=175 > 并集 150）。
    // ★ 架构复审（trivial，第十二轮）：稀疏区间（events < 跨度，无 seqs）按剩余跨度
    //   比例缩减——新截断段接管了旧区间的一部分坐标，保留段若继承原全量计数，重叠
    //   部分会与追加的新段重复计入（费用估计与排序权重虚高）。比例缩减只算剩余坐标
    //   的份额，仍保留下限 1 以维持坐标责任不被清零。
    const origEvents = Number(r.events);
    const dense = origEvents === b - a + 1;
    const remainEvents = (lo, hi) => {
      const span = hi - lo + 1;
      if (dense || !(Number.isFinite(origEvents) && origEvents > 0)) return Math.max(1, span);
      return Math.max(1, Math.round(origEvents * span / (b - a + 1)));
    };
    if (a < from) {
      const seqs = keepSeqs(a, from - 1);
      // ★ inline 复审（Major，镜像 PR #40 第十五轮）：原范围带精确 seqs 且过滤后为空 ⇒
      //   该碎片没有待重做事件，必须丢弃——比例回退会凭空造出无法清账的假债务。
      if (!(Array.isArray(r.seqs) && seqs !== undefined && seqs.length === 0)) {
        // ★ CodeRabbit Round 78 (major 2): keep foldedSeqs to the kept fragment only - a coord
        //   folded under the old envelope outside [a, from-1] (e.g. old [1,100] foldedSeqs [50]
        //   cut at [1,60]) must not leak into ownRedoFolded / the merged exclusion set, or a
        //   fresh truncation re-taking that coord could stay excluded from its redo.
        const { foldedSeqs: origFolded, ...rBase } = r;
        const foldedKept = Array.isArray(origFolded)
          ? [...new Set(origFolded.map(Number).filter((s) => Number.isFinite(s) && s >= a && s <= from - 1))]
          : [];
        out.push({ ...rBase, end: from - 1, events: Math.max(1, (Array.isArray(seqs) && seqs.length > 0) ? seqs.length : remainEvents(a, from - 1)), ...(seqs ? { seqs } : {}), ...(foldedKept.length > 0 ? { foldedSeqs: foldedKept } : {}) });
      }
    }
    if (b > to) {
      const seqs = keepSeqs(to + 1, b);
      if (!(Array.isArray(r.seqs) && seqs !== undefined && seqs.length === 0)) {
        const { foldedSeqs: origFolded, ...rBase } = r;
        const foldedKept = Array.isArray(origFolded)
          ? [...new Set(origFolded.map(Number).filter((s) => Number.isFinite(s) && s >= to + 1 && s <= b))]
          : [];
        out.push({ ...rBase, from: to + 1, events: Math.max(1, (Array.isArray(seqs) && seqs.length > 0) ? seqs.length : remainEvents(to + 1, b)), ...(seqs ? { seqs } : {}), ...(foldedKept.length > 0 ? { foldedSeqs: foldedKept } : {}) });
      }
    }
  }
  return out;
}

export function applyCloseoutOutcome(closeout, result, error = null, at = Date.now()) {
  const base = closeout !== null && typeof closeout === "object" ? closeout : {};
  const next = { ...base, foldAttempted: true, foldAt: at };
  if (error !== null && error !== undefined) {
    next.folded = 0;
    const message = error instanceof Error ? error.message : String(error);
    next.foldError = String(message).slice(0, 300);
    return next;
  }
  if (result === null || result === undefined) {
    next.folded = 0;
    next.foldNote = "nothing-to-fold";
    return next;
  }
  // ★ C474：`skipped` 说明"为什么没折"，必须写进 closeout —— 否则 folded:0 只能读成"没内容"
  if (typeof result.skipped === "string" && result.skipped !== "") {
    next.folded = 0;
    next.foldNote = `nothing-to-fold:${result.skipped}`;
    return next;
  }
  if (result.tier === "chunked") {
    const folded = Math.max(0, Number(result.folded) || 0);
    const chunks = Math.max(0, Number(result.chunks) || 0);
    next.folded = folded;
    next.chunkedFolded = folded;
    next.chunkedChunks = chunks;
    // 计划可能被 maxChunks 截断。旧结果没有 remaining，不能借此清掉已有的 partial。
    const covered = Array.isArray(result.covered) ? result.covered.slice(0, folded) : [];
    // ★ inline 复审（Major）：以 max-tokens 截断的在线段不是“完成”，不能用来扣重做区间 /
    //   推进头尾缺口，否则截断摘要被记成完整、重做责任被错误清除。只用未截断段扣减；
    //   截断区间保留重做责任，等下一轮真正折完。无截断标记时（旧回执/测试）全部参与，向后兼容。
    const foldableCovered = covered.filter((chunk) => !chunk || chunk.truncated !== true);
    // ★ CodeRabbit Round 72 (minor 3): two ADJACENT segments each extending past the gap
    //   boundaries jointly commit every gap coordinate ([1,60]+[61,120] vs gap [50,80]) -
    //   neither contains the gap nor lies fully within it, so the per-segment rules skipped
    //   both and the fully-committed gap kept its whole balance (re-sent next round). Take
    //   the UNION of non-truncated overlapping segments first: full union coverage settles
    //   the gap outright; a partial union keeps the existing conservative per-segment rules.
    //   Defined at function scope: the extra-slot loop and the narrowing block (sibling
    //   scopes) settle through the same helper.
    const unionCovers = (gFrom, gEnd) => {
      const spans = covered
        .filter((c) => c?.truncated !== true)
        .map((c) => [Number(c?.start), Number(c?.end)])
        .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e >= s && e >= gFrom && s <= gEnd)
        .sort((a, b) => a[0] - b[0]);
      let cursor = gFrom;
      for (const [s, e] of spans) {
        if (s > cursor) return false;
        if (e >= gEnd) return true;
        cursor = Math.max(cursor, e + 1);
      }
      return false;
    };
    for (const slotKey of ["offlineUncoveredHead", "offlineUncoveredTail"]) {
      const gap = next[slotKey];
      if (!(gap?.events > 0)) continue;
      const gFrom = Number(gap.from ?? gap.start ?? (slotKey === "offlineUncoveredHead" ? 1 : NaN));
      const gEnd = Number(gap.end ?? gap.to ?? (gFrom + Number(gap.events) - 1));
      if (!Number.isFinite(gFrom) || !Number.isFinite(gEnd) || gEnd < gFrom) continue;
      if (unionCovers(gFrom, gEnd)) delete next[slotKey];
    }
    // ★ inline 复审（Major）：advanceGap 的前缀推进不能吃到未完成的截断段，否则截断摘要被记成
    //   完整、重做责任被错误清除。deductRedoRanges 按坐标扣减，仍用全部未截断段。
    // ★ inline 复审（Minor，镜像 PR #40 第二十四轮）：按**每个缺口**筛选与其相交的成功段——无关的
    //   截断 redo（不与该缺口相交）不得阻止后方独立缺口用已完整提交的段结清；缺口**内部**遇到
    //   截断段时仍停止推进（截断段未完成，其后的段不得跨过它推进游标），不恢复全局无条件推进。
    const gapCovered = (key) => {
      // ★ inline 复审（Minor，镜像 PR #40 第二十五轮）：第三槽位多段列表取**并集**相交段——
      //   advanceGap 自身的区间守卫会忽略与该段无关的块，语义不变。
      const value = next[key];
      const gaps = Array.isArray(value) ? value : (value ? [value] : []);
      const ranges = [];
      for (const gap of gaps) {
        if (!(gap?.events > 0)) continue;
        // ★ inline 复审（Minor，镜像 PR #40 第二十七轮）：沿用 advanceGap 的头缺口默认起点规则
        //   （缺显式起点按 1），历史记录 {events:100} 不再被 NaN 过滤掉已提交前缀的扣减。
        const gFrom = Number(gap.from ?? gap.start ?? (key === "offlineUncoveredHead" ? 1 : NaN));
        // ★ inline 复审（Minor，镜像 PR #40 第二十五轮）：老记录可以只有 {from,events}——沿用
        //   advanceGap 的兼容规则用 from+events-1 推导终点，不直接拒绝（否则已提交前缀无法推进）。
        const gEnd = Number(gap.end ?? gap.to ?? (gFrom + Number(gap.events) - 1));
        if (!Number.isFinite(gFrom) || !Number.isFinite(gEnd) || gEnd < gFrom) continue;
        ranges.push([gFrom, gEnd]);
      }
      if (ranges.length === 0) return [];
      const selected = [];
      for (const chunk of covered) {
        const cStart = Number(chunk?.start);
        const cEnd = Number(chunk?.end);
        if (!Number.isFinite(cStart) || !Number.isFinite(cEnd) || cEnd < cStart) continue;
        if (!ranges.some(([lo, hi]) => cEnd >= lo && cStart <= hi)) continue;
        if (chunk && chunk.truncated === true) break;
        // ★ CodeRabbit Round 57 (major): head/tail gaps had the same over-deduction the extra slot
        //   already guards against (gapCoveredClipped). A segment extending beyond a gap without
        //   containing it carries events outside the gap; advanceGap deducts the full chunk.events
        //   and over-deducts the balance - deleting coverage that never happened and orphaning the
        //   uncovered coords (e.g. head [40,80]x41 hit by segment [1,50]x50 wipes all 41 though only
        //   [40,50] was covered). Settle only with a segment that fully contains a gap or lies fully
        //   within it; a partial-intersection segment preserves the balance for re-derivation.
        const settleable = ranges.some(([lo, hi]) => (cStart <= lo && cEnd >= hi) || (cStart >= lo && cEnd <= hi));
        if (!settleable) continue;
        selected.push(chunk);
      }
      return selected;
    };
    const complete = folded > 0 && folded === chunks && Array.isArray(result.remaining) && result.remaining.length === 0
      && foldableCovered.length === covered.length;
    advanceGap(next, "offlineUncoveredHead", gapCovered("offlineUncoveredHead"), complete);
    advanceGap(next, "offlineUncoveredTail", gapCovered("offlineUncoveredTail"), complete);
    // ★ inline 复审（Major，镜像 PR #40 第三十轮）：额外槽按**每个缺口与 chunk 的交集**结算——
    //   段从缺口之前开始时，未裁剪的 chunk.events 会超扣（min(50,41)=41 删掉只相交 11 个事件的
    //   缺口）。先按缺口区间裁剪 chunk（事件数取交集跨度内的证据上限），再逐段交给 advanceGap；
    //   保留稀疏区间按对应事件证据计数的行为。头/尾缺口维持原结算（其规划合并方式不同）。
    {
      const gapCoveredClipped = (gap) => {
        const gFrom = Number(gap.from ?? gap.start);
        const gEnd = Number(gap.end ?? gap.to ?? (gFrom + Number(gap.events) - 1));
        if (!Number.isFinite(gFrom) || !Number.isFinite(gEnd) || gEnd < gFrom) return [];
        const selected = [];
        for (const chunk of covered) {
          const cStart = Number(chunk?.start);
          const cEnd = Number(chunk?.end);
          if (!Number.isFinite(cStart) || !Number.isFinite(cEnd) || cEnd < cStart) continue;
          if (cEnd < gFrom || cStart > gEnd) continue;
          if (chunk && chunk.truncated === true) break;
          // ★ inline 复审（Major，镜像 PR #40 第三十二轮）：只结算**完整包含**在缺口内的段。部分
          //   落入的段其事件数覆盖缺口外坐标（交集中的消息数无逐坐标证据可知），结算它会把缺口
          //   超扣删除（额外缺口 {from:40,end:80,events:2} 消息在 40/80，段 {start:1,end:51,events:2}
          //   裁到 [40,51] 仍写 events:2 ⇒ advanceGap 删整段缺口、未覆盖的消息 80 失去恢复责任）。
          //   缺证据时跳过部分落入段、保留缺口余额；chunkedThrough 照常推进，下轮重建派生尾债。
          // ★ inline 复审（Minor，镜像 PR #42 第三十九轮发现 #6）：**完整包含缺口**的段（缺口整体
          //   落在段内，cStart<=gFrom && cEnd>=gEnd）已折入缺口全部消息，应放行结清——第三十二轮
          //   的超扣担忧只适用于单侧超出缺口的**部分相交**段，二者不同：前者的缺口被完全覆盖。
          const containsGap = cStart <= gFrom && cEnd >= gEnd;
          if (!containsGap && (cStart < gFrom || cEnd > gEnd)) continue;
          selected.push(chunk);
        }
        return selected;
      };
      const extraRaw = next.offlineUncoveredExtra;
      const extraEntries = Array.isArray(extraRaw) ? extraRaw : (extraRaw ? [extraRaw] : []);
      const survivors = [];
      for (const entry of extraEntries) {
        if (!(entry?.events > 0)) continue;
        // ★ CodeRabbit Round 72 (minor 3): joint full-coverage settlement for extra slots too -
        //   adjacent segments extending past the entry on both sides commit every coordinate.
        const eFrom = Number(entry.from ?? entry.start);
        const eEnd = Number(entry.end ?? entry.to ?? (eFrom + Number(entry.events) - 1));
        if (Number.isFinite(eFrom) && Number.isFinite(eEnd) && eEnd >= eFrom && unionCovers(eFrom, eEnd)) continue;
        next.offlineUncoveredExtra = entry;
        advanceGap(next, "offlineUncoveredExtra", gapCoveredClipped(entry), complete);
        if (next.offlineUncoveredExtra?.events > 0) survivors.push(next.offlineUncoveredExtra);
        else delete next.offlineUncoveredExtra;
      }
      if (survivors.length > 0) next.offlineUncoveredExtra = Array.isArray(extraRaw) ? survivors : survivors[0];
      else delete next.offlineUncoveredExtra;
    }
    // ★ inline 复审（Minor，第十二轮）：首个截断段之后的连续完整段已完整提交——从剩余
    //   缺口末端排除（只收窄 end，不推进起点，不跨过截断段），否则下一轮 closeoutTargets
    //   把缺口与截断 redo 合并后会重发已提交的后缀。头缺口与尾缺口都处理。
    {
      // ★ inline 复审（Minor，第十二轮）：首个截断段之后的连续完整段已完整提交——从剩余
      //   缺口中排除（头缺口与尾缺口都处理），否则下一轮 closeoutTargets 把缺口与截断 redo
      //   合并后会重发已提交的后缀。
      // ★ inline 复审（Major，镜像 PR #40）：排除只能依据**提交证据**——完整段已提交、
      //   截断段已登记 redo；本轮只提交了缺口首段且该段截断时，后续未执行的部分必须原样
      //   保留（不得因一个截断回执注销未执行的工作，旧实现从截断段起点裁掉整个缺口）。
      //   坐标 from 推进到最后一个重叠段之后（保留尾部未覆盖后缀），事件数按实际扣减。
      {
        // 只认有事件计数证据的段：无 events 的覆盖段实际消费多少事件未知，
        // 按坐标跨度兜底会把稀疏缺口超扣删掉（r03：单尾段 [50,60] 不得清空 [10,60]×6）。
        const committedRanges = covered
          .map((c) => ({ start: Number(c?.start), end: Number(c?.end), events: Number(c?.events), truncated: c?.truncated === true }))
          .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end >= r.start
            && Number.isFinite(r.events) && r.events > 0);
        const gapSlots = [];
        for (const key of ["offlineUncoveredHead", "offlineUncoveredTail"]) {
          if (next[key]?.events > 0) gapSlots.push({ key, gap: next[key] });
        }
        // ★ inline 复审（Minor，镜像 PR #40 第二十五轮）：第三槽位是多段列表——逐段参与排除，
        //   倒序处理保证列表内 splice 不打乱未处理段的索引。
        const extraSlotsNarrow = Array.isArray(next.offlineUncoveredExtra)
          ? next.offlineUncoveredExtra
          : (next.offlineUncoveredExtra ? [next.offlineUncoveredExtra] : []);
        for (const [extraIndex, extraEntry] of extraSlotsNarrow.entries()) {
          if (extraEntry?.events > 0) gapSlots.push({ key: "offlineUncoveredExtra", index: extraIndex, gap: extraEntry });
        }
        for (const slot of gapSlots.slice().reverse()) {
          const key = slot.key;
          const gap = slot.gap;
          // ★ inline 复审（Minor，镜像 PR #40 第二十七轮）：头缺口缺显式起点按 1（advanceGap 同规则），
          //   历史记录 {events:100} 不再因 NaN 整段跳过扣减。
          const gFrom = Number(gap.from ?? gap.start ?? (key === "offlineUncoveredHead" ? 1 : NaN));
          // ★ inline 复审（Minor，镜像 PR #40 第二十五轮）：老记录可以只有 {from,events}——
          //   沿用 advanceGap 的兼容规则用 from+events-1 推导终点，不直接拒绝。
          const gEnd = Number(gap.end ?? gap.to ?? (gFrom + Number(gap.events) - 1));
          if (!Number.isFinite(gFrom) || !Number.isFinite(gEnd) || gEnd < gFrom) continue;
          const writeBack = (value) => {
            if (slot.index === undefined) {
              if (value === undefined) delete next[key];
              else next[key] = value;
              return;
            }
            const arr = Array.isArray(next[key]) ? next[key] : [next[key]].filter(Boolean);
            if (value === undefined) arr.splice(slot.index, 1);
            else arr[slot.index] = value;
            if (arr.length > 0) next[key] = arr;
            else delete next[key];
          };
          // ★ CodeRabbit Round 72 (minor 3): joint full-coverage settlement - adjacent segments
          //   extending past the gap on both sides commit every gap coordinate even though
          //   neither passes the per-segment containment rules below (overlaps would come out
          //   EMPTY and skip the whole narrowing for a fully-committed gap).
          if (unionCovers(gFrom, gEnd)) { writeBack(undefined); continue; }
          // ★ inline 复审（Major，镜像 PR #40 第三十三轮）：额外槽只计**完整包含**在缺口内的
          //   已提交段——部分相交的段按整段 r.events 扣减会超扣（段 [1,50]×2 与额外缺口
          //   [40,80]×2 只相交 [40,50] 却扣 2 ⇒ newEvents=0 删整条缺口，消息 80 只由剩余 redo
          //   承担而自动补折用 ignoreRedo 不恢复）。头/尾槽的相交扣减语义不同，维持原状。
          const overlaps = committedRanges
            .filter((r) => (key === "offlineUncoveredExtra"
              ? r.start >= gFrom && r.end <= gEnd
              // ★ CodeRabbit Round 58 (major): head/tail must apply the same containment check the
              //   extra slot already has. Plain intersection re-accepts a partial-overlap segment that
              //   gapCovered just rejected; deducting its full events then deletes the gap and orphans
              //   the uncovered message (e.g. gap [40,80] msgs 40/80 hit by segment [1,51]x2). Settle
              //   only a segment that fully contains the gap or lies fully within it.
              : (r.start <= gFrom && r.end >= gEnd) || (r.start >= gFrom && r.end <= gEnd)))
            .sort((a, b) => a.start - b.start);
          if (overlaps.length === 0) continue;
          // ★ 架构复审（major，镜像 PR #39 第十六轮）：重叠段必须从缺口**起点**起就有着落才
          //   扣减。首个重叠段起点晚于 gFrom ⇒ 缺口前部 [gFrom, 首段起点) 没有任何提交/重做
          //   证据；规划器按棋谱节点选段、离线缺口按日志可折消息计数，两边条数相等不证明消息
          //   相同——此时按整段计划事件数扣减会误删前部消息（截断段的 redo 只承接其自身坐标，
          //   普通尾窗不回扫折痕之前的坐标）。前部未覆盖时整段跳过，交给 redo/后端扣减。
          if (Number(overlaps[0].start) > gFrom) continue;
          let deducted = 0;
          for (const r of overlaps) {
            const overlapSpan = Math.min(r.end, gEnd) - Math.max(r.start, gFrom) + 1;
            deducted += Math.min(r.events, overlapSpan);
          }
          const oldEvents = Number(gap.events) || (gEnd - gFrom + 1);
          let newEvents = Math.max(0, oldEvents - Math.min(deducted, oldEvents));
          // ★ CodeRabbit Round 62 (major 2): with exact member evidence, deduct by ACTUAL members
          //   (coords covered by a committed chunk - complete chunks folded them, truncated chunks
          //   hand them to the redo registered below), not by planned node counts. The reviewer's
          //   case: gap [10,100] events=3 pending [10,50,100], commits [10,10]x1 truncated +
          //   [60,60]/[100,100]x1 - planned deduction reaches 0 and deletes the gap while message
          //   50 was never covered. Member evidence keeps it.
          let pendingKeep = null;
          if (Array.isArray(gap?.pendingSeqs) && gap.pendingSeqs.length > 0) {
            pendingKeep = gap.pendingSeqs.map(Number).filter(Number.isFinite)
              .filter((s) => !overlaps.some((r) => Number(r.start) <= s && s <= Number(r.end)));
            // ★ CodeRabbit Round 63 (major 3): only a COMPLETE member set may re-derive the
            //   balance. A tail gap's pendingSeqs cover only log-KNOWN members while its balance
            //   also holds the unverified span beyond the log (marked pendingIncomplete by the
            //   writeback) - deriving events from members alone would let a truncated chunk
            //   covering the one known member delete the whole gap and drop the unverified span.
            //   Incomplete evidence keeps the legacy planned deduction; its uncovered members
            //   still flow through pendingWrite below as front evidence.
            if (gap.pendingIncomplete !== true) {
              newEvents = pendingKeep.length > 0 ? Math.max(1, pendingKeep.length) : 0;
            }
          }
          // ★ inline 复审（Minor，第十一轮）：截断段已被既有重做区间覆盖（含包含关系）时不再登记。
          // ★ 架构复审（minor，镜像 PR #39）：删除只看计数余额——覆盖只抵达缺口**末端**的回执
          //   不能删掉整条缺口：前部坐标没有提交证据，advanceGap 的后端扣减语义就是保留前部，
          //   后续补折也不会从普通尾部回扫折痕边界之前的坐标。from 只在从缺口起点起被**连续**
          //   覆盖时推进（保留中/尾部空洞之后的未提交部分）。
          // ★ CodeRabbit Round 68 (major 1): zero planned balance does not clear the gap while
          //   member evidence still shows uncovered coords (pendingKeep), and with INCOMPLETE
          //   evidence planned node counts can never prove settlement at all - chess-node counts
          //   ≠ log messages (gap [10,100]x3 pending [10,100] incomplete, commits [10,10]x1
          //   truncated + [20,20]x1 + [30,30]x1 reach newEvents=0 while message 100 is uncovered).
          //   Floor the balance with the remaining members; incomplete evidence keeps a minimal
          //   unverified balance instead of deleting (a later round with complete member evidence
          //   or the covered-full-gap shortcut settles it).
          const pendingFloor = pendingKeep !== null ? pendingKeep.length : 0;
          if (newEvents <= 0 && (pendingFloor > 0 || gap.pendingIncomplete === true)) {
            newEvents = Math.max(1, pendingFloor);
          }
          if (newEvents <= 0) { writeBack(undefined); continue; }
          const pendingWrite = (lo) => {
            if (pendingKeep === null) return {};
            const kept = pendingKeep.filter((s) => s >= lo && s <= gEnd);
            return kept.length > 0 ? { pendingSeqs: [...new Set(kept)].sort((a, b) => a - b) } : {};
          };
          let cursor = gFrom;
          let seenTruncated = false;
          // ★ CodeRabbit Round 65 (major 1): the truncated-chunk contiguity jump assumes the
          //   skipped span holds no uncommitted normal members. With COMPLETE member evidence the
          //   skippedMembers clamp below catches any listed member; with INCOMPLETE evidence
          //   (pendingIncomplete) unlisted members can hide in the skipped span, so the jump is
          //   unsafe and the cursor must stop at the first non-contiguous overlap like the
          //   non-truncated path does (gap [10,100]x4 pending [10] incomplete, commits
          //   [10,10]x1 truncated + [60,60]x1 - unlisted message 20 must keep its normal slot).
          const jumpAllowed = gap.pendingIncomplete !== true;
          for (const r of overlaps) {
            if (r.end < cursor) continue;
            if (r.truncated) seenTruncated = true;
            // ★ 架构复审（minor，镜像 PR #39 第十六轮）：首个截断段之后的已提交段即使坐标
            //   不连续也已完整提交（截断段坐标由 redo 承载、其后完整段已落盘），必须从普通
            //   缺口排除，否则下一轮按仍含该段的坐标范围重折已提交段。未遇截断段时保持连续
            //   性——孤立中段不推进游标（前部未覆盖证据不变）。
            if (r.start > cursor && (!seenTruncated || !jumpAllowed)) break;
            cursor = r.end + 1;
          }
          // ★ CodeRabbit Round 63 (major 1): the truncated-chunk skip must not jump the cursor
          //   over an uncovered member either. Reviewer's case: gap [10,150] pending
          //   [10,50,60,150], commits [10,10]x1 truncated + [60,60]x1 - member deduction keeps
          //   [50,150] but seenTruncated walks the cursor to 61 and pendingWrite(61) drops
          //   message 50. Clamp the cursor to the first skipped member; the written range keeps
          //   every remaining member.
          if (pendingKeep !== null) {
            const skippedMembers = pendingKeep.filter((s) => s < cursor && s >= gFrom);
            if (skippedMembers.length > 0) cursor = Math.min(...skippedMembers);
          }
          // ★ inline 复审（Minor，镜像 PR #40 第十五轮）：游标未推进（覆盖只在中/尾部）时
          //   也要保存已扣减的计数——否则已提交部分继续计入缺口欠账。游标推进时用推进后
          //   起点；推进本身是分段接管证据，打 resuming 供下一轮衔接判定。
          // ★ CodeRabbit Round 68 (minor 2): an EMPTY synced member set must DROP the stale
          //   pendingSeqs/pendingIncomplete fields - spreading {} over {...gap} keeps the old
          //   fields and a covered member stays both "to process" and "excluded" forever.
          // ★ CodeRabbit Round 69 (major): a NON-empty synced set must still spread over the
          //   whole gap - returning w alone dropped end/foldedSeqs/pendingIncomplete and the
          //   rebuilt gap [from,from+events-1] could no longer reach the remaining members
          //   (head {from:10,end:100,events:3,pending:[10,50,100]} + truncated [10,10]x1 wrote
          //   {from:11,events:2,pendingSeqs:[50,100]} with NO end:100, so closeoutTargets
          //   re-derived [11,12] and messages 50/100 fell outside every target). The empty
          //   branch below keeps dropping the stale fields.
          // ★ CodeRabbit Round 76 (minor 3): members covered by COMPLETE chunks this round that
          //   still lie inside the written remaining range must be recorded as foldedSeqs -
          //   offline collection excludes ONLY via foldedSeqs (pendingSeqs is not a collection
          //   whitelist), so member 100 (covered by the complete [100,100] chunk while the
          //   truncated [10,10] keeps the gap alive) would be re-sent next round. Truncated
          //   chunks' members belong to the redoRanges registered below, not here.
          const coveredByComplete = (Array.isArray(gap.pendingSeqs) ? gap.pendingSeqs.map(Number) : [])
            .filter((s) => Number.isFinite(s)
              && overlaps.some((r) => r.truncated !== true && Number(r.start) <= s && s <= Number(r.end)));
          const writeShape = (lo) => {
            const w = pendingWrite(lo);
            const base = w.pendingSeqs !== undefined ? { ...gap, ...w } : (({ pendingSeqs: _dropSeqs, ...rest }) => rest)(gap);
            const coveredHere = coveredByComplete.filter((s) => s >= lo && s <= gEnd);
            if (coveredHere.length > 0) {
              const priorFolded = Array.isArray(base.foldedSeqs) ? base.foldedSeqs.map(Number).filter(Number.isFinite) : [];
              base.foldedSeqs = [...new Set([...priorFolded, ...coveredHere])];
            }
            return base;
          };
          if (cursor > gFrom && cursor <= gEnd) writeBack({ ...writeShape(cursor), from: cursor, events: newEvents, resuming: true });
          else writeBack({ ...writeShape(gFrom), events: newEvents });
        }
      }
    }
    // 在线分段成功也可能是为重做截断区间而来：按 covered 扣除已完成部分，保留失败/未完成碎片。
    let remainingRedo = deductRedoRanges(base.redoRanges, foldableCovered);
    // ★ inline 复审（Major）：截断段必须持久化重做责任——deductRedoRanges 只扣既有区间、不新增。
    //   为不在既有重做区间内的截断段补记重做，否则无剩余计划时（单段/末段截断）closeoutSettles
    //   见 chunkedFolded>0 即认为已结清，下一轮会跳过截断段（漏折）。
    for (const chunk of covered) {
      if (!chunk || chunk.truncated !== true) continue;
      const from = Number(chunk.start);
      const to = Number(chunk.end);
      if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) continue;
      // ★ inline 复审（Minor）：截断段已被既有重做区间覆盖（含包含关系）时不再登记，
      //   否则 debtOfGraph 会把重叠部分重复计数、放大费用估计与补折排序权重。
      // ★ inline 复审（Minor，镜像 PR #40）：带 seqs 的旧区间不能凭坐标包络断定已承接——
      //   截断段可能覆盖缺口中不在 seqs 内的事件，包络跳过会让这些事件同时失去缺口和
      //   重做责任。带 seqs 时保守走正常登记 + 坐标切割路径。
      // ★ CodeRabbit Round 83 (major 2, question resolved - settlement rule): a truncated
      //   online segment INSIDE an existing no-seqs redo envelope is subsumed by that record;
      //   no separate record is registered. The old record keeps its foldedSeqs (e.g. [50] on
      //   [1,100]) and the engine keeps those coords excluded from redo input, because a
      //   foldedSeqs coord was already deducted by an EARLIER COMMITTED summary - its content
      //   is not part of the new chunk's unsent work, so the new truncation does not reopen
      //   it. The envelope's remaining coords (e.g. [40,60] minus 50) are still covered by the
      //   record, so the truncated segment's responsibility is not lost. (deductRedoRanges
      //   already filters foldedSeqs per shrunk fragment, Round 78.)
      if (remainingRedo.some((r) => !(Array.isArray(r?.seqs) && r.seqs.length > 0)
        && Number(r?.from) <= from && Number(r?.end) >= to)) continue;
      // ★ inline 复审（Minor，第九轮）：新截断段完整包含（或部分相交）旧重做区间时，
      //   先按坐标切掉相交部分再追加本段——否则旧 [1,40] + 新段 [1,60] 会累计出 100 条
      //   重做事件（实际并集只有 60）。用坐标切割而非 deductRedoRanges：截断段不是
      //   已完成覆盖，事件比例估算会把不相交部分的稀疏责任整条吞掉。
      // ★ CodeRabbit Round 58 (major): a truncated online segment carries no member seqs, so its
      //   planned event count is NOT a foldable-message balance. Register the coordinate
      //   responsibility with membersUnconfirmed (mirroring the single-segment and offline
      //   truncation paths) so a later complete log can confirm the members and settle it -
      //   otherwise the span is deducted as a message count and the record never clears.
      //   ★ CodeRabbit Round 73 (major): the membersUnconfirmed BALANCE must be the coordinate
      //   SPAN (to-from+1), never the planned chunk.events - a planned node count can settle
      //   to zero member-by-member (subtractRedoCuts deducts per SENT message) while budget
      //   skipping left mid-range tool messages unrefined, silently dropping their redo duty.
      //   The span is the conservative unconfirmed responsibility until a complete log confirms
      //   the members, matching the single-segment and offline truncation registrations.
      const chunkSeqs = Array.isArray(chunk.seqs) && chunk.seqs.length > 0 ? chunk.seqs.map(Number).filter(Number.isFinite) : null;
      remainingRedo = [
        ...cutRedoByCoordinates(remainingRedo, from, to),
        chunkSeqs !== null
          ? { from, end: to, events: chunkSeqs.length, seqs: chunkSeqs }
          : { from, end: to, events: to - from + 1, membersUnconfirmed: true },
      ];
    }
    delete next.redoRanges;
    delete next.truncatedRedo;
    if (remainingRedo.length > 0) next.redoRanges = remainingRedo;
    // ★ inline 复审（Minor，镜像 PR #40 第二十五轮）：额外槽余额计入 hasGap——否则 complete
    //   结清分支会删掉 partial/chunkedThrough，而额外槽欠账仍未结清，续折入口的 resume 失效。
    const extraBalance = Array.isArray(next.offlineUncoveredExtra)
      ? next.offlineUncoveredExtra.some((entry) => entry?.events > 0)
      : next.offlineUncoveredExtra?.events > 0;
    const hasGap = next.offlineUncoveredHead?.events > 0 || next.offlineUncoveredTail?.events > 0 || extraBalance || remainingRedo.length > 0;
    if (complete && !hasGap) {
      delete next.partial;
      // ★ 架构复审（trivial，第十轮）：在线结清也会删除 chunkedThrough——先把它转存为
      //   offlineVerifiedThrough（与离线写回同一证据通道），保住已提交边界；否则后续手动
      //   收尾会从更早折痕重建尾部、重发已提交的后缀。
      // ★ inline 复审（Minor，第十一轮）：转存边界必须包含**本轮** covered 的结束坐标——
      //   base.chunkedThrough 是上一轮的游标，本轮新提交的段（partial 分支才推进游标，
      //   complete 分支不执行）不在其中，结清后会从旧边界重发本轮已提交的段。
      const committedThrough = covered.reduce((mx, c) => Math.max(mx, Number(c?.end) || 0), 0);
      const settledThrough = Math.max(
        committedThrough, Number(base.chunkedThrough) || 0, Number(next.offlineVerifiedThrough) || 0,
      );
      delete next.chunkedThrough;
      delete next.foldError;
      delete next.foldNote;
      if (settledThrough > 0) next.offlineVerifiedThrough = settledThrough;
    } else if (folded < chunks || result.remaining?.length > 0 || hasGap) {
      next.partial = true;
      if (covered.length) {
        // 头缺口单独扣减。只有接上原尾段的成功区间才能推进游标，不能回退或跳过未覆盖段。
        const prior = base.partial === true ? Number(base.chunkedThrough) || 0 : 0;
        // 旧分段结果不带规划起点，优先沿用旧游标，否则从首个成功段开始。
        const plannedThrough = result.tailThrough ?? (prior || covered[0].start - 1);
        let through = Math.max(prior, plannedThrough);
        // ★ inline 复审（架构，minor）：游标按实际提交坐标推进——截断段的重做责任已单独持久化
        //   进 redoRanges（见上），游标不再停在截断点之前；否则下一轮会从截断点之前重新推导
        //   整段尾部，把截断段之后已提交的完整段再次送模型计费。截断段经 redoRanges 可靠重折
        //   （手动路径）；自动路径忽略重做是设计如此，尾部选窗不会重复发送已提交内容。
        for (const { start, end } of covered) {
          if (Number.isFinite(start) && Number.isFinite(end) && start <= through + 1 && end > through) through = end;
        }
        if (through > 0) next.chunkedThrough = through;
      }
    }
    // ★ C479：分段没折完必须留原因（deadline / error / 其它），否则 closeout 只剩一句 folded:0
    if (typeof result.stopped === "string" && result.stopped !== "") next.chunkStopped = result.stopped;
    if (typeof result.error === "string" && result.error !== "") next.foldError = result.error.slice(0, 300);
    else if (folded < chunks) next.foldNote = `chunked-incomplete:${folded}/${chunks}`;
    return next;
  }
  // ★ C572（审核发现，严重）：**离线结果以前落到这里，被写成 `folded: 1`** ——
  //   哪怕它 `folded:0 / stopped:"no-log"`、一段都没折。这正是 74 个"假成功"的生成器。
  //   离线结果必须按它自己的字段落账，尤其"零段不许折成 1"。
  if (result.tier === "offline") {
    const folded = Number(result.folded) || 0;
    next.folded = folded;
    if (typeof result.stopped === "string" && result.stopped !== "") next.foldNote = `offline:${result.stopped}`;
    // ★ C587（审核发现）：**别把真实的缺口抹掉**。以前只要 result.partial 不是 true 就删 partial，
    //   而 `offlineFoldOutcome` 只按 head/tail 算 partial、不看"上一轮留下的缺口还剩多少"
    //   ⇒ 一份"还有 300 事件缺口"的 closeout 会被删成"已结清"，与 `debtOfGraph` 相反。
    if (result.partial === true) next.partial = true;
    else if ("partial" in next && folded > 0 && !next.offlineUncoveredHead?.events && !next.offlineUncoveredTail?.events) delete next.partial;
    if (typeof result.coveredStart === "number") next.offlineCovered = { start: result.coveredStart, end: result.coveredEnd };
    if (typeof result.error === "string" && result.error !== "") next.foldError = result.error.slice(0, 300);
    if (folded > 0) next.foldOffline = true;
    return next;
  }
  next.folded = 1;
  // 普通折叠已成功：上一次失败/无内容的旧状态不能继续随成功结果落盘。
  delete next.foldError;
  delete next.foldNote;
  return next;
}
