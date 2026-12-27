/**
 * archive-fold.mjs —— **离线**给归档会话补一次摘要（C490）
 *
 * 由来（用户原话）：「需要的不是会话自己去压，而是归档的日志需要去调用**默认模型**压缩一次，
 * 这样就不用依赖对话模型」。
 *
 * 现在的收尾折叠挂在这条链上：归档事件 → `compactIfNeeded(agent)` → 要活着的 surface + 对话模型。
 * 归档后 session 已被摘除 ⇒ `no-foldable-span` ⇒ 尾巴永远压不了（真机 2026-11-03 验证）。
 *
 * 这个脚本绕开那条链：**直接读会话日志**（多帧 zstd，我们本来就会解），把尾部按预算拼成输入，
 * 用**独立的默认模型**跑一次摘要，结果写进我们自己的棋谱（foldMark + closeout）。
 *
 * 三条边界先说清楚（避免误解做了什么）：
 *   ① 我们**不动宿主的压缩历史** —— 宿主的 `session.v4.jsonl.zstd` 原样保留；
 *   ② 这里产出的是**我们账本上的一次折叠**：尾巴不再算欠账，摘要留在 `lastOfflineSummary`；
 *   ③ 重开会话时要不要把它注入回去，是下一步的事（本脚本只负责"压出来 + 记账"）。
 *
 * 用法：
 *   node scripts/archive-fold.mjs --session aa52f421            # 干跑：只打印将要发的输入
 *   node scripts/archive-fold.mjs --session aa52f421 --write    # 真调模型并写回棋谱
 *   node scripts/archive-fold.mjs --due --limit 2 --write       # 只补最旧的 2 个欠账
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeMultiFrameZstd } from "./session-scan.mjs";
import { loadSessionGraph } from "./graph-audit.mjs";
import { debtOfGraph } from "../src/rooms/closeout-backfill.mjs";
import { applyOfflineFoldToGraph, estimateTokens, foldBudgetFor } from "../src/rooms/offline-fold.mjs";
import { COLD_INPUT_PER_MTOK, OUTPUT_PER_MTOK, PEAK_MULTIPLIER, SUMMARY_OUTPUT_TOKENS } from "./backfill-plan.mjs";
import { measureFoldQuality } from "../src/rooms/fold-quality.mjs";
import { findSessionLogExactCandidates, sessionLogMatchesId } from "../src/rooms/zstd-log.mjs";

// ★ C490：默认用 `deepseek-flash`，**不用** `group/...`。
//   真机实测（2026-11-03）：`group/deepseek-v4.1-flash1017` 被路由到 wps-lingxi 上游，
//   那个上游**忽略 `thinking:{type:"disabled"}`** —— reasoning 会把 max_tokens 吃光、`content` 回 null；
//   `deepseek-flash` 走 trustoken，实测 reasoning_tokens=0，开关生效。
export const DEFAULT_MODELS = Object.freeze(["deepseek-flash"]);
export const DEFAULT_BASE_URL = "http://127.0.0.1:3425/v1";

/**
 * ★ C494：**用 DSH 的默认模型**，不是脚本自己挑一个。
 *
 * 由来（用户原话）：「压缩能调用 DSH 的默认模型就应该调用啊，为什么用离线压缩」——
 * 说得对：模型不该由我们用脚本另选。DSH 的默认模型写在 profile 的
 * `cordis.patch.yml` 里（条目 `agent-default-model`），我们照它来。
 *
 * 注意区分两件事，别混：
 *   · **模型**：这里解决 —— 读 profile 配置，拿 `agent-default-model.model`；
 *   · **可折区间**：离线要读日志才有 —— 归档后宿主的 session surface 已经没了，
 *     `compactIfNeeded` 拿不到区间（`no-foldable-span`），这跟用哪个模型无关。
 *
 * @param {string} home DSH_HOME
 * @returns {{provider:string|null, model:string|null, source:string}}
 */
// ★ C495：纯逻辑已搬进 src/rooms/offline-fold.mjs（脚本与引擎共用同一份）
import {
  readDefaultModel,
  collectMessages,
  coverageOf,
  uncoveredFoldable,
  repairMissingConstraints,
  renderFacts,
  buildOfflinePrompt,
  allConstraints,
  plainText,
} from "../src/rooms/offline-fold.mjs";

// 兼容导出：这些实现已经搬进 src/rooms/offline-fold.mjs，脚本这边只做转发
export { readDefaultModel, collectMessages, coverageOf, repairMissingConstraints, renderFacts, buildOfflinePrompt, allConstraints };

/* ────────────────────────── 主流程 ────────────────────────── */


/** 读会话日志 → 事件数组（坏行跳过）。 */
export function readSessionEvents(logFile) {
  let text;
  try {
    text = decodeMultiFrameZstd(fs.readFileSync(logFile)).text;
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split("\n")) {
    if (line === "") continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* 坏行跳过 */
    }
  }
  return out;
}

/**
 * ★ CodeRabbit 第三十九轮（#1）：脚本旧 findLogFile 用路径子串匹配（p.includes(sessionDirName)）：
 * 若另一个会话的目录名恰好包含目标 id 作子串，会先被匹配到，--write 会把别的会话内容发往端点。
 * 对齐引擎补折路径，改按会话目录名精确匹配（findSessionLogExactCandidates：目录名索引、标准日志名
 * 优先，不再把 sessions 路径里恰巧包含 id 的别的日志认进来）。
 * ★ CodeRabbit 第四十轮（#4）：精确目录可能列出多个候选（同会话多份副本）。旧实现只取排序后第一份
 * 再校验头——第一份头不匹配/正文为空时不会试下一份，操作者失去本来有效的副本。现逐个候选校验
 * 身份（logEventsTrusted）与可读性，返回第一份通过的；仍不做不安全的路径子串匹配。
 */
export function resolveSessionLogFile(home, sessionDirName) {
  for (const file of findSessionLogExactCandidates(home, sessionDirName)) {
    const events = readSessionEvents(file);
    if (events.length === 0) continue;
    if (!logEventsTrusted(events, sessionDirName)) continue;
    return file;
  }
  return null;
}

/**
 * ★ CodeRabbit 第三十九轮（#1）：会话头身份校验。日志首条是会话头时按引擎严格校验
 * （sessionLogMatchesId：id 必须绑定目标会话、且不得出现第二份会话头——防拼接日志）；
 * 无头（旧夹具/半截日志）不拦——目录名精确匹配已消除子串撞车的主要风险。
 */
export function logEventsTrusted(events, sessionDirName) {
  const first = Array.isArray(events) ? events[0] : null;
  if (first === null || typeof first !== "object" || first.type !== "session") {
    // ★ CodeRabbit Round 52 (arch major): a headless first event no longer means "trust blindly".
    //   Scan the WHOLE log for a session header bound to a DIFFERENT session - a spliced or
    //   misplaced copy carrying another session's header must not represent this session at the
    //   summary endpoint (the old code only ran this check when the first event was a session
    //   header). A genuine headless fixture (no foreign session header anywhere) stays trusted.
    return !(Array.isArray(events) && events.some((e) => e !== null && typeof e === "object"
      && e.type === "session" && typeof e.id === "string" && e.id !== "" && e.id !== sessionDirName));
  }
  // 无 id 的会话型噪声（旧夹具/半截日志）不是有效会话头，不拦；真实日志首条必为
  // {type:"session", id}，外来会话日志的 id 会被引擎校验拦下。
  if (typeof first.id !== "string" || first.id === "") return true;
  return sessionLogMatchesId(events, sessionDirName);
}

/**
 * ★ CodeRabbit 第四十轮（#3）：计算折叠窗口终点与是否夹取发送上界。
 * 引擎在首目标为显式头缺口时按有效缺口终点夹取；脚本此前只为 extraGapOnly 夹取，
 * 头缺口独占的会话会在预算容许时把头缺口之后已折过的正文一并送摘要端点。现头缺口
 * 会话同样夹到头缺口终点。尾缺口与普通会话维持原行为（图尾即日志尾，T64 语义）。
 * @param {object} debt debtOfGraph 结果
 * @param {object} graph 会话图
 * @returns {{ end: number, clamp: boolean }}
 */
export function foldSendBound(debt, graph) {
  if (debt?.extraGapOnly && debt.extraGapRange && Number.isFinite(Number(debt.extraGapRange.end))) {
    return { end: Number(debt.extraGapRange.end), clamp: true };
  }
  const head = graph?.closeout?.offlineUncoveredHead ?? {};
  const headEnd = Number(head.end ?? head.to);
  if (Number(head.events) > 0 && Number.isFinite(headEnd) && headEnd > 0) {
    return { end: headEnd, clamp: true };
  }
  return { end: debt?.maxSeq, clamp: false };
}

async function callModel({ baseUrl, apiKey, model, prompt, maxTokens, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(apiKey === "" ? {} : { authorization: `Bearer ${apiKey}` }) },
      // ★ 思考模式**默认开着**（官方《Thinking Mode》），而且 reasoning 也吃 max_tokens ——
      //   真机实测：max_tokens=16 全被 reasoning 吃掉，`content` 直接是 null。
      //   摘要这种"照事实改写"的活不需要思考，显式关掉，既省钱又不至于返回空。
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
        max_tokens: maxTokens,
        thinking: { type: "disabled" },
        // ★ C574：**给补账一个独立的 user_id**。官方《限速与隔离》逐字：
        //   「user_id 用于我们对您业务侧用户进行 KVCache 隔离，以进行隐私管理」。
        //   补账的输入是几万字符的长前缀（每段都不同），和交互会话共用 user_id 会**抢同一片缓存**；
        //   交互会话的前缀一旦被挤掉，下一次请求就要按全价重算 —— 那正是"折叠完反而更贵"的一种来源。
        //   补账是后台批处理，本来就该跟交互流量分开记账、分开占缓存。
        user_id: "gokifu-backfill",
        // ★ C578：**`reasoning_effort` 的档位不是"强度大小"，`none` 才是关闭开关**。
        //   官方 API 参考逐字：「none 关闭思考模式；low / high / max 开启思考模式」。
        //   所以 C576 里传 `low` 其实还是**开着**思考（只是低强度）。要省 reasoning 必须传 `none`。
        reasoning_effort: "none",
        stream: false,
      }),
      signal: controller.signal,
    });
    const json = await res.json().catch(() => null);
    if (res.ok === false) throw new Error(`${res.status}: ${JSON.stringify(json).slice(0, 300)}`);
    const text = json?.choices?.[0]?.message?.content ?? "";
    // ★ C490：空文本必须能自证 —— 打印 finish_reason 与 usage，否则只看到"返回空"没法排查
    return {
      text: String(text),
      usage: json?.usage ?? null,
      model: json?.model ?? model,
      finish: json?.choices?.[0]?.finish_reason ?? null,
      reasoningChars: String(json?.choices?.[0]?.message?.reasoning_content ?? "").length,
      raw: text === "" || text === null ? JSON.stringify(json).slice(0, 300) : null,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const get = (name, fallback) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
  };
  const home = env.DSH_HOME ?? "";
  if (home === "") {
    console.error("缺 DSH_HOME");
    return 2;
  }
  const write = argv.includes("--write");
  // ★ C494：默认跟 DSH 走（`agent-default-model`），脚本不再自选模型
  const dshDefault = readDefaultModel(home, env.DSH_PROFILE);
  const model = get("model", env.ARCHIVE_FOLD_MODEL ?? dshDefault.model ?? DEFAULT_MODELS[0]);
  console.log(`  模型来源：${env.ARCHIVE_FOLD_MODEL ? "环境变量 ARCHIVE_FOLD_MODEL" : dshDefault.model ? dshDefault.source : "内置兜底"}（${model}）`);
  const baseUrl = get("base", env.MAGPIE_BASE_URL ?? DEFAULT_BASE_URL);
  const apiKey = env.MAGPIE_API_KEY ?? "";
  const maxChars = Number(get("max-chars", 60_000));
  const limit = Number(get("limit", 1));
  const sessionsRoot = path.join(home, "chess-context", "sessions");

  // 选目标：--session 或 --due
  const targets = [];
  if (get("session", "") !== "") {
    const want = String(get("session", ""));
    const dir = fs.readdirSync(sessionsRoot).find((x) => x.includes(want));
    if (dir === undefined) {
      console.error(`找不到会话 ${want}`);
      return 2;
    }
    targets.push(dir);
  } else if (argv.includes("--due")) {
    // ★ C491：按尾巴**从大到小**（与 backfill-plan 的建议一致：先补欠得最多的），
    //   而不是读目录顺序 —— 那个顺序既不稳定也不公平。
    const due = [];
    for (const dir of fs.readdirSync(sessionsRoot)) {
      const file = path.join(sessionsRoot, dir, "graph.json");
      if (!fs.existsSync(file)) continue;
      try {
        const g = loadSessionGraph(file).graph;
        const d = debtOfGraph(g);
        if (d.due) due.push({ dir, tail: d.tail });
      } catch {
        /* 坏图跳过 */
      }
    }
    due.sort((a, b) => b.tail - a.tail);
    for (const x of due) targets.push(x.dir);
  }
  if (targets.length === 0) {
    console.log("没有目标（用 --session <id前缀> 或 --due）");
    return 1;
  }

  for (const dir of targets.slice(0, limit)) {
    const graphFile = path.join(sessionsRoot, dir, "graph.json");
    const { graph, deltaError, badTail } = loadSessionGraph(graphFile);
    const debt = debtOfGraph(graph);
    // ★ CodeRabbit 第四十二轮（major）：badTail/deltaError 表示增量接管不完整——只禁删旧增量不够。
    //   继续发送模型并提升基线会让保留的旧增量与新基线脱钩（base 哈希失配、不再配套），破坏可恢复
    //   组合；正常加载/重试不能替代人工恢复。在调用模型与提升基线前直接跳过该会话，保留原基线+增量
    //   组合待人工恢复。
    if (deltaError || badTail) {
      console.log(`  ✗ ${dir.slice(0, 16)} 增量重放不完整（${deltaError ? "deltaError" : "badTail"}），跳过发送与基线提升，保留原数据组合待人工恢复`);
      continue;
    }
    const logFile = resolveSessionLogFile(home, dir);
    // ★ C523：**活着的会话不要用脚本写**。真机教训（8cc34e32）：脚本写完，宿主那边把内存里的图
    //   一 flush 就覆盖回去了 —— 钱花了、什么都没留下。判据看日志 mtime：5 分钟内有写入就算活着。
    if (write && logFile !== null && logFile !== undefined) {
      try {
        const ageMin = (Date.now() - fs.statSync(logFile).mtimeMs) / 60_000;
        if (ageMin < 5 && !argv.includes("--force-live")) {
          console.log(`  ! ${dir.slice(0, 16)} 仍在跑（日志 ${ageMin.toFixed(1)} 分钟前还在写）—— 脚本写回会被宿主覆盖，跳过；确实要写加 --force-live`);
          continue;
        }
      } catch {
        /* stat 失败就不拦 */
      }
    }
    if (logFile === null) {
      console.log(`  ✗ ${dir.slice(0, 16)} 找不到会话日志，跳过`);
      continue;
    }
    const events = readSessionEvents(logFile);
    // ★ CodeRabbit 第三十九轮（#1）：外来会话日志拒用——会话头绑定别的会话或日志被拼接时，
    // 发往端点等于把错误内容计费写账。
    if (!logEventsTrusted(events, dir)) {
      console.log(`  ✗ ${dir.slice(0, 16)} 日志会话头未绑定目标会话（疑似错配/拼接），跳过`);
      continue;
    }
    // ★ C522：**有前段缺口就从缺口开始**（C519 把缺口计成欠账，脚本这边也要认，否则永远"没有欠账区间"）
    const rangeStart0 = debt.gap !== undefined && debt.gap !== null ? Number(debt.gap.from) : debt.lastFoldSeq === null ? 1 : debt.lastFoldSeq + 1;
    // ★ inline 复审（Major，镜像 PR #40 第三十三轮）：extra-only 会话（只有第三槽位、无头/尾缺口）
  //   的 debt.gap 此前是 {from:1,events:0} 占位，脚本拿 debt.gap.from 当起点、maxSeq 当终点会把
  //   缺口之外的已折历史重送模型。现在 debt 带 extraGapRange，按真实缺口包络处理。
  // ★ CodeRabbit 第四十轮（#3）：头缺口会话同样夹到头缺口终点（foldSendBound），与引擎对同类缺口的夹取一致。
  const { end: rangeEnd, clamp: clampSendEnd } = foldSendBound(debt, graph);
    // ★ C493：`--chunks N` 分段覆盖（**从头往后**），默认 1 段 = 只压尾部（与 C491 行为一致）
    const maxChunks = Math.max(1, Number(get("chunks", 1)) || 1);
    console.log(`== ${dir.slice(0, 16)} ==`);
    let cursor = rangeStart0;
    for (let chunkNo = 1; chunkNo <= maxChunks; chunkNo += 1) {
    const rangeStart = cursor;
    if (rangeEnd < rangeStart) break;
    // ★ C522：补缺口时必须**从头取**（否则 1 段模式永远只压尾巴）
    // ★ C532：一次都没折过的会话从**头部**开始（否则第一段从中间折，前段永远补不上）
    const fromHead = (debt.gap !== undefined && debt.gap !== null) || (Array.isArray(graph.foldMarks) ? graph.foldMarks.length : 0) === 0;
    // ★ C538：**把棋谱节点 id 带进消息**（引擎那条路已经这么做了，脚本这里漏了 ——
    //   于是脚本产出的摘要状态节点全是 `n?`，引用回溯不了）。
    const idBySeq = (() => {
      const map = new Map();
      for (const node of Object.values(graph?.nodes ?? {})) {
        const seq = Number(node?.seq);
        if (!Number.isFinite(seq) || typeof node?.id !== "string" || node.id === "" || map.has(seq)) continue;
        map.set(seq, node.id);
      }
      return map;
    })();
    // ★ 架构复审（镜像 PR #40 第三十六轮）：消息选取落实**发送边界**——extra-only 会话的窗口是
    //   [首缺口起点, 额外缺口包络末端]，只传起点不传终点时包络末端之外的同会话消息会随提示发给
    //   摘要端点。★ CodeRabbit 第四十轮（#3）：头缺口会话同样夹到头缺口终点（clampSendEnd），
    //   避免把头缺口之后已折过的正文一并发送；普通会话 rangeEnd=maxSeq 维持原行为（图尾即日志尾，
    //   T64 锁定的语义不变）。干跑不调用模型，--write 才发送。
    // ★ CodeRabbit 第四十一轮（#2 细化，取代第四十轮「先收集后过滤」）：extra-only 会话逐缺口收集。
    //   旧做法先按包络 [首缺口起点, 末缺口末端] 收集、再按成员资格过滤——缺口之间已折正文会先用尽
    //   字符预算（本轮没有可发消息），且 collectMessages 未拿到已折坐标、缺口内已折消息可被再次选中
    //   （反复发送并写折痕却不减少同一额外缺口余额，重试永远到不了后方待补消息）。现在每个缺口独立
    //   收集：缺口间内容根本不进候选（不占预算），各缺口自身的 foldedSeqs 作为 excludeSeqs 传入
    //   （缺口内已折不重选）。非 extra-only 会话维持单窗口收集。
    const extraSlotsRaw = debt.extraGapOnly ? graph?.closeout?.offlineUncoveredExtra : null;
    const extraSlots = Array.isArray(extraSlotsRaw) ? extraSlotsRaw : (extraSlotsRaw ? [extraSlotsRaw] : []);
    let collected;
    if (extraSlots.length > 0) {
      const perGapMessages = [];
      let perGapDropped = 0;
      // ★ CodeRabbit 第四十二轮（minor）：共享剩余预算——每缺口都用满 maxChars 会让合并正文超过操作者
      //   的 --max-chars（额外费用，且超端点限额时所有缺口一起失败且不写回）。现在每缺口按剩余预算收集，
      //   正文总量不超过 maxChars；用尽后后续缺口留待下轮（缺口余额仍在，不会丢）。
      let remainingBudget = maxChars;
      for (const g of extraSlots) {
        const from = Number(g?.from ?? g?.start);
        const end = Number(g?.end ?? g?.to);
        if (!Number.isFinite(from) || !Number.isFinite(end) || end < from) continue;
        if (remainingBudget <= 0) break;
        const r = collectMessages(events, {
          maxChars: remainingBudget,
          fromSeq: from,
          toSeq: end,
          excludeSeqs: Array.isArray(g?.foldedSeqs) && g.foldedSeqs.length > 0 ? g.foldedSeqs : null,
          idBySeq,
        });
        perGapMessages.push(...r.messages);
        perGapDropped += r.dropped;
        remainingBudget -= r.messages.reduce((n, m) => n + (m.text?.length ?? 0), 0);
      }
      collected = { messages: perGapMessages, chars: perGapMessages.reduce((n, m) => n + (m.text?.length ?? 0), 0), dropped: perGapDropped };
    } else {
      // ★ CodeRabbit Round 53 (arch minor): the NORMAL archive window selection must honour the
      //   same exclusion convention the engine already uses. An independent explicit tail gap can
      //   carry foldedSeqs (including coords the shared settler transferred from extra slots); the
      //   old code only passed excludeSeqs in the extra-only branch, so when the same kifu switched
      //   to normal archive windowing, previously-folded body text with exclusion records got
      //   re-sent. Collect foldedSeqs from tail + extra + redo (mirroring the engine's
      //   excludeFoldedSeqs) and pass them so folded coords stay excluded.
      const excludeSeqs = (() => {
        const set = new Set();
        const closeout = graph?.closeout ?? {};
        const extra = Array.isArray(closeout.offlineUncoveredExtra)
          ? closeout.offlineUncoveredExtra : (closeout.offlineUncoveredExtra ? [closeout.offlineUncoveredExtra] : []);
        const sources = [closeout.offlineUncoveredTail, ...extra, ...(Array.isArray(closeout.redoRanges) ? closeout.redoRanges : [])];
        for (const src of sources) {
          if (Array.isArray(src?.foldedSeqs)) for (const s of src.foldedSeqs) { const n = Number(s); if (Number.isFinite(n)) set.add(n); }
        }
        return set.size > 0 ? [...set] : null;
      })();
      collected = collectMessages(events, { maxChars, fromSeq: maxChunks > 1 || fromHead ? rangeStart : null, toSeq: clampSendEnd ? rangeEnd : null, excludeSeqs, idBySeq });
    }
    const messages = collected.messages;
    const chars = collected.chars;
    const dropped = collected.dropped;
    if (messages.length === 0) {
      // 候选区间里没有任何待补消息：跳过模型调用和折痕写入，保留原有欠账（不能写空摘要把欠账抹掉）。
      console.log(`  候选区间 ${rangeStart}-${rangeEnd} 没有待补消息，跳过模型调用与折痕写入`);
      if (maxChunks > 1) break;
      continue;
    }
    // ★ C491：**记录真正覆盖的区间**。预算只装得下尾部若干条消息，
    //   若把 `seqEnd` 写成整个欠账区间的末尾，等于宣称"这段都压过了" —— 剩下的就再也看不见了。
    // ★ C491：**没有可做区间就别写**。真机踩过：`--session` 强制重跑一个已结清的会话，
    //   rangeStart 会超过 rangeEnd，写出一条 `seqStart > seqEnd` 的反向 foldMark。
    if (rangeEnd < rangeStart) {
      console.log(`  没有欠账区间（${rangeStart}-${rangeEnd}），跳过`);
      continue;
    }
    const seqs = messages.map((m) => m.seq);
    const cov = coverageOf({ rangeStart, rangeEnd, seqs });
    // ★ C493：分段模式下"这一段"就是从 rangeStart 起的连续段 —— 第一帧可能比它晚 3 个 seq
    //   （中间是工具结果），不该因此报"前段未覆盖"。
    const start = maxChunks > 1 ? rangeStart : cov.start;
    const end = cov.end;
    const facts = renderFacts(graph, { start, end });
    const prompt = buildOfflinePrompt({ facts, messages, range: { start, end } });
    const foldableStatus = uncoveredFoldable(events, { rangeStart, rangeEnd, coveredStart: start, coveredEnd: end });
    const { uncoveredHead, uncoveredTail } = foldableStatus;
    console.log(
      `  段 ${start}-${end}（欠账区间 ${rangeStart}-${rangeEnd}` +
        `${uncoveredHead > 0 ? `，**前段 ${rangeStart}-${start - 1} 未覆盖（${uncoveredHead} 事件）**` : ""}` +
        `${uncoveredTail > 0 ? `，尾部还剩 ${uncoveredTail} 事件未覆盖` : ""}）` +
        ` · 消息 ${messages.length} 条（${chars} 字符${dropped > 0 ? `，更早的 ${dropped} 条未放` : ""}）`,
    );
    // ★ C580：**单价与补账计划同源**。这里原来写死 `0.028 / 0.28`（美元/百万 token），
    //   而官方（2026-11-06 核实）低谷是 **¥1 输入未命中 / ¥4 输出** ≈ $0.14 / $0.56 —— **低了 5 倍**，
    //   于是所有"这次大约多少钱"都被系统性低估。改成 import 计划脚本的常量（唯一口径）。
    const priceIn = Number(get("price-in", COLD_INPUT_PER_MTOK));
    const priceOut = Number(get("price-out", OUTPUT_PER_MTOK));
    // ★ C582：按语言估（官方：中文 0.6 tok/字、英文 0.3 tok/字），不再一律按 ASCII 算
    const estInTok = estimateTokens(prompt);
    const estOutTok = Number(get("est-out", SUMMARY_OUTPUT_TOKENS));
    const estCost = (estInTok / 1e6) * priceIn + (estOutTok / 1e6) * priceOut;
    console.log(
      `  输入合计 ${prompt.length} 字符（≈${estInTok} tok）· 估价 ≈ $${estCost.toFixed(4)}（低谷）` +
        ` / $${(estCost * PEAK_MULTIPLIER).toFixed(4)}（高峰）· 模型 ${model}`,
    );
    if (!write) {
      console.log("  （干跑：加 --write 才会真的调用模型并写回）");
      // ★ C493：干跑也要推进游标，否则分段模式会把同一段打印 N 遍
      cursor = end + 1;
      if (end >= rangeEnd) break;
      continue;
    }
    const startedAt = Date.now();
    let result;
    try {
      // ★ C560：**预算与引擎同一算法**（按输入自适应），不再固定 8192
      const maxTokensArg = foldBudgetFor(prompt, Number(get("max-tokens", 8192)));
      result = await callModelSafe({ baseUrl, apiKey, model, prompt, maxTokens: maxTokensArg, timeoutMs: Number(get("timeout", 180_000)) });
      // ★ C494：有些上游**忽略** `thinking:{type:"disabled"}`（真机：wps-lingxi 那路），
      //   reasoning 会把 max_tokens 吃光、`content` 回 null。这里自动**放大预算重试一次**。
      if ((result.text ?? "") === "" && result.finish === "length") {
        const bigger = maxTokensArg * 4;
        console.log(`  ↻ 被推理吃光（finish=length），放大到 ${bigger} 重试一次`);
        result = await callModelSafe({ baseUrl, apiKey, model, prompt, maxTokens: bigger, timeoutMs: Number(get("timeout", 180_000)) });
      } else if (result.finish === "length" && Number(result.usage?.reasoning_tokens ?? 0) > 0) {
        // ★ C576：**推理吃掉了大半预算，正文被截断**。真机（2026-11-06 fdd814b1）：
        //   `completion 8192 = reasoning 5372 + 正文 ~2820` —— 摘要正好撞顶被切，
        //   而"文本非空"让旧逻辑以为成功了。有 reasoning 时按它的实测值补足预算重试。
        const need = Math.min(32_768, maxTokensArg + Math.ceil(Number(result.usage.reasoning_tokens) * 1.2));
        console.log(`  ↻ 正文被推理挤掉（reasoning ${result.usage.reasoning_tokens}），放大到 ${need} 重试一次`);
        result = await callModelSafe({ baseUrl, apiKey, model, prompt, maxTokens: need, timeoutMs: Number(get("timeout", 180_000)) });
      }
    } catch (error) {
      console.log(`  ✗ 模型调用失败：${String(error?.message ?? error).slice(0, 200)}`);
      continue;
    }
    const ms = Date.now() - startedAt;
    let text = result.text.trim();
    if (text === "") {
      console.log(
        `  ✗ 模型返回空文本（finish=${result.finish ?? "?"} · reasoning=${result.reasoningChars ?? 0} 字符 · usage=${JSON.stringify(result.usage)}）`,
      );
      if (result.raw !== null) console.log(`    原始响应：${result.raw}`);
      continue;
    }
    // ★ C492：先把质量算一遍，缺的约束**逐字补回**（约束丢了比多几行更糟）
    const preQuality = measureFoldQuality({ graph, range: { start, end }, summaryText: text });
    // ★ C493：`quality.missingConstraints` 只给前 5 条（防止报告过长）——补回时要用**全量**，
    //   否则第 6 条照样丢（真机 cr=0.833 就是这么来的）。
    const allConstraints = [...new Set(Object.values(graph?.nodes ?? {}).flatMap((n) => (Array.isArray(n?.constraints) ? n.constraints : [])))];
    const stillMissing = allConstraints.filter((c) => !text.includes(c));
    let repaired = 0;
    if (stillMissing.length > 0) {
      const fixed = repairMissingConstraints(text, stillMissing);
      text = fixed.text;
      repaired = fixed.repaired;
      console.log(`  ⚠ 模型漏了 ${repaired} 条约束，已逐字补回`);
    }

    // ★ C523：**写回走共享实现**（引擎与脚本必须记同一套字段）。
    //   之前脚本自己写 `offlineUncoveredHead:{start,end,events}`，而 `debtOfGraph` 读的是 `from`
    //   ⇒ 缺口游标永远回到 1，补缺口原地打转。
    // ★ C539：事实块里的 id（死路/已验证边）跨整个会话，越界探针要放行
    const factsIds = (() => {
      const ids = new Set();
      for (const edge of Object.values(graph?.edges ?? {})) {
        if (edge?.result === "failure" || edge?.result === "success") ids.add(String(edge.id));
      }
      return ids;
    })();
    const quality = measureFoldQuality({ graph, range: { start, end }, summaryText: text, allowedIds: factsIds });
    const applied = applyOfflineFoldToGraph(
      graph,
      {
        chunks: [{
          start, end, text, quality, repaired, model: result.model, ms, usage: result.usage,
          // ★ CodeRabbit 第三十九轮（#3）：给共享结算器提供逐坐标消息证据 seqs/messages——缺 seqs
          //   时旧重做只能按坐标跨度保守近似扣减，未截断的完整段可能把并未真正重折的旧重做
          //   误销。与引擎 chunk 形状一致（offline-fold chunks.push：messages + seqs）。
          messages: seqs.length,
          seqs,
          // ★ 架构复审（镜像 PR #40 第三十六轮）：把模型的截断状态转交给共享结算器——否则最终
          //   响应明确截断（max-tokens/length）但正文非空时，写回扣完额外缺口余额却把该段当完整
          //   成果，既不登记新的重做、也不保护相交的旧重做，截断责任丢失。与引擎 chunk.finish 同口径。
          finish: typeof result.finish === "string" && result.finish !== "" ? result.finish : null,
        }],
        coveredStart: start,
        coveredEnd: end,
        // ★ inline 复审（Minor，镜像 PR #40 第三十一轮）：补齐逐坐标消息证据——额外槽收缩按
        //   实际折入的消息数扣减，脚本写回也要提供同一份证据（缺少时收缩会保守保留余额）。
        coveredSeqs: seqs,
        uncoveredHead,
        uncoveredTail,
        // ★ CodeRabbit Round 60 (major) / Round 61 (major 1): pass the same per-message front
        //   evidence the engine writeback produces, so script-side folds also write pendingSeqs
        //   and online advanceGap cannot jump past an uncovered front message.
        headSeqs: foldableStatus.headSeqs,
        tailSeqs: foldableStatus.tailSeqs,
        headFrom: foldableStatus.headFrom,
        headTo: foldableStatus.headTo,
        uncoveredTailStart: foldableStatus.uncoveredTailStart,
        uncoveredTailEnd: foldableStatus.uncoveredTailEnd,
      },
      { rangeStart, rangeEnd, previousGapEvents: debt.gap !== undefined && debt.gap !== null ? Number(debt.gap.events) : undefined, provider: "magpie", model: result.model },
    );
    void applied;
    // ★ CodeRabbit 第四十三轮（major）：原子基线写入——先写临时文件、再 rename 替换（复用持久层提交方式）。
    //   原地覆盖非原子：进程中断在覆盖中途会留下损坏不可解析的新基线，而绑定旧 base 哈希的旧增量无法
    //   单独重放；且此写入发生在增量清理之前，拦截不完整重放或修正清理结果都保护不了原基线。临时文件 +
    //   rename 让旧基线在 rename 提交点之前始终可加载，新基线只在提交点原子生效。
    const tmpGraphFile = `${graphFile}.tmp`;
    fs.writeFileSync(tmpGraphFile, JSON.stringify(graph, null, 1), "utf8");
    fs.renameSync(tmpGraphFile, graphFile);
    // ★ CodeRabbit 第四十轮（#5）：旧增量已随 loadSessionGraph 完整重放进新基线，必须同批清除——
    //   否则绑定旧基线哈希的残帧会被下一次只读降级检查当成「尾部残帧」拒绝（graph-audit C188：
    //   改写基线让 delta 帧 base 哈希失效 ⇒ 整份增量再也回放不了）。★ 第四十一轮（major）：清除的
    //   授权信号必须证明增量已**完整**接管——deltaError（无法回放）或 badTail（坏尾，加载器只返回
    //   已重放前缀、不设 deltaError）时都不清，避免删掉尚未完整回放、仍需人工恢复的恢复材料。
    //   协议写序：先基线后清增量（旧帧靠 baseHash 整体忽略）。
    if (!deltaError && !badTail) {
      const deltaFile = `${graphFile}.delta.jsonl`;
      try {
        if (fs.existsSync(deltaFile) && fs.statSync(deltaFile).size > 0) fs.rmSync(deltaFile, { force: true });
      } catch { /* 清除失败不阻断写回主流程；下一次只读检查会提示 */ }
    }
    console.log(`  ✓ [${chunkNo}/${maxChunks}] 已写回：段 ${start}-${end} · 摘要 ${text.length} 字符 · ${ms}ms · usage=${JSON.stringify(result.usage)}`);
    // 下一段从这段的末尾继续（分段模式）；单段模式到此为止
    cursor = end + 1;
    if (end >= rangeEnd) break;
    }
  }
  return 0;
}

/** fetch 在部分 Node 上是全局的；这里包一层，失败时给出可读错误。 */
async function callModelSafe(args) {
  return callModel(args);
}

const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  const code = main();
  if (code instanceof Promise) code.then((c) => (process.exitCode = c));
  else process.exitCode = code;
}
