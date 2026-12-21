/**
 * kifu-persist —— 落盘与增量协议（R01，A2-2，2026-10-30）
 *
 * 职责：把图写成三层树（`index.md` + `nodes/<id>.md` + `graph.json`）与增量帧
 * （`graph.json.delta.jsonl`）；读回时重放 delta、截断坏尾、**报**修复原因。
 * 本房间是**唯一**允许碰 `graph.json` 字节的地方。
 *
 * 从 `src/engine.mjs` 搬出（常量 / 路径推导 / #graph / #flush / #scheduleFlush / 预算落盘）。
 * 引擎侧只剩 delegate —— 它再也不能「顺手」改落盘语义。
 *
 * ★ 两处**唯一的行为变更**（迁移计划 §3.2，必须单列）：
 *   ① `load` 读不出 / 版本不符：返回 `{repaired:true, repairedReason}`（旧版静默建空图，无日志）；
 *   ② `flush` 失败：返回 `{ok:false, error, dirtyKept:true}`，**dirty 照旧不清**（旧版自己 warn）。
 *      日志级别由 R09 决定 —— 房间不 import 任何 logger。
 *
 * 写序是**崩溃安全契约**（`_ORDER`）：
 *   index.md（全量或追加）→ nodes/*.md → graph.json.tmp → rename → delta 清空/追加 → clearDirty
 * 任何并行/乱序实现都违约。
 *
 * 依赖：R00（`graph.mjs` 的纯函数，含 delta 帧编解码）、`node:fs`、`node:path`。
 * 禁止：`@deepseek-ai/*`、session 对象（只吃 `{id,cwd}`）、R09、R11。
 */

import nodeFs from "node:fs";
import nodePath from "node:path";
import {
  createGraph,
  fromJSON,
  toJSON,
  renderIndexMd,
  renderIndexAppend,
  renderNodeMd,
  sha,
  validate,
  peekDirty,
  clearDirty,
  deltaFromDirty,
  encodeDeltaFrame,
  decodeDeltaFrames,
  applyDelta,
  normalizeHistoryPending,
  normalizeHistoryHandoffs,
  markNodeDirty,
  markEdgeDirty,
  markNodeDeleted,
  markOrderAppend,
  invalidateGraphCaches,
  hasScalarChanges,
  dirtyNodeDocIds,
  GRAPH_COMPAT_VERSION,
} from "./kifu-model.mjs";

/** 预算指标文件名（键集合冻结，见契约 §2.9）。 */
export const LEDGER_BUDGET_FILE = "ledger-budget.json";

/** `index.md` 超过这个大小就全量重建（否则只追加增量段）。92KB 的大图允许涨到 ~2.8×。 */
export const INDEX_APPEND_LIMIT = 256 * 1024;

/** delta 压缩阈值：至少这么大，或超过基线的 20%（`max(DELTA_COMPACT_MIN, 基线×RATIO)`）。 */
export const DELTA_COMPACT_MIN = 64 * 1024;
export const DELTA_COMPACT_RATIO = 0.2;

/** 写序常量（测试断言用）。 */
export const _ORDER = ["index", "nodes", "graphTmp", "rename", "delta", "clearDirty"];

/** 会话 id → 安全目录名（与 engine 旧 `safeId` 逐字相同）。 */
export function safeSessionId(id) {
  const raw = String(id ?? "session").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
  // ★ C703（AB 甲组实测）：`".."` / `"."` 会穿出 `sessions/` —— `sessionPaths(root,"..").dir` 正好等于
  //   **棋谱根目录本身**，于是 `graph.json` 被写到 `chess-context/` 根上，跨会话互相覆盖。
  //   纯点号名字一律转义成下划线（真实会话 id 是 UUID，`..` 不可能是合法值）。
  if (raw === "" || /^[.]+$/.test(raw)) return String(raw).replace(/[.]/g, "_") || "session";
  return raw;
}

/** 棋谱根目录：`graphDir` 非空用它，否则 `<dshHome>/chess-context`。 */
export function graphRoot({ graphDir = "", dshHome = "" } = {}) {
  if (graphDir && graphDir.length > 0) return graphDir;
  return nodePath.join(dshHome, "chess-context");
}

/** 一个会话的六个落点（三层树 + delta + 预算文件）。 */
export function sessionPaths(root, sessionId) {
  const dir = nodePath.join(root, "sessions", safeSessionId(sessionId));
  const graphFile = nodePath.join(dir, "graph.json");
  return {
    dir,
    graphFile,
    deltaFile: `${graphFile}.delta.jsonl`,
    historyIncompleteFile: `${graphFile}.history-incomplete`,
    indexFile: nodePath.join(dir, "index.md"),
    nodesDir: nodePath.join(dir, "nodes"),
    budgetFile: nodePath.join(root, LEDGER_BUDGET_FILE),
  };
}

/** 每会话排他写入锁：引擎 flush / 恢复与 migrate 回灌共用同一把磁盘锁。 */
export const GRAPH_LOCK_NAME = "graph.json.lock";
export const GRAPH_LOCK_STALE_MS = 120_000;

export function graphLockPath(dir) {
  return nodePath.join(dir, GRAPH_LOCK_NAME);
}

/** 已结束操作释放锁失败时保留 (lockFile → token)，下次 acquire 可重试清理自己的遗留锁（r3-02）。 */
const pendingReleaseTokens = new Map();
/** 已结束闸门操作释放失败时保留 (gateFile → gateToken)，下次 acquireReclaimGate 先重试清理（w4-01）。 */
const pendingGateReleaseTokens = new Map();

/**
 * 原子排他创建完整文件：先把 payload 写进唯一临时文件，再用 hard link 原子链接到目标名。
 * 目标要么不存在（创建成功），要么已存在（EEXIST）；不会出现“文件已存在但内容尚未写完”的中间态。
 * 不支持硬链接的文件系统退回 O_EXCL 直接写。
 */
function writeExclusiveAtomic(file, payload) {
  const temp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  nodeFs.writeFileSync(temp, payload, "utf8");
  try {
    // 硬链接不可用/失败时直接报错，不退回“先建空文件再写内容”的不安全路径：否则进程在写完身份前
    // 中断会留下无法解析、且按所有权规则无法回收的锁/闸门（arch4）。调用方保留现有数据并返回错误。
    try {
      nodeFs.linkSync(temp, file);
      return true;
    } catch (error) {
      if (error?.code === "EEXIST") return false;
      const wrapped = new Error(`原子创建排他文件失败（${file}）：${String(error?.message ?? error)}`);
      wrapped.code = error?.code ?? "ELINK";
      throw wrapped;
    }
  } finally {
    try { nodeFs.rmSync(temp, { force: true }); } catch { /* 临时文件清理失败不影响结果 */ }
  }
}

function processAlive(pid) {
  if (pid === process.pid) return true;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; }
}

/**
 * 获取会话级写入锁（原子排他创建完整锁文件）。跨进程写方（引擎 flush / migrate 回灌）互斥。
 *
 * 所有权规则：
 *   · 持有进程仍存活（含当前进程）时绝不因超时回收——暂停/慢写入的持有者恢复后仍是唯一写方；
 *   · 只有持有进程已死，或无法解析的遗留锁且超过保守时限，才允许回收；
 *   · 回收通过 `.reclaim` 闸门串行化：闸门也原子创建（内容完整后才可见），无法确认持有者的闸门
 *     绝不删除；确认持有者已死时用 rename 原子取走并核对内容所有权，清理后重新竞争闸门；
 *   · 闸门内重读确认旧锁仍是同一失效锁才 unlink，释放闸门后才竞争创建新锁。
 * 冲突时返回 ok:false，由调用方保留现有数据。
 */
export function acquireGraphLock(dir, { staleMs = GRAPH_LOCK_STALE_MS } = {}) {
  const lockFile = graphLockPath(dir);
  try {
    nodeFs.mkdirSync(dir, { recursive: true });
  } catch (error) {
    return { ok: false, error: `棋谱写入锁目录不可用（${lockFile}）：${String(error?.message ?? error)}` };
  }
  const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  const payload = JSON.stringify({ pid: process.pid, at: Date.now(), token });
  const busyError = `棋谱会话正被其他写入方锁定（${lockFile}），已保留现有数据并拒绝提交`;
  const readLock = () => {
    let raw = null;
    let stat = null;
    try {
      raw = nodeFs.readFileSync(lockFile, "utf8");
      stat = nodeFs.statSync(lockFile);
    } catch (error) {
      if (error?.code === "ENOENT") return { missing: true };
      return { error };
    }
    let info = null;
    try { info = JSON.parse(raw); } catch { info = null; }
    const pid = info && Number.isSafeInteger(Number(info.pid)) && Number(info.pid) > 0 ? Number(info.pid) : null;
    const at = info && Number.isFinite(Number(info.at)) ? Number(info.at) : (stat?.mtimeMs ?? Date.now());
    return { raw, info, pid, age: Date.now() - at, alive: pid === null ? false : processAlive(pid) };
  };
  const reclaimable = (lock) => {
    if (lock.missing || lock.error) return false;
    if (lock.pid !== null) return lock.pid !== process.pid && !lock.alive; // 存活 PID 永不因超时被抢
    // 无法解析/无 pid 的旧遗留锁：新锁已原子创建不会出现半写；仅对确实损坏的旧文件用保守时限回收。
    return lock.info === null ? lock.age > Math.max(staleMs, 5_000) : lock.age > staleMs;
  };
  const gateFile = `${lockFile}.reclaim`;
  const acquireReclaimGate = () => {
    const gateToken = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const gatePayload = JSON.stringify({ pid: process.pid, at: Date.now(), token: gateToken });
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        if (writeExclusiveAtomic(gateFile, gatePayload)) return { ok: true, gateToken };
      } catch {
        return { ok: false };
      }
      // 闸门已存在：先确认其持有者 PID。无法解析/无 PID ⇒ 无法确认所有权，绝不删除（返回 busy）。
      let raw = "";
      try { raw = nodeFs.readFileSync(gateFile, "utf8"); }
      catch (error) { if (error?.code === "ENOENT") continue; return { ok: false }; }
      let info = null;
      try { info = JSON.parse(raw); } catch { info = null; }
      // w4-01：本进程已结束的闸门操作若上次释放失败（临时 EACCES 等），token 一致时先重试清理，
      // 否则存活 PID 会让闸门永远挡住本会话的后续写入。
      const pendingGateToken = pendingGateReleaseTokens.get(gateFile);
      if (pendingGateToken !== undefined && info?.token === pendingGateToken) {
        try {
          nodeFs.rmSync(gateFile, { force: true });
          pendingGateReleaseTokens.delete(gateFile);
          continue;
        } catch {
          return { ok: false };
        }
      }
      const pid = info && Number.isSafeInteger(Number(info.pid)) && Number(info.pid) > 0 ? Number(info.pid) : null;
      if (pid === null || processAlive(pid)) return { ok: false };
      // 持有者已死：rename 是对固定路径的原子 CAS。只有 rename 成功者能清理；随后核对取走的正是
      // 刚检查的那份闸门（raw 相同）；若误取到别人新建的新闸门，尽量原子 link 回去并退出。
      const claim = `${gateFile}.claim-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      try {
        nodeFs.renameSync(gateFile, claim);
      } catch (error) {
        if (error?.code === "ENOENT") continue;
        return { ok: false };
      }
      let movedRaw = null;
      try { movedRaw = nodeFs.readFileSync(claim, "utf8"); } catch { movedRaw = null; }
      if (movedRaw !== raw) {
        try { nodeFs.linkSync(claim, gateFile); } catch { /* 原位已有更新的闸门则保留它 */ }
        try { nodeFs.rmSync(claim, { force: true }); } catch { /* 清理失败不影响 */ }
        return { ok: false };
      }
      try { nodeFs.rmSync(claim, { force: true }); } catch { /* 死闸门清理失败则下轮 busy */ }
    }
    return { ok: false };
  };
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      if (writeExclusiveAtomic(lockFile, payload)) return { ok: true, lockFile, token };
    } catch (error) {
      return { ok: false, error: `无法获取棋谱写入锁（${lockFile}）：${String(error?.message ?? error)}` };
    }
    const observed = readLock();
    if (observed.missing) continue;
    if (observed.error) return { ok: false, error: `无法读取棋谱写入锁（${lockFile}）：${String(observed.error?.message ?? observed.error)}` };
    // r3-02：本进程先前释放失败且 token 仍是自己的锁 ⇒ 先重试清理，再重新竞争。
    const pendingToken = pendingReleaseTokens.get(lockFile);
    if (pendingToken !== undefined && observed.info?.token === pendingToken) {
      try {
        nodeFs.rmSync(lockFile, { force: true });
        pendingReleaseTokens.delete(lockFile);
        continue;
      } catch {
        return { ok: false, busy: true, error: busyError };
      }
    }
    if (!reclaimable(observed)) return { ok: false, busy: true, error: busyError };
    // 失效锁的回收：用独立闸门串行化；闸门内重读确认仍是同一失效锁，只移除旧锁（绝不 rename/移除新锁）。
    const gate = acquireReclaimGate();
    if (!gate.ok) return { ok: false, busy: true, error: busyError };
    try {
      const again = readLock();
      if (!again.missing && !again.error && reclaimable(again) && again.raw === observed.raw) {
        try { nodeFs.rmSync(lockFile, { force: true }); } catch { /* 下一轮原子创建会报告真实错误 */ }
      }
    } finally {
      try {
        const raw = nodeFs.readFileSync(gateFile, "utf8");
        let info = null;
        try { info = JSON.parse(raw); } catch { info = null; }
        if (info?.token === gate.gateToken) {
          try {
            nodeFs.rmSync(gateFile, { force: true });
            pendingGateReleaseTokens.delete(gateFile);
          } catch {
            // 闸门释放失败：记录已结束操作的 token，下次 acquireReclaimGate 核对同一 token 后重试清理。
            pendingGateReleaseTokens.set(gateFile, gate.gateToken);
          }
        }
      } catch (error) {
        if (error?.code !== "ENOENT") pendingGateReleaseTokens.set(gateFile, gate.gateToken);
      }
    }
    // 释放闸门后再参与原子排他竞争：只可能有一个写入方成功创建并持有新锁。
  }
  return { ok: false, busy: true, error: `棋谱写入锁竞争失败（${lockFile}），已保留现有数据并拒绝提交` };
}

/** 只释放自己持有的锁（核对 token，避免误删其他写入方新建的锁）；暂时失败登记待重试。 */
export function releaseGraphLock(lock) {
  if (lock === null || lock === undefined || lock.ok !== true) return false;
  let info = null;
  try {
    info = JSON.parse(nodeFs.readFileSync(lock.lockFile, "utf8"));
  } catch {
    // 读不到（临时 EACCES/IO 或文件已消失）：登记 token，下次 acquire 读到同一 token 时重试清理。
    pendingReleaseTokens.set(lock.lockFile, lock.token);
    return false;
  }
  if (info?.token !== lock.token) return false;
  try {
    nodeFs.rmSync(lock.lockFile, { force: true });
    pendingReleaseTokens.delete(lock.lockFile);
    return true;
  } catch {
    pendingReleaseTokens.set(lock.lockFile, lock.token);
    return false;
  }
}

/** 默认 fs port（可注入 —— 测试用假 port 断言写序，不碰真实磁盘）。 */
export function createFsPort(fs = nodeFs) {
  return {
    readFileSync: (p, enc) => fs.readFileSync(p, enc),
    writeFileSync: (p, text, enc) => fs.writeFileSync(p, text, enc),
    appendFileSync: (p, text, enc) => fs.appendFileSync(p, text, enc),
    renameSync: (a, b) => fs.renameSync(a, b),
    statSync: (p) => fs.statSync(p),
    existsSync: (p) => fs.existsSync(p),
    mkdirSync: (p, opts) => fs.mkdirSync(p, opts),
    rmSync: (p, opts) => fs.rmSync(p, opts),
    readdirSync: (p) => fs.readdirSync(p),
  };
}

/** 只有真正 ENOENT（或没有 error.code 时明确以 ENOENT 开头）才算文件缺失。 */
function isMissingFileError(error) {
  const code = error?.code;
  if (typeof code === "string" && code !== "") return code === "ENOENT";
  return /^ENOENT(?::|\s|$)/.test(String(error?.message ?? error ?? "").trim());
}

/** 直接重放到独立的磁盘图。applyDelta 可能部分写入后才抛错，只有此时才从基线重建成功前缀。 */
function replayFrames(graph, baseText, frames) {
  for (let i = 0; i < frames.length; i++) {
    try {
      applyDelta(graph, frames[i]);
    } catch (error) {
      const prefix = fromJSON(baseText);
      for (let j = 0; j < i; j++) applyDelta(prefix, frames[j]);
      return { graph: prefix, error, applied: i };
    }
  }
  return { graph, error: null, applied: frames.length };
}

/** 停写后、换旧版前只读检查所有活动棋谱。故意不调用有修复副作用的 load，任一状态不明即抛错。 */
export function checkV1Rollback(root, port = createFsPort()) {
  if (!root) throw new Error("缺少棋谱根目录，禁止降级");
  let ids;
  try {
    ids = port.readdirSync(nodePath.join(root, "sessions"));
  } catch (error) {
    throw new Error(`禁止降级，无法枚举会话目录（${error.message}）`, { cause: error });
  }
  if (!ids.length) throw new Error("未找到会话，请核对棋谱根目录，禁止降级");
  const checkHistory = (data) => {
    for (const key of ["historyHandoffs", "historyOrphans"]) {
      if (Object.hasOwn(data, key) && !(Array.isArray(data[key]) && data[key].length === 0)) throw new Error(key);
    }
    if (data.historyPending != null || data.historyBoundary != null) throw new Error("尚有待补历史");
  };
  for (const id of ids) {
    try {
      if (safeSessionId(id) !== id) throw new Error("无法识别的会话目录");
      const p = sessionPaths(root, id);
      const files = new Set(port.readdirSync(p.dir).map(name => name.toLowerCase()));
      if (files.has(nodePath.basename(p.historyIncompleteFile))) throw new Error("历史不完整标记仍在");
      if (files.has(`${nodePath.basename(p.graphFile)}.tmp`)) throw new Error("基线提交未完成");
      const text = port.readFileSync(p.graphFile, "utf8");
      const raw = JSON.parse(text);
      // fromJSON 会把合法的 v3 转为内存 v1，并清洗未知形态。必须先检查原始版本和交接字段。
      if (raw.version !== 1) throw new Error(`基线版本 ${raw.version}`);
      if (!raw.sessionId || safeSessionId(raw.sessionId) !== id) throw new Error("会话标识不匹配");
      if (Array.isArray(raw.nodes) || Array.isArray(raw.edges)) throw new Error("节点表或边表损坏");
      checkHistory(raw);
      const graph = fromJSON(text);
      if (files.has(nodePath.basename(p.deltaFile))) {
        const decoded = decodeDeltaFrames(port.readFileSync(p.deltaFile, "utf8"), sha(text).slice(0, 16));
        if (decoded.badTail || decoded.staleBase) throw new Error("delta 损坏或与基线不匹配");
        for (const frame of decoded.frames) {
          checkHistory(frame.scalars ?? {});
          applyDelta(graph, frame);
        }
      }
      const problems = validate(graph);
      if (problems.length) throw new Error(problems[0]);
    } catch (error) {
      throw new Error(`禁止降级，会话 ${id} 未通过检查（${error.message}）`, { cause: error });
    }
  }
  return { ok: true, checked: ids.length };
}

/**
 * 创建落盘 store。
 *
 * @param {object} options
 * @param {ReturnType<typeof createFsPort>} options.port   fs port（可假）
 * @param {string} options.root                            棋谱根目录
 * @param {(level: "warn"|"error"|"info", line: string) => void} [options.onWarn]  日志出口（房间自己不打日志）
 * @param {(step: string) => void} [options.onStep]       测试缝：每个写序阶段回调一次（生产不传）
 */
const pendingCutoffOf = (graph) => normalizeHistoryPending(graph?.historyPending) ?? 0;

export function createPersistStore({ port = createFsPort(), root = "", onWarn = () => {}, onStep = null, verifyOwner = false } = {}) {
  /** 每会话的基线哈希（16 位）—— delta 帧都带它；基线重写后旧帧自然失效。 */
  const baseHash = new Map();
  /** 已写过三层树的会话（2000 边时 4000 文件会卡事件循环，只首次与 fold 后写）。 */
  const treeWritten = new Map(); // session → last rendered entry point (no catalog or schemas)
  /** 已进入 graph.json/delta 但还没写过 nodes/<id>.md 的节点（fold 时补写）。 */
  const nodesPendingMd = new Map();
  /** 按图对象记录全量重写请求（同会话多个图对象互不影响）。 */
  const needsFullRewrite = new WeakSet();
  /** 明确截断/毒帧被隔离而丢过历史的图：缺失记录真正恢复前不能因一次基线替换清掉 incomplete。 */
  const historyTruncatedGraphs = new WeakSet();
  /** 已请求在下一份修复基线成功提交后删除历史不完整标记的图。 */
  const pendingHistoryMarkerClear = new WeakSet();
  const rollbackCompatBaseline = new Set();
  /**
   * 恢复门控按**图对象**绑定（而不是会话 ID）：同一会话可能被 load 出多个图对象，
   * 另一个对象成功读到 delta 不能解除仍缺增量的旧图的提交保护。
   */
  const graphRecovery = new WeakMap();
  /** session id → 当前不可读图数量（有限状态，绝不保存图对象强引用）。 */
  const unreadableBySession = new Map();
  /** 磁盘基线上已持久化 historyPending（回滚兼容保护，A1）。 */
  const historyPendingOnDisk = new Set();
  const markHistoryIncomplete = (p) => {
    port.writeFileSync(p.historyIncompleteFile, JSON.stringify({ version: 1 }), "utf8");
  };
  // 只隔离 load 确认损坏的那一份基线。重试期间若文件被替换，不能把另一份有效棋谱当坏图移走。
  function quarantineBadBaseline(p, pending) {
    let stage = "坏基线复核";
    try {
      const raw = port.readFileSync(p.graphFile);
      if (sha(raw.toString("utf8")) !== pending.hash) throw new Error("基线已变更，请重新加载");
      stage = "历史不完整标记写入";
      markHistoryIncomplete(p);
      stage = "坏基线备份";
      // rename 被占用时，重复 flush 不应无限生成备份。复用前确认备份仍与原文件逐字节一致。
      if (!pending.backup || !port.existsSync(pending.backup) || port.existsSync(`${pending.backup}.orig`)
          || sha(port.readFileSync(pending.backup)) !== sha(raw)) {
        const prefix = `${p.graphFile}.bak-${Date.now()}`;
        let path = prefix;
        for (let n = 1; port.existsSync(path) || port.existsSync(`${path}.orig`); n++) path = `${prefix}-${n}`;
        port.writeFileSync(path, raw);
        pending.backup = path;
      }
      stage = "坏基线隔离";
      port.renameSync(p.graphFile, `${pending.backup}.orig`);
      return { backup: `${pending.backup}.orig`, error: null };
    } catch (error) {
      return { backup: pending.backup, error: `${stage}失败（禁止提交）：${String(error?.message ?? error)}` };
    }
  }
  const clearHistoryIncompleteMarker = (id) => {
    try { port.rmSync(sessionPaths(root, id).historyIncompleteFile, { force: true }); } catch { /* 标记清理失败不阻断提交 */ }
  };
  // 清理回执在基线 rename 前写入。只有读到对应的基线，且回放未发现新损坏，才能清理。
  function historyMarkerState(p, base) {
    try {
      if (!port.existsSync(p.historyIncompleteFile)) return "absent";
      if (base) {
        const marker = JSON.parse(port.readFileSync(p.historyIncompleteFile, "utf8"));
        if (marker?.pendingCleanup === true && marker.baseHash === base) return "cleanup";
      }
    } catch { /* 旧版、损坏或不可读的标记均保留保护 */ }
    return "incomplete";
  }

  const scalarSnapshot = (graph) => {
    const snapshot = new Map();
    for (const k of Object.keys(graph ?? {})) {
      if (k === "nodes" || k === "edges" || k === "order" || k === "stateIndex") continue;
      snapshot.set(k, JSON.stringify(graph[k]));
    }
    return snapshot;
  };

  const warn = (line) => {
    try {
      onWarn("warn", line);
    } catch {
      /* 日志实现坏掉不许影响落盘 */
    }
  };
  const step = (name) => {
    if (!onStep) return;
    try {
      onStep(name);
    } catch {
      /* 测试缝异常不许影响落盘 */
    }
  };
  const base16 = (text) => sha(text).slice(0, 16);
  const incompleteGraphs = new WeakSet();
  const recoveryState = (graph) => {
    let st = graphRecovery.get(graph);
    if (st === undefined) {
      st = {
        deltaUnreadable: false,
        reason: null,
        knownNodeIds: new Set(Object.keys(graph?.nodes ?? {})),
        knownEdgeIds: new Set(Object.keys(graph?.edges ?? {})),
        loadedScalarJson: scalarSnapshot(graph),
      };
      graphRecovery.set(graph, st);
    }
    return st;
  };
  const attachUnreadable = (key, graph, reason) => {
    const st = recoveryState(graph);
    if (st.deltaUnreadable !== true) {
      st.deltaUnreadable = true;
      unreadableBySession.set(key, (unreadableBySession.get(key) ?? 0) + 1);
    }
    st.reason = reason;
  };
  const clearUnreadable = (key, graph) => {
    const st = graphRecovery.get(graph);
    if (st !== undefined) {
      const wasUnreadable = st.deltaUnreadable === true;
      st.deltaUnreadable = false;
      st.reason = null;
      st.knownNodeIds = new Set(Object.keys(graph?.nodes ?? {}));
      st.knownEdgeIds = new Set(Object.keys(graph?.edges ?? {}));
      st.loadedScalarJson = scalarSnapshot(graph);
      if (wasUnreadable) {
        const count = (unreadableBySession.get(key) ?? 0) - 1;
        if (count > 0) unreadableBySession.set(key, count);
        else unreadableBySession.delete(key);
      }
    }
  };
  const rememberLoadedGraph = (graph, key, { deltaUnreadable = false, reason = null } = {}) => {
    const st = recoveryState(graph);
    st.deltaUnreadable = false;
    st.reason = null;
    st.knownNodeIds = new Set(Object.keys(graph?.nodes ?? {}));
    st.knownEdgeIds = new Set(Object.keys(graph?.edges ?? {}));
    st.loadedScalarJson = scalarSnapshot(graph);
    if (deltaUnreadable) attachUnreadable(key, graph, reason);
  };

  function writeDeltaAtomic(file, contents, original = null) {
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    let written = false;
    try {
      port.writeFileSync(tmp, contents, { flag: "wx" });
      written = true;
      if (original !== null && !original.equals(port.readFileSync(file))) throw new Error("delta 已变更，请重新加载");
      port.renameSync(tmp, file);
    } catch (error) {
      if (written || error?.code !== "EEXIST") {
        try { port.rmSync(tmp, { force: true }); } catch { /* 保留写入或替换错误 */ }
      }
      throw error;
    }
  }

  /** 先保留原件，再原子替换活动日志。读方即使从不 flush，下一次加载也能重放成功前缀。 */
  function quarantineBadDelta(p, raw, applied, replayError) {
    const reason = replayError === null ? "delta 尾部有坏帧" : `delta 重放失败（${String(replayError?.message ?? replayError)}）`;
    try {
      // 重试复用逐字节相同的备份。已有证据（包括中断写入的残件）一律不覆盖。
      const name = `${p.deltaFile}.bad-${base16(raw)}`;
      let badPath = name;
      for (let n = 1; ; n++) {
        if (!port.existsSync(badPath)) {
          port.writeFileSync(badPath, raw, { flag: "wx" });
          break;
        }
        if (raw.equals(port.readFileSync(badPath))) break;
        badPath = `${name}-${n}`;
      }
      // decodeDeltaFrames 跳过空行。按实际应用的非空行数切原始字节，保留原校验和及编码。
      let end = 0;
      let remaining = applied;
      while (remaining > 0) {
        const newline = raw.indexOf(10, end);
        if (newline < 0) throw new Error("无法定位 delta 成功前缀");
        if (newline > end) remaining--;
        end = newline + 1;
      }
      writeDeltaAtomic(p.deltaFile, raw.subarray(0, end), raw);
      warn(`chess-context: ${reason}，原件已备份到 ${nodePath.basename(badPath)}，保留 ${applied} 帧`);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: `${reason}，隔离未完成（保留原 delta 并阻止追加）：${String(error?.message ?? error)}` };
    }
  }

  /**
   * 读回一个会话的图（基线 + delta 重放 + 坏尾截断）。
   * @returns {{graph: object, baseHash: string|undefined, repaired: boolean, repairedReason: string|null, truncatedFrames: number, incomplete: boolean}}
   */
  function load({ id, cwd } = {}) {
    const key = String(id ?? "session");
    const p = sessionPaths(root, key);
    let truncatedFrames = 0;
    let deltaDropped = null;
    let graphUnreadable = false;
    let graphUnreadableReason = null;
    let staleBaseSeen = false;
    let deltaDamagedThisLoad = false;
    let deltaCleanupFailed = false;
    let text;
    try {
      text = port.readFileSync(p.graphFile, "utf8");
      let baselineVersion = null;
      try { baselineVersion = JSON.parse(text)?.version ?? null; } catch { baselineVersion = null; }
      let graph = fromJSON(text);
      if (verifyOwner && graph.sessionId !== key) {
        // A valid graph belonging to someone else must never be quarantined or overwritten.
        text = undefined;
        throw new Error("棋谱会话标识不匹配");
      }
      // 磁盘基线版本是降级兼容状态的权威来源：新进程加载 v3 基线后必须记住仍需全量重写回 v1，
      // 即便本进程尚未新增交接，清除最后一项交接后的首次落盘也必须降回 v1，不能依赖 idle 全量写。
      if (baselineVersion === GRAPH_COMPAT_VERSION) rollbackCompatBaseline.add(key);
      else if (baselineVersion === 1) rollbackCompatBaseline.delete(key);
      if (pendingCutoffOf(graph) > 0) historyPendingOnDisk.add(key);
      else historyPendingOnDisk.delete(key);
      const base = base16(text);
      baseHash.set(key, base);
      const marker = historyMarkerState(p, base);
      let historyTruncated = marker === "incomplete";
      let deltaRaw = null;
      try {
        deltaRaw = port.readFileSync(p.deltaFile);
      } catch (readDeltaError) {
        if (!isMissingFileError(readDeltaError)) {
          // delta 读取失败（EIO/EACCES 等）不代表 delta 或基线损坏：保留有效基线，也不改名/截断 delta。
          deltaDamagedThisLoad = true;
          graphUnreadable = true;
          graphUnreadableReason = `读取 delta 失败：${String(readDeltaError?.message ?? readDeltaError)}`;
          truncatedFrames = 1;
          deltaDropped = graphUnreadableReason;
          warn(`chess-context: delta 读取失败（${graphUnreadableReason}），本次只加载基线并保留 delta 文件`);
        }
      }
      if (deltaRaw !== null) {
        // ★ C695（AB 复核 MAJOR）：**delta 的问题不许毁掉基线**。
        //   旧代码把 `applyDelta` 放在同一个 try 里 ⇒ 只要 delta 里有一帧版本不符 / 结构怪，
        //   异常就会冒到外层 catch，把**已经成功解析的基线整份丢弃**、改成空图
        //   （实测：baseline 2 节点 → 读到 0 节点 → flush 后文件 1042→442 字节）。
        //   基线坏了是基线的事，delta 坏了只是 delta 的事 —— 分开处理。
        let applied = 0;
        let badTail = false;
        let replayError = null;
        try {
          const decoded = decodeDeltaFrames(deltaRaw, base);
          const replay = replayFrames(graph, text, decoded.frames);
          graph = replay.graph;
          applied = replay.applied;
          badTail = decoded.badTail;
          replayError = replay.error;
          if (decoded.staleBase && replayError === null) {
            // 基线已重写留下的旧帧不是坏帧、也不代表历史缺失（重命名成功但清理 delta 失败时会见到）：
            // 只丢弃旧基线帧并保留下当前基线的好帧，不标 incomplete/historyTruncated，
            // 保证重载后仍可继续补折并在下一次全量提交时清空 delta。
            staleBaseSeen = true;
            const keep = decoded.frames.map((f) => encodeDeltaFrame(base, f)).join("");
            try {
              writeDeltaAtomic(p.deltaFile, keep);
              warn("chess-context: 基线已重写，忽略旧 delta 帧（不是坏帧）");
            } catch (cleanupError) {
              // 旧基线帧未能清掉：保留已应用帧，阻止追加并在下一次提交全量重写。
              deltaCleanupFailed = true;
              graphUnreadable = true;
              graphUnreadableReason = `旧基线 delta 帧清理写入失败（保留已应用帧并阻止追加）：${String(cleanupError?.message ?? cleanupError)}`;
              deltaDropped = graphUnreadableReason;
              warn(`chess-context: ${graphUnreadableReason}`);
            }
          }
        } catch (error) {
          replayError = error;
        }
        if (badTail || replayError !== null) {
          deltaDamagedThisLoad = true;
          // 解码坏尾与重放失败均须先标记、备份原字节，再原子替换为成功前缀。
          historyTruncated = true;
          truncatedFrames = 1;
          if (replayError !== null) deltaDropped = String(replayError?.message ?? replayError);
          let markError = null;
          try { markHistoryIncomplete(p); } catch (error) { markError = String(error?.message ?? error); }
          if (markError !== null) {
            graphUnreadable = true;
            graphUnreadableReason = `delta 不可用（${deltaDropped ?? "尾部有坏帧"}），且历史不完整标记写入失败（保留原 delta）：${markError}`;
            deltaDropped = graphUnreadableReason;
            warn(`chess-context: ${graphUnreadableReason}`);
          } else {
            const rotated = quarantineBadDelta(p, deltaRaw, applied, replayError);
            if (!rotated.ok) {
              deltaCleanupFailed = true;
              graphUnreadable = true;
              graphUnreadableReason = rotated.error;
              deltaDropped = graphUnreadableReason;
              warn(`chess-context: ${graphUnreadableReason}`);
            }
          }
        }
      }
      if (staleBaseSeen) needsFullRewrite.add(graph); // 旧基线帧已清理；下次提交全量重写确保干净
      const incomplete = truncatedFrames > 0 || historyTruncated;
      if (incomplete) {
        incompleteGraphs.add(graph);
        if (historyTruncated) historyTruncatedGraphs.add(graph);
        // I11：只要加载期出现截断/坏尾/旧基线帧/坏 delta 隔离，恢复后的第一次提交必须全量重写，
        // 不能在坏尾或旧基线帧之后直接 append；成功替换基线并清空 delta 后才清除。
        needsFullRewrite.add(graph);
      }
      // 本次加载若发现新的坏尾/坏 delta 隔离/读取失败，旧 cleanup 回执不能删除刚写下的不完整标记。
      if (marker === "cleanup" && !deltaDamagedThisLoad) {
        // 上一轮基线已提交且 delta 已清空，只剩历史标记删除失败；重载后直接重试删除，
        // 删除仍失败则登记清理待办，让下一次 flush 的修复基线提交继续重试。
        try {
          port.rmSync(p.historyIncompleteFile, { force: true });
        } catch (error) {
          pendingHistoryMarkerClear.add(graph);
          needsFullRewrite.add(graph);
          warn(`chess-context: 历史不完整标记清理待办重试失败：${String(error?.message ?? error)}`);
        }
      }
      rememberLoadedGraph(graph, key, { deltaUnreadable: graphUnreadable, reason: graphUnreadableReason });
      return { graph, baseHash: base, repaired: false, repairedReason: null, truncatedFrames, incomplete, deltaDropped, deltaUnreadable: graphUnreadable, deltaCleanupFailed };
    } catch (error) {
      // ★ C703（AB 甲组实测）：**文件不存在 ≠ 图损坏**。
      //   旧行为把新会话也标成 `repaired` ⇒ 引擎给它打一行「棋谱读不出或版本不符」，并把会话永久放进
      //   `repairedGraphs` ⇒ 该进程里 C111/C142/C145 的陈旧 md 自愈一次都不跑。
      //   新建会话走"正常空图"语义：`repaired:false`、但**不写备份**（没有文件可备份）。
      if (isMissingFileError(error)) {
        historyPendingOnDisk.delete(key);
        const freshGraph = createGraph({ sessionId: key, cwd: cwd ?? process.cwd() });
        // 坏图隔离时已写过 .history-incomplete，但进程可能在首次写新基线前退出：
        // 重载看到基线 ENOENT 仍必须保留历史截断保护，不能当完全干净的新会话。
        const historyTruncated = historyMarkerState(p) === "incomplete";
        if (historyTruncated) {
          incompleteGraphs.add(freshGraph);
          historyTruncatedGraphs.add(freshGraph);
          needsFullRewrite.add(freshGraph);
        }
        rememberLoadedGraph(freshGraph, key, { deltaUnreadable: false });
        return {
          graph: freshGraph,
          baseHash: undefined,
          repaired: false,
          repairedReason: null,
          truncatedFrames,
          incomplete: truncatedFrames > 0 || historyTruncated,
          deltaDropped,
          deltaUnreadable: false,
          fresh: true,
        };
      }
      const reason = String(error?.message ?? error);
      // This load observed a broken/replaced baseline; the old cached hash is
      // no longer a usable optimistic-concurrency token for the repair write.
      baseHash.delete(key);
      const graph = createGraph({ sessionId: key, cwd: cwd ?? process.cwd() });
      incompleteGraphs.add(graph);
      // 读取异常不证明文件损坏。沿用磁盘图恢复路径，读回并合并前禁止任何提交。
      if (text === undefined) {
        rememberLoadedGraph(graph, key, { deltaUnreadable: true, reason });
        return { graph, baseHash: undefined, repaired: true, incomplete: true, repairedReason: reason,
          repairedBackup: null, repairedBackupError: null, truncatedFrames, deltaUnreadable: true };
      }
      // C693/C702：先写历史保护、逐字节备份、挪走原文件。任何一步未完成，空图只能在内存里记账。
      const pending = { hash: sha(text), backup: null };
      const isolation = quarantineBadBaseline(p, pending);
      historyTruncatedGraphs.add(graph);
      needsFullRewrite.add(graph);
      rememberLoadedGraph(graph, key, { deltaUnreadable: false });
      if (isolation.error !== null) recoveryState(graph).badBaseline = pending;
      return {
        graph,
        baseHash: undefined,
        repaired: true,
        incomplete: true,
        repairedReason: isolation.error !== null
          ? `${reason}；${isolation.error}`
          : `${reason}（原文件已备份到 ${nodePath.basename(isolation.backup)}）`,
        repairedBackup: isolation.backup,
        repairedBackupError: isolation.error,
        baselineBlocked: isolation.error !== null,
        truncatedFrames,
        deltaUnreadable: false,
      };
    }
  }

  /**
   * 只读检查磁盘基线是否可读且含某条折痕（供补折按钮/引擎提交校验使用）。
   * 绝不复用 `load`：`load` 在 graph.json 可读但 delta 不可读时有备份/改名/截断副作用，
   * 这里的校验失败不能反过来破坏刚刚成功 rename 的有效基线。
   * @returns {{exists:boolean, ok:boolean, graph?:object, error?:string}}
   */
  function readBaseline({ id } = {}) {
    const key = String(id ?? "session");
    const p = sessionPaths(root, key);
    try {
      if (!port.existsSync(p.graphFile)) return { exists: false, ok: false };
      const text = port.readFileSync(p.graphFile, "utf8");
      const graph = fromJSON(text);
      if (verifyOwner && graph.sessionId !== key) throw new Error("棋谱会话标识不匹配");
      return { exists: true, ok: true, graph };
    } catch (error) {
      return { exists: true, ok: false, error: String(error?.message ?? error) };
    }
  }

  /**
   * ★ C111 / C142 / C145：清掉「不在图里」的节点文档（陈旧 md）。
   *
   * 三条护栏（缺一不可）：
   *   ① 只处理 `^n[0-9]+\.md$`，其它文件不碰；
   *   ② **内存图不可信时不清**（节点表为空或 order 为空 —— graph.json 读不出时 engine 会建空图）；
   *   ③ 失败静默（陈旧文档只是噪音，不该影响落盘）。
   */
  function pruneStaleNodeDocs(fsPort, nodesDir, graph) {
    if (Object.keys(graph?.nodes ?? {}).length === 0) return;
    if ((graph?.order ?? []).length === 0) return;
    try {
      for (const name of fsPort.readdirSync(nodesDir)) {
        if (!/^n[0-9]+\.md$/.test(name)) continue;
        const id = name.slice(0, -3);
        if (graph.nodes[id]) continue;
        fsPort.rmSync(nodePath.join(nodesDir, name), { force: true });
      }
    } catch {
      /* 清理失败不影响落盘 */
    }
  }

  /**
   * I8：delta 读取恢复后，把磁盘上错过的 delta 合并进当前图（本地累计变更优先），
   * 再用全量基线提交。任何一步仍不可读都返回 ok:false，且不写盘。
   */
  function recoverUnreadableDelta(key, graph, p) {
    try {
      let baseText;
      try {
        baseText = port.readFileSync(p.graphFile, "utf8");
      } catch (error) {
        return { ok: false, error: `delta 尚未成功读取，且基线暂时不可读：${String(error?.message ?? error)}` };
      }
      let diskBase;
      try {
        diskBase = fromJSON(baseText);
        if (verifyOwner && diskBase.sessionId !== key) throw new Error("棋谱会话标识不匹配");
      } catch (error) {
        return { ok: false, error: `delta 尚未成功读取，且基线无法解析：${String(error?.message ?? error)}` };
      }
      let deltaRaw = null;
      try {
        deltaRaw = port.readFileSync(p.deltaFile);
      } catch (error) {
        if (!isMissingFileError(error)) {
          return { ok: false, error: `delta 尚未成功读取：${String(error?.message ?? error)}` };
        }
      }
      let frames = [];
      // 即使本次只读到干净前缀，先前隔离留下的历史保护仍生效。
      const base = base16(baseText);
      const activeIncompleteMarker = () => historyMarkerState(p, base) === "incomplete";
      let incomplete = activeIncompleteMarker();
      let badTail = false;
      let replayError = null;
      try {
        const decoded = decodeDeltaFrames(deltaRaw, base);
        frames = decoded.frames ?? [];
        // staleBase 只是基线重写后没来得及清的旧帧，不丢历史，不算 incomplete；
        // 但本次坏尾状态必须与磁盘上已有的不完整标记合并，不能覆盖解除保护。
        badTail = decoded.badTail;
      } catch (error) {
        replayError = error;
      }
      // diskBase 仍用于后续标量合并。所有重放只操作独立的磁盘图，不污染常驻图。
      const { graph: disk, error, applied } = replayFrames(fromJSON(baseText), baseText, frames);
      replayError ??= error;
      const damaged = badTail || replayError !== null;
      if (damaged) incomplete = true;
      if (incomplete) {
        // 已经存在的有效标记不重复覆盖（重试 ENOENT 场景下它是唯一留存的不完整证据）。
        try {
          if (!activeIncompleteMarker()) markHistoryIncomplete(p);
        } catch (error) {
          return { ok: false, error: `delta 只读到不完整前缀，且历史不完整标记写入失败：${String(error?.message ?? error)}` };
        }
      }
      if (damaged) {
        const rotated = quarantineBadDelta(p, deltaRaw, applied, replayError);
        if (!rotated.ok) return rotated;
      }
      const local = fromJSON(toJSON(graph));
      const gst = recoveryState(graph);
      const dirty = peekDirty(graph);
      const num = (id) => {
        const n = Number(String(id).slice(1));
        return Number.isFinite(n) ? n : 0;
      };
      let maxNode = Math.max(Number(local.nextNode) - 1 || 0, Number(disk.nextNode) - 1 || 0);
      for (const id of [...Object.keys(local.nodes ?? {}), ...Object.keys(disk.nodes ?? {})]) maxNode = Math.max(maxNode, num(id));
      let maxEdge = Math.max(Number(local.nextEdge) - 1 || 0, Number(disk.nextEdge) - 1 || 0);
      for (const id of [...Object.keys(local.edges ?? {}), ...Object.keys(disk.edges ?? {})]) maxEdge = Math.max(maxEdge, num(id));

      // 首次 delta 读失败期间图只看到基线；本地新分配的 ID 可能与磁盘 delta 中已提交的 ID 重复。
      // 只重分配「加载时还不存在、且磁盘恢复结果已占用」的本地新 ID；真实修改已有节点/边保留本地值。
      const nodeRemap = new Map();
      const edgeRemap = new Map();
      const collisionNodeIds = new Set();
      const collisionEdgeIds = new Set();
      // 已从活节点表退休、但仍留在 superseded/retargetedFrom 历史里的 ID 也可能撞上磁盘新 ID。
      const retiredNodeIds = new Set();
      for (const node of Object.values(local.nodes ?? {})) {
        for (const old of Array.isArray(node?.superseded) ? node.superseded : []) {
          if (old && typeof old.id === "string" && old.id !== "") retiredNodeIds.add(old.id);
        }
        if (typeof node?.retargetedFrom === "string" && node.retargetedFrom !== "") retiredNodeIds.add(node.retargetedFrom);
      }
      for (const edge of Object.values(local.edges ?? {})) {
        if (typeof edge?.retargetedFrom === "string" && edge.retargetedFrom !== "") retiredNodeIds.add(edge.retargetedFrom);
      }
      for (const id of new Set([...Object.keys(local.nodes ?? {}), ...dirty.nodes, ...dirty.delNodes, ...retiredNodeIds])) {
        if (gst.knownNodeIds.has(id)) continue;
        if (disk.nodes?.[id] === undefined) continue;
        collisionNodeIds.add(id);
        if (local.nodes?.[id] === undefined && !retiredNodeIds.has(id)) continue; // 本地创建后又删除：不要删掉磁盘记录
        const fresh = `n${++maxNode}`;
        nodeRemap.set(id, fresh);
      }
      for (const id of new Set([...Object.keys(local.edges ?? {}), ...dirty.edges, ...dirty.delEdges])) {
        if (gst.knownEdgeIds.has(id)) continue;
        if (disk.edges?.[id] === undefined) continue;
        collisionEdgeIds.add(id);
        if (local.edges?.[id] === undefined) continue;
        const fresh = `e${++maxEdge}`;
        edgeRemap.set(id, fresh);
      }
      const mapNode = (id) => (typeof id === "string" && nodeRemap.has(id) ? nodeRemap.get(id) : id);
      const mapEdge = (id) => (typeof id === "string" && edgeRemap.has(id) ? edgeRemap.get(id) : id);
      if (nodeRemap.size > 0 || edgeRemap.size > 0) {
        const nodes = {};
        for (const [id, rawNode] of Object.entries(local.nodes ?? {})) {
          if (!rawNode) continue;
          const node = rawNode;
          const nid = mapNode(id);
          node.id = nid;
          if (node.via) node.via = mapEdge(node.via);
          if (node.retargetedFrom) node.retargetedFrom = mapNode(node.retargetedFrom);
          if (Array.isArray(node.superseded)) {
            for (const old of node.superseded) if (old && typeof old.id === "string") old.id = mapNode(old.id);
          }
          nodes[nid] = node;
        }
        local.nodes = nodes;
        local.order = (Array.isArray(local.order) ? local.order : []).map(mapNode);
        local.rootUserNodeIds = (Array.isArray(local.rootUserNodeIds) ? local.rootUserNodeIds : []).map(mapNode);
        const edges = {};
        for (const [id, rawEdge] of Object.entries(local.edges ?? {})) {
          if (!rawEdge) continue;
          const edge = rawEdge;
          const eid = mapEdge(id);
          edge.id = eid;
          if (edge.from !== undefined) edge.from = mapNode(edge.from);
          if (edge.to !== undefined) edge.to = mapNode(edge.to);
          if (edge.retargetedFrom) edge.retargetedFrom = mapNode(edge.retargetedFrom);
          edges[eid] = edge;
        }
        local.edges = edges;
        if (Array.isArray(local.foldMarks)) {
          for (const mark of local.foldMarks) {
            if (!mark || typeof mark !== "object") continue;
            if (Array.isArray(mark.nodeIds)) mark.nodeIds = mark.nodeIds.map(mapNode);
            if (Array.isArray(mark.edgeIds)) mark.edgeIds = mark.edgeIds.map(mapEdge);
          }
        }
        if (local.stateIndex && typeof local.stateIndex === "object") {
          for (const [stateKey, nodeId] of Object.entries(local.stateIndex)) {
            if (typeof nodeId === "string") local.stateIndex[stateKey] = mapNode(nodeId);
          }
        }
        local.nextNode = Math.max(Number(local.nextNode) || 1, maxNode + 1);
        local.nextEdge = Math.max(Number(local.nextEdge) || 1, maxEdge + 1);
      }
      const mappedDirtyNodes = new Set([...dirty.nodes].map(mapNode));
      const mappedDirtyEdges = new Set([...dirty.edges].map(mapEdge));
      const mappedDelNodes = dirty.delNodes.filter((id) => !collisionNodeIds.has(id)).map(mapNode);
      const mappedDelEdges = dirty.delEdges.filter((id) => !collisionEdgeIds.has(id)).map(mapEdge);
      // 碰撞重映射后的本地节点要保留在追加位置的末尾；只有「本地新建后又删除」且没有
      // 重映射目标的碰撞 ID 才跳过，不能把重映射后的新节点整条丢掉。
      const mappedOrderAppend = dirty.orderAppend
        .filter((id) => !(collisionNodeIds.has(id) && !nodeRemap.has(id)))
        .map(mapNode);
      const mappedOrderDrop = dirty.orderDrop.filter((id) => !collisionNodeIds.has(id)).map(mapNode);
      const delNodeSet = new Set(mappedDelNodes);
      const delEdgeSet = new Set(mappedDelEdges);

      // 本地没碰过的节点/边以磁盘完整图（基线+漏读 delta）为准；本地碰过的保留本地值。
      const merged = local;
      for (const [nid, node] of Object.entries(disk.nodes ?? {})) {
        if (mappedDirtyNodes.has(nid) || delNodeSet.has(nid)) continue;
        merged.nodes[nid] = node;
      }
      for (const nid of Object.keys(merged.nodes ?? {})) {
        if (mappedDirtyNodes.has(nid)) continue;
        if (delNodeSet.has(nid) || disk.nodes?.[nid] === undefined) delete merged.nodes[nid];
        else merged.nodes[nid] = disk.nodes[nid];
      }
      for (const [eid, edge] of Object.entries(disk.edges ?? {})) {
        if (mappedDirtyEdges.has(eid) || delEdgeSet.has(eid)) continue;
        merged.edges[eid] = edge;
      }
      for (const eid of Object.keys(merged.edges ?? {})) {
        if (mappedDirtyEdges.has(eid)) continue;
        if (delEdgeSet.has(eid) || disk.edges?.[eid] === undefined) delete merged.edges[eid];
        else merged.edges[eid] = disk.edges[eid];
      }
      // 本地在线折叠已把被吞节点记在存活节点的 superseded[] 里（如 n1.superseded 含 n3）并从活节点表删除。
      // 恢复出的磁盘旧边仍可能指向 n3：按本地置换记录重接到当前存活节点；找不到可信替代仍拒绝整次合并。
      const supersededTarget = new Map();
      for (const [nid, node] of Object.entries(merged.nodes ?? {})) {
        if (!node || typeof node !== "object" || !Array.isArray(node.superseded)) continue;
        for (const old of node.superseded) {
          if (!old || typeof old.id !== "string" || old.id === "" || old.id === nid) continue;
          if (!supersededTarget.has(old.id)) supersededTarget.set(old.id, nid);
        }
      }
      // 合并本地删除与磁盘新边后，端点必须仍然存在；有重映射/本地置换就改指，否则拒绝整次合并（调用方保持原图与磁盘不动）。
      for (const [eid, edge] of Object.entries(merged.edges ?? {})) {
        if (!edge || typeof edge !== "object") continue;
        for (const field of ["from", "to"]) {
          const endpoint = edge[field];
          if (typeof endpoint !== "string" || endpoint === "") continue;
          if (merged.nodes?.[endpoint] !== undefined) continue;
          let resolved = endpoint;
          if (nodeRemap.has(resolved)) resolved = nodeRemap.get(resolved);
          const visited = new Set();
          while (merged.nodes?.[resolved] === undefined && supersededTarget.has(resolved) && !visited.has(resolved)) {
            visited.add(resolved);
            resolved = supersededTarget.get(resolved);
          }
          if (merged.nodes?.[resolved] !== undefined) {
            edge[field] = resolved;
            if (field === "to") edge.transposition = true;
            continue;
          }
          throw new Error(`合并后边 ${eid} 的 ${field} 端点不存在且无可信置换替代：${endpoint}`);
        }
      }
      let order = Array.isArray(disk.order) ? [...disk.order] : [];
      const droppedOrderIds = new Set([...mappedOrderDrop, ...mappedDelNodes]);
      order = order.filter((id) => !droppedOrderIds.has(id));
      const orderSet = new Set(order);
      for (const id of mappedOrderAppend) {
        if (merged.nodes[id] !== undefined && !orderSet.has(id)) {
          order.push(id);
          orderSet.add(id);
        }
      }
      for (const id of Object.keys(merged.nodes ?? {})) {
        if (!orderSet.has(id)) {
          order.push(id);
          orderSet.add(id);
        }
      }
      merged.order = order.filter((id) => merged.nodes[id] !== undefined);
      // 标量/未知顶层字段：本地相对**首次加载快照**有变化则保留本地，否则采用磁盘最新基线；
      // 不能拿会随其它进程变更的当前 diskBase 当「本地是否改过」的判据。
      // foldMarks / foldCount / rootUserNodeIds 是历史账本：本地漏读 delta 期间只看到旧基线，
      // 不能拿「本地变化后的整个值」覆盖未读到的磁盘历史，必须按语义合并。
      const localScalarChanged = (k) => JSON.stringify(local[k]) !== gst.loadedScalarJson.get(k);
      const skip = new Set(["nodes", "edges", "order", "stateIndex", "foldMarks", "foldCount", "rootUserNodeIds"]);
      for (const k of new Set([...Object.keys(diskBase), ...Object.keys(disk)])) {
        if (skip.has(k)) continue;
        if (localScalarChanged(k)) continue;
        if (disk[k] === undefined) delete merged[k];
        else merged[k] = disk[k];
      }
      if (localScalarChanged("foldMarks")) {
        const diskMarks = Array.isArray(disk.foldMarks) ? disk.foldMarks : [];
        const localMarks = Array.isArray(local.foldMarks) ? local.foldMarks : [];
        const markKey = (mark) =>
          JSON.stringify(mark instanceof Object ? Object.fromEntries(Object.keys(mark).sort().map((k) => [k, mark[k]])) : mark);
        const seenMarks = new Set();
        const mergedMarks = [];
        for (const mark of [...diskMarks, ...localMarks]) {
          if (!mark || typeof mark !== "object") continue;
          const mk = markKey(mark);
          if (seenMarks.has(mk)) continue;
          seenMarks.add(mk);
          mergedMarks.push(mark);
        }
        const markOrder = (mark) => {
          const at = Number(mark?.at);
          if (Number.isFinite(at)) return at;
          return Number(mark?.seqEnd);
        };
        mergedMarks.sort((a, b) => {
          const oa = markOrder(a);
          const ob = markOrder(b);
          if (Number.isFinite(oa) && Number.isFinite(ob)) return oa - ob;
          if (Number.isFinite(oa)) return -1;
          if (Number.isFinite(ob)) return 1;
          return 0;
        });
        merged.foldMarks = mergedMarks.slice(-20);
      } else if (disk.foldMarks !== undefined) {
        merged.foldMarks = disk.foldMarks;
      } else {
        delete merged.foldMarks;
      }
      if (localScalarChanged("foldCount")) {
        const loadedJson = gst.loadedScalarJson.get("foldCount");
        let loadedCount = Number(diskBase.foldCount) || 0;
        if (loadedJson !== undefined) {
          try { loadedCount = Number(JSON.parse(loadedJson)) || 0; } catch { /* 保留基线值 */ }
        }
        const diskCount = Number(disk.foldCount);
        const localCount = Number(local.foldCount) || 0;
        if (Number.isFinite(diskCount)) {
          merged.foldCount = Math.max(diskCount, loadedCount) + Math.max(0, localCount - loadedCount);
        } else {
          merged.foldCount = localCount;
        }
      } else if (disk.foldCount !== undefined) {
        merged.foldCount = disk.foldCount;
      } else {
        delete merged.foldCount;
      }
      if (localScalarChanged("rootUserNodeIds")) {
        const mergedRoots = [];
        const roots = [
          ...(Array.isArray(disk.rootUserNodeIds) ? disk.rootUserNodeIds : []),
          ...(Array.isArray(local.rootUserNodeIds) ? local.rootUserNodeIds : []),
        ];
        for (const rootId of roots) {
          if (typeof rootId === "string" && rootId !== "" && !mergedRoots.includes(rootId)) mergedRoots.push(rootId);
        }
        merged.rootUserNodeIds = mergedRoots;
      } else if (disk.rootUserNodeIds !== undefined) {
        merged.rootUserNodeIds = disk.rootUserNodeIds;
      } else {
        delete merged.rootUserNodeIds;
      }
      merged.nextNode = Math.max(Number(merged.nextNode) || 1, Number(disk.nextNode) || 1, maxNode + 1);
      merged.nextEdge = Math.max(Number(merged.nextEdge) || 1, Number(disk.nextEdge) || 1, maxEdge + 1);
      const normalized = fromJSON(toJSON(merged));
      for (const k of Object.keys(graph)) delete graph[k];
      Object.assign(graph, normalized);
      invalidateGraphCaches(graph);
      gst.loadedScalarJson = scalarSnapshot(graph);
      clearDirty(graph, { commit: false });
      // 恢复后强制全量提交，dirty 只用于失败时仍保留本地变更的语义。
      for (const id of mappedDirtyNodes) if (graph.nodes?.[id]) markNodeDirty(graph, id);
      for (const id of mappedDirtyEdges) if (graph.edges?.[id]) markEdgeDirty(graph, id);
      for (const id of mappedDelNodes) if (graph.nodes?.[id] === undefined) markNodeDeleted(graph, id);
      for (const id of mappedOrderAppend) if (graph.order?.includes(id)) markOrderAppend(graph, id);
      if (pendingCutoffOf(graph) > 0) historyPendingOnDisk.add(key);
      else historyPendingOnDisk.delete(key);
      // delta 恢复成功后，重新核对磁盘上 pendingCleanup 回执是否对应当前基线；只有恢复未发现
      // 新损坏且哈希匹配时才能清理。新损坏会生成新的不完整标记，绝不能被旧回执清掉。
      let cleanupCleared = false;
      const marker = historyMarkerState(p, base);
      if (incomplete || marker === "incomplete") {
        incomplete = true;
        pendingHistoryMarkerClear.delete(graph);
      } else if (marker === "cleanup") {
        try {
          port.rmSync(p.historyIncompleteFile, { force: true });
          pendingHistoryMarkerClear.delete(graph);
          historyTruncatedGraphs.delete(graph);
          incompleteGraphs.delete(graph);
          cleanupCleared = true;
        } catch (error) {
          if (error?.code !== "ENOENT") {
            // 回执已核对但无法删除：保留待办，下一次提交重试。
            pendingHistoryMarkerClear.add(graph);
            needsFullRewrite.add(graph);
          }
        }
      }
      return {
        ok: true,
        incomplete,
        cleanupCleared,
        idRemap: {
          nodeRemap: Object.fromEntries(nodeRemap),
          edgeRemap: Object.fromEntries(edgeRemap),
        },
      };
    } catch (error) {
      return { ok: false, error: `delta 恢复失败（保留当前图与磁盘文件）：${String(error?.message ?? error)}` };
    }
  }
  function isDeltaUnreadable(_id, graph = null) {
    // 只按图对象查询：无图会话计数会被已丢弃的加载对象污染，健康重载后仍误报不可读。
    if (graph === null || graph === undefined || typeof graph !== "object") return false;
    return graphRecovery.get(graph)?.deltaUnreadable === true;
  }

  function isIncompleteGraph(graph) {
    return incompleteGraphs.has(graph);
  }

  /**
   * 对常驻图尝试重新读取 delta 并合并（不替换图对象）；失败时保持原图与不可读标记。
   * 供引擎在 delta 之前读失败、后续再次访问图/欠账扫描时恢复。
   */
  function retryDeltaRecoveryUnlocked({ id } = {}, graph) {
    const key = String(id ?? "session");
    const st = graphRecovery.get(graph);
    if (st?.deltaUnreadable !== true) return { ok: true, recovered: false };
    const p = sessionPaths(root, key);
    const recovery = recoverUnreadableDelta(key, graph, p);
    if (!recovery.ok) return recovery;
    clearUnreadable(key, graph);
    // 只读到有效前缀/坏尾/旧基线帧的恢复仍是不完整图；历史截断保护不能被一次恢复清掉。
    if (recovery.incomplete === true) {
      historyTruncatedGraphs.add(graph);
      incompleteGraphs.add(graph);
    } else if (!historyTruncatedGraphs.has(graph)) {
      incompleteGraphs.delete(graph);
    }
    needsFullRewrite.add(graph);
    return { ...recovery, ok: true, recovered: true };
  }

  function retryDeltaRecovery(params = {}, graph) {
    if (graphRecovery.get(graph)?.deltaUnreadable !== true) return { ok: true, recovered: false };
    const key = String(params?.id ?? "session");
    const lock = acquireGraphLock(sessionPaths(root, key).dir);
    if (!lock.ok) return { ok: false, error: lock.error, dirtyKept: true };
    try {
      return retryDeltaRecoveryUnlocked(params, graph);
    } finally {
      releaseGraphLock(lock);
    }
  }

  /**
   * 落盘（三层树 + 增量帧）。写序见 `_ORDER`。
   * @returns {{ok:true, baseHash, wroteBaseline:boolean, wroteDelta:boolean} | {ok:false, error:string, dirtyKept:true}}
   */
  function flush(params = {}, graph, options = {}) {
    const key = String(params?.id ?? "session");
    const lock = acquireGraphLock(sessionPaths(root, key).dir);
    if (!lock.ok) return { ok: false, error: lock.error, dirtyKept: true };
    try {
      return flushUnlocked(params, graph, options);
    } finally {
      releaseGraphLock(lock);
    }
  }

  function flushUnlocked({ id, cwd } = {}, graph, { tree = false, full = false, closeout = false, repaired = false, incomplete = false, toolHint = "" } = {}) {
    const key = String(id ?? "session");
    const p = sessionPaths(root, key);
    let wroteBaseline = false;
    let wroteDelta = false;
    let baselineReplaced = false;
    let deltaCleared = false;
    let idRemap = null;
    let markerClearError = null;
    const gst = recoveryState(graph);
    if (gst.badBaseline !== undefined) {
      const isolation = quarantineBadBaseline(p, gst.badBaseline);
      if (isolation.error !== null) {
        return { ok: false, error: isolation.error, dirtyKept: true, baselineBlocked: true };
      }
      delete gst.badBaseline;
    }
    if (gst.deltaUnreadable === true) {
      const recovery = recoverUnreadableDelta(key, graph, p);
      if (!recovery.ok) {
        return { ok: false, error: recovery.error, dirtyKept: true, deltaUnreadable: true };
      }
      idRemap = recovery.idRemap ?? null;
      // 恢复成功：清除本图不可读标记，并强制本次及后续（直到基线替换+delta 清理完成）全量提交，
      // 不把新帧追加到坏尾/旧基线帧后面。恢复若只读到坏尾/旧基线帧，保留不完整保护。
      clearUnreadable(key, graph);
      if (recovery.incomplete === true) {
        historyTruncatedGraphs.add(graph);
        incompleteGraphs.add(graph);
      } else if (!historyTruncatedGraphs.has(graph)) {
        incompleteGraphs.delete(graph);
      }
      needsFullRewrite.add(graph);
    }
    const graphHasPending = pendingCutoffOf(graph) > 0;
    const graphHasHandoffs = normalizeHistoryHandoffs(graph?.historyHandoffs).length > 0;
    // 交接立即写入 v3 基线，最后一项结算后全量重写回 v1。旧版会隔离 v3 并另建空图，
    // 换版前必须先停写并运行 checkV1Rollback，不能依赖旧版拒读来保护数据。
    if (graphHasHandoffs) rollbackCompatBaseline.add(key);
    const mustFull = full === true || needsFullRewrite.has(graph) || graphHasPending || historyPendingOnDisk.has(key)
      || graphHasHandoffs || (rollbackCompatBaseline.has(key) && normalizeHistoryHandoffs(graph?.historyHandoffs).length === 0);
    // 不完整加载（delta 读取失败/截断等）与 repaired 同属不可信图：合并进同一个
    // repaired 护栏，确保两个 pruneStaleNodeDocs 调用点都跳过按图清理节点文档。
    repaired = repaired === true || incomplete === true || incompleteGraphs.has(graph);
    /** 基线替换（首次落盘 / 压缩重写共用）：临时文件 → rename 提交 → 清 delta。 */
    const replaceBaseline = () => {
      const text = toJSON(graph);
      const tmp = `${p.graphFile}.tmp`;
      port.writeFileSync(tmp, text, "utf8");
      step("graphTmp");
      // 先写“基线已修复待清理”标记再 rename：若在 rename 后、写标记前崩溃，盘上会是
      // 新基线 + 旧版 {version:1} 标记，加载无法证明新基线完整而永久停在隔离态。
      // 预写带新基线哈希的标记后：rename 前崩溃 -> 哈希不匹配仍保持保护；rename 后崩溃 -> 哈希匹配即可恢复清理。
      if (pendingHistoryMarkerClear.has(graph)) {
        const pendingMarker = JSON.stringify({ version: 1, pendingCleanup: true, baseHash: base16(text) });
        try {
          port.writeFileSync(p.historyIncompleteFile, pendingMarker, "utf8");
        } catch (error) {
          throw new Error(`历史不完整清理待办写入失败（未替换基线）：${String(error?.message ?? error)}`);
        }
      }
      port.renameSync(tmp, p.graphFile); // 提交点
      baselineReplaced = true;
      if (graphHasHandoffs) rollbackCompatBaseline.add(key);
      else rollbackCompatBaseline.delete(key);
      baseHash.set(key, base16(text));
      if (pendingCutoffOf(graph) > 0) historyPendingOnDisk.add(key);
      else historyPendingOnDisk.delete(key);
      clearUnreadable(key, graph);
      let keepFullRewrite = false;
      // 历史不完整标记只能在包含完整历史的修复基线已经替换成功后才删除并解除清理保护；
      // 删除失败时保留标记/保护，下一次 flush 继续全量重写后重试。
      if (pendingHistoryMarkerClear.has(graph)) {
        // 基线已提交且清理待办标记已在 rename 前写入当前基线哈希；这里只尝试删除。
        // 删除失败时保留 pendingCleanup 标记/保护，下一次 flush/load 继续确认基线并重试清理。
        try {
          port.rmSync(p.historyIncompleteFile, { force: true });
          pendingHistoryMarkerClear.delete(graph);
          historyTruncatedGraphs.delete(graph);
          incompleteGraphs.delete(graph);
        } catch (error) {
          needsFullRewrite.add(graph);
          keepFullRewrite = true;
          markerClearError = String(error?.message ?? error);
          warn(`chess-context: 历史不完整标记删除失败，继续保留清理待办并稍后重试：${markerClearError}`);
        }
      }
      // 基线替换只清掉“这一次提交已覆盖”的临时不完整；截断历史缺的记录并没有被补回来。
      if (!historyTruncatedGraphs.has(graph)) incompleteGraphs.delete(graph);
      step("rename");
      port.writeFileSync(p.deltaFile, "", "utf8");
      deltaCleared = true;
      if (!keepFullRewrite) needsFullRewrite.delete(graph);
      step("delta");
      wroteBaseline = true;
    };
    try {
      port.mkdirSync(p.dir, { recursive: true });
      // P1-11：落盘前校验图不变量（悬空边 / 失败边没原因 / agent 缺哈希）。
      const problems = validate(graph);
      if (problems.length > 0) {
        warn(`chess-context: 棋谱不变量告警 ${problems.length} 条：${problems.slice(0, 3).join("; ")}`);
      }

      // Optimistic cross-instance guard: a different engine generation may
      // have committed a newer baseline since this graph was loaded. Never
      // replace or append against that baseline with our stale graph.
      const baseWhenLoaded = baseHash.get(key);
      if (baseWhenLoaded !== undefined) {
        let diskNow = null;
        try { diskNow = port.existsSync(p.graphFile) ? base16(port.readFileSync(p.graphFile, "utf8")) : null; } catch { /* unreadable counts as changed */ }
        if (diskNow !== baseWhenLoaded) {
          return { ok: false, error: "棋谱基线已被其他实例更新，已拒绝用旧图覆盖；请重新加载", dirtyKept: true,
            baselineReplaced: false, deltaCleared: false };
        }
      }

      const dirty = peekDirty(graph);
      const scalarChanged = hasScalarChanges(graph);
      const edgeDocNodes = dirtyNodeDocIds(graph);
      const firstWrite = !treeWritten.has(key);

      // ── index.md ──────────────────────────────────────────────
      const needFullIndex = tree || firstWrite || treeWritten.get(key) !== toolHint || !port.existsSync(p.indexFile) || port.statSync(p.indexFile).size > INDEX_APPEND_LIMIT;
      if (needFullIndex) {
        port.writeFileSync(p.indexFile, renderIndexMd(graph, toolHint), "utf8");
        treeWritten.delete(key); // retry the index too if a later write fails
        step("index");
      } else if (!dirty.empty) {
        const append = renderIndexAppend(graph, dirty);
        if (append) port.appendFileSync(p.indexFile, `${append}\n`, "utf8");
        step("index");
      }

      // ── nodes/<id>.md ─────────────────────────────────────────
      let pending = nodesPendingMd.get(key);
      if (pending === undefined) {
        pending = new Set();
        nodesPendingMd.set(key, pending);
      }
      if (firstWrite) {
        port.mkdirSync(p.nodesDir, { recursive: true });
        for (const nodeId of Object.keys(graph.nodes)) {
          if (graph.nodes[nodeId]) port.writeFileSync(nodePath.join(p.nodesDir, `${nodeId}.md`), renderNodeMd(graph, nodeId), "utf8");
        }
        pending.clear();
        // ★ C145（审查 P2）：`firstWrite` 也要自愈 —— 旧代码只在稳态分支清理，
        //   于是「重启后的**第一次** tree 落盘」不清理陈旧 md（注释所宣称的自愈并不成立）。
        // ★ C149（复审 P2 的延伸）：**repaired 时绝不清** —— 图刚因「读不出/版本不符」被重建，
        //   内存里只有新建的少量节点，按「不在图里」删会把旧图真实的 nodes/*.md 全删。
        if (tree && !repaired) pruneStaleNodeDocs(port, p.nodesDir, graph);
        step("nodes");
      } else if (tree || closeout || pending.size > 0) {
        // closeout 后会话静止：pending 与本轮 dirty 都必须当次写出；普通 full 仍走原来的节流。
        port.mkdirSync(p.nodesDir, { recursive: true });
        const writeSet = new Set([...pending, ...dirty.nodes, ...edgeDocNodes]);
        for (const nodeId of writeSet) {
          if (!graph.nodes[nodeId]) continue;
          port.writeFileSync(nodePath.join(p.nodesDir, `${nodeId}.md`), renderNodeMd(graph, nodeId), "utf8");
        }
        pending.clear();
        // ★ C111：`tree` 落盘时顺手**自愈**陈旧文档 —— 节点被回滚/合并删除后，它的 md 会一直留在盘上
        //   （live 实测 94 个：id 全部紧邻 maxNode，是「写了又回滚」的残骸）。
        //   只删 `n<数字>.md` 且当前图里没有这个 id 的文件；其它文件一律不碰。
        // ★ C142（审查 P1-1）：内存图**不可信**时绝不清 ——
        //   graph.json 读不出来时 engine 会静默建空图（只 warn），此时按「不在图里」删除
        //   会把整个 nodes/ 清空（实测 3 个文档全删，而磁盘上的 graph.json 仍有它们）。
        //   判据：节点表非空 **且** order 非空（正常图两者都非空）。
        // ★ C149：repaired 时跳过（见下）
        if (tree && !repaired) pruneStaleNodeDocs(port, p.nodesDir, graph);
        step("nodes");
      } else {
        for (const nodeId of dirty.nodes) pending.add(nodeId);
        for (const nodeId of edgeDocNodes) if (graph.nodes?.[nodeId]) pending.add(nodeId);
      }

      // ── graph.json + delta（提交点 = rename）──────────────────
      const baseExists = port.existsSync(p.graphFile);
      if (!baseExists) {
        replaceBaseline();
      } else {
        let base = baseHash.get(key);
        if (base === undefined) {
          base = base16(port.readFileSync(p.graphFile, "utf8"));
          baseHash.set(key, base);
        }
        const baseBytes = port.statSync(p.graphFile).size;
        const deltaBytes = port.existsSync(p.deltaFile) ? port.statSync(p.deltaFile).size : 0;
        const compactLimit = Math.max(DELTA_COMPACT_MIN, Math.floor(baseBytes * DELTA_COMPACT_RATIO));
        if (mustFull || deltaBytes > compactLimit) {
          replaceBaseline();
        } else if (!dirty.empty || scalarChanged) {
          try {
            port.appendFileSync(p.deltaFile, encodeDeltaFrame(base, deltaFromDirty(graph, dirty)), "utf8");
          } catch (appendError) {
            // 可能已写入半帧：下次必须全量重写基线，绝不能继续往坏尾后追加。
            needsFullRewrite.add(graph);
            throw appendError;
          }
          step("delta");
          wroteDelta = true;
        }
      }
      // 节点文档与索引都写成功后，首次树写入才算完成；此前失败时重试仍会走首次写入补齐。
      treeWritten.set(key, toolHint);
      clearDirty(graph);
      step("clearDirty");
      const markerFailure = markerClearError === null
        ? {}
        : { repaired: true, repairedReason: `历史不完整标记删除失败（基线已提交）：${markerClearError}`, markerClearFailed: true, markerClearError };
      return { ok: true, baseHash: baseHash.get(key), wroteBaseline, wroteDelta, baselineReplaced, deltaCleared, ...(idRemap === null ? {} : { idRemap }), ...markerFailure };
    } catch (error) {
      // ★ A2-2 行为变更②：不吞错、也**不清 dirty** —— 下次 flush 会把这一轮变更一起写下去。
      // baselineReplaced 表示 graph.json rename 已成功（即便后续 delta 清理失败），
      // 供引擎用只读基线校验确认提交状态，避免误报失败。
      if (baselineReplaced && !deltaCleared) needsFullRewrite.add(graph);
      return { ok: false, error: String(error?.message ?? error), dirtyKept: true, baselineReplaced, deltaCleared, ...(idRemap === null ? {} : { idRemap }) };
    }
  }

  /** 落 `ledger-budget.json`（原子写）。失败返回 `{ok:false,error}`，不抛。 */
  function persistBudget(stats) {
    try {
      const p = sessionPaths(root, "_budget");
      port.mkdirSync(nodePath.dirname(p.budgetFile), { recursive: true });
      const tmp = `${p.budgetFile}.tmp-${process.pid}`;
      port.writeFileSync(tmp, JSON.stringify(stats, null, 1), "utf8");
      port.renameSync(tmp, p.budgetFile);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) };
    }
  }

  /**
   * ★ C662：这个会话还有**没写出去的节点文档**吗？
   *
   * 为什么必须问：`flush({full:true})` 在 `tree=false && pending 为空` 时走的是**节流**分支
   * （只把 `dirty.nodes` 攒进 `pending`，一个 `nodes/<id>.md` 都不写）。而冷图回收的闸门
   * 只要求「有过一次成功的 full 落盘」—— 于是「full 成功 + pending 非空 + dirty 为空」
   * 这个组合会被放行，**pending 里的节点文档就永远写不出来了**。
   *
   * 这不是理论：本机 doctor C110 实测 **135 个节点缺 md**（热清单省略行 `nodes/<id>.md`
   * 指向它们 ⇒ 空指针），根因正是「会话在被节流窗口内归档/回收」。
   * @param {string} id 会话 id
   * @returns {boolean}
   */
  function hasPendingNodeDocs(id) {
    const key = String(id ?? "session");
    return (nodesPendingMd.get(key)?.size ?? 0) > 0;
  }

  /** 仅在实际恢复完整历史后由引擎调用：安排下一次修复基线提交成功后删除持久化标记并解除保护。 */
  function clearHistoryTruncated(id, graph) {
    const key = String(id ?? "session");
    if (graph !== undefined && graph !== null) {
      // 不能在基线替换前提前解除 protection，否则本轮的 tree 清理会删掉尚未恢复到基线的旧节点文档。
      pendingHistoryMarkerClear.add(graph);
      needsFullRewrite.add(graph);
      return;
    }
    clearHistoryIncompleteMarker(key);
  }

  /** 忘掉一个会话的三张表（将来 `session/disposed` 的唯一清理点；本次不接）。 */
  function forget(id) {
    const key = String(id ?? "session");
    baseHash.delete(key);
    treeWritten.delete(key);
    nodesPendingMd.delete(key);
    unreadableBySession.delete(key);
    historyPendingOnDisk.delete(key);
    // forget 只清本进程内存状态：`.history-incomplete` 是磁盘保护标记，只有修复后的基线
    // 成功提交并由 flush/load 核对后才可清除；在这里删会让下一次加载把截断历史当完整。
  }

  return {
    root,
    load,
    readBaseline,
    flush,
    persistBudget,
    forget,
    hasPendingNodeDocs,
    isDeltaUnreadable,
    isIncompleteGraph,
    retryDeltaRecovery,
    clearHistoryTruncated,
    isHistoryTruncated(graph) {
      return graph !== null && graph !== undefined && historyTruncatedGraphs.has(graph);
    },
  };
}
