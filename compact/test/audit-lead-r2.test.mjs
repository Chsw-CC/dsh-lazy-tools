/**
 * audit-lead-r2.test.mjs —— PR #35 增量复审（20 条行内意见）的回归：
 * 缺口扣减、图编号清洗、回滚提交代次、锁所有权、合法单字符路径、YAML 扫描。
 */
import nodeFs from "node:fs";
import nodeOs from "node:os";
import nodePath from "node:path";
import { applyCloseoutOutcome } from "../src/rooms/closeout-plan.mjs";
import { sanitizeSummaryIds } from "../src/rooms/fold-quality.mjs";
import { createWorldTracker } from "../src/rooms/world.mjs";
import { findCompactionPluginMembers } from "../src/rooms/yaml-block-scalar.mjs";
import { presetRowsNeedingHomeLayer } from "../src/rooms/user-patch.mjs";
import { acquireGraphLock, graphLockPath, releaseGraphLock } from "../src/rooms/kifu-persist.mjs";
import {
  createGraph, addUserNode, addEdge, settleEdge, clearDirty,
} from "./graph-fixtures.mjs";
import { toJSON, peekDirty, restoreFromSnapshot } from "../src/rooms/kifu-model.mjs";

export const tests = {};

tests["r03 稀疏坐标分段全部成功时缺口必须清空"] = (t) => {
  const closeout = { partial: true, offlineUncoveredHead: { from: 10, end: 60, events: 6 } };
  const next = applyCloseoutOutcome(closeout, {
    tier: "chunked", folded: 3, chunks: 3,
    covered: [
      { start: 10, end: 20, events: 2 },
      { start: 30, end: 40, events: 2 },
      { start: 50, end: 60, events: 2 },
    ],
    remaining: [],
  });
  t.eq(next.offlineUncoveredHead, undefined, "六个事件全部覆盖后缺口应删除");
  t.eq(next.partial, undefined, "全部成功不得保留 partial");
  t.eq(next.folded, 3, "折了三段");
  // 只折前两段：仍剩一段，缺口必须保留未覆盖事件而不是被误当坐标长度。
  const partial = applyCloseoutOutcome({ offlineUncoveredHead: { from: 10, end: 60, events: 6 } }, {
    tier: "chunked", folded: 2, chunks: 3,
    covered: [{ start: 10, end: 20, events: 2 }, { start: 30, end: 40, events: 2 }],
    remaining: [{ from: 50, end: 60, events: 2 }],
  });
  t.eq(partial.partial, true, "未折完保持 partial");
  t.eq(partial.offlineUncoveredHead?.events, 2, "剩余事件数 = 6 - 2 - 2 = 2");
  t.eq(partial.offlineUncoveredHead?.from, 41, "前缀消费后游标推进到已覆盖段之后");
  // r3-00：下一次补折只剩最后一个稀疏分段；虽然 from=41 < start=50，仍必须识别为前缀并清账。
  const resumed = applyCloseoutOutcome(partial, {
    tier: "chunked", folded: 1, chunks: 1,
    covered: [{ start: 50, end: 60, events: 2 }],
    remaining: [],
  });
  t.eq(resumed.offlineUncoveredHead, undefined, "续折的最后稀疏分段必须扣减掉剩余缺口");
  t.eq(resumed.partial, undefined, "全部事件覆盖后不得仍为 partial");
  // unverified finding 的保守处理：稀疏缺口只覆盖尾段且区间没有 events 计数时，不得清空整个缺口。
  const suffixOnly = applyCloseoutOutcome({ offlineUncoveredHead: { from: 10, end: 60, events: 6 } }, {
    tier: "chunked", folded: 1, chunks: 3, covered: [{ start: 50, end: 60 }], remaining: [],
  });
  t.eq(suffixOnly.offlineUncoveredHead?.events, 6, "无事件计数的单尾段覆盖不得删除整个稀疏缺口");
  t.eq(suffixOnly.offlineUncoveredHead?.from, 10, "缺口起点保持不动");
};

tests["r04 斜杠连接的图编号引用不得被当成文件路径保护"] = (t) => {
  const graph = { nodes: {}, edges: { e20: { id: "e20", evidence: { start: 1, end: 2 } } } };
  const got = sanitizeSummaryIds("见 e20/e9999 成功；源码 src/e20/e9999.mjs 保留", graph, { start: 1, end: 2 });
  t.includes(got.text, "e20/e?", "不存在的 e9999 必须清洗，存在的 e20 保留");
  t.includes(got.text, "src/e20/e9999.mjs", "真实文件路径仍原样保护");
  t.eq(got.removed.includes("e9999"), true, "removed 记录 e9999");
  t.eq(got.removed.includes("e20"), false, "真实存在的 e20 不记录");
  // r3-01：e20/e9999.js 是真实文件路径（pathRe 只匹配到 e20/e9999 这一段，fileRe 因前界不匹配），必须保护前缀。
  const got2 = sanitizeSummaryIds("保留 e20/e9999.js；清理独立 e20/e9999", graph, { start: 1, end: 2 });
  t.includes(got2.text, "e20/e9999.js", "带扩展名的真实路径前缀不得被当纯编号组合清洗");
  t.includes(got2.text, "独立 e20/e?", "独立斜杠引用仍逐项清洗");
  t.eq(got2.removed.includes("e9999"), true, "仅独立引用的 e9999 被记录移除");
  // w4-00：句末英文句号不是文件扩展名，未知编号仍必须被清洗。
  const got3 = sanitizeSummaryIds("见 e20/e9999. 结束", graph, { start: 1, end: 2 });
  t.includes(got3.text, "e20/e?.", "句末点号后的未知编号必须清洗");
  t.eq(got3.removed.includes("e9999"), true, "removed 记录句末点号前的 e9999");
};

tests["r05 回滚只保留快照之后提交的版本；快照前的旧提交不得覆盖快照里的更晚结算"] = (t) => {
  const g = createGraph({ sessionId: "audit-r05", cwd: "/tmp" });
  const u = addUserNode(g, { seq: 1, text: "根" }).id;
  const e1 = addEdge(g, { from: u, intent: "先落盘未测", action: "bash(ls)" });
  clearDirty(g); // 第一次提交：e1 = untested
  settleEdge(g, e1, { result: "failure", verify: { kind: "exit", summary: "exit 1" }, errorSnippet: "boom" });
  const snapshot = toJSON(g); // 快照里是 failure（尚未落盘）
  const snapshotDirty = peekDirty(g);
  // 折叠失败前又产生未提交修改（比如换了 errorSnippet）
  g.edges[e1].errorSnippet = "changed during fold";
  restoreFromSnapshot(g, snapshot, snapshotDirty);
  t.eq(g.edges[e1]?.result, "failure", "快照里更晚的 failure 不得被快照前的 untested 提交顶掉");
  t.eq(g.edges[e1]?.errorSnippet, "boom", "回滚到快照时的未提交内容");
  // 对照：快照之后成功落盘的更新必须保留（旧提交属于快照前，不在此列）。
  const g2 = createGraph({ sessionId: "audit-r05b", cwd: "/tmp" });
  const u2 = addUserNode(g2, { seq: 1, text: "根" }).id;
  const e2 = addEdge(g2, { from: u2, intent: "快照后提交", action: "bash(ls)" });
  const snap2 = toJSON(g2);
  const dirty2 = peekDirty(g2);
  settleEdge(g2, e2, { result: "failure", verify: { kind: "exit", summary: "exit 1" } });
  clearDirty(g2); // 快照之后提交
  settleEdge(g2, e2, { result: "success", verify: { kind: "exit", summary: "exit 0" } }); // 又 dirty
  restoreFromSnapshot(g2, snap2, dirty2);
  t.eq(g2.edges[e2]?.result, "failure", "快照之后成功提交的 failure 必须保留，不被未提交 success 覆盖");
};

tests["r06/r07 存活进程的锁即使超龄也不回收；失效锁原子回收且只移除旧锁"] = (t) => {
  const dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), "gokifu-lock-r2-"));
  try {
    const lockFile = graphLockPath(dir);
    nodeFs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, at: Date.now() - 10 * 60_000, token: "live-old" }), "utf8");
    const blocked = acquireGraphLock(dir, { staleMs: 0 });
    t.eq(blocked.ok, false, "持有者仍存活时，再旧的锁也不能回收");
    t.eq(blocked.busy, true, "报告 busy");
    t.includes(nodeFs.readFileSync(lockFile, "utf8"), "live-old", "原锁文件保持不动");
    nodeFs.rmSync(lockFile);
    nodeFs.writeFileSync(lockFile, JSON.stringify({ pid: 2147483646, at: Date.now(), token: "dead-old" }), "utf8");
    // 回收闸门被存活进程占用时：不得抢闸门、不得删除死锁。
    nodeFs.writeFileSync(`${lockFile}.reclaim`, JSON.stringify({ pid: process.pid, at: Date.now(), token: "gate" }), "utf8");
    const gated = acquireGraphLock(dir);
    t.eq(gated.ok, false, "reclaim 闸门被存活进程持有 → busy");
    t.includes(nodeFs.readFileSync(lockFile, "utf8"), "dead-old", "不得绕过闸门回收");
    nodeFs.rmSync(`${lockFile}.reclaim`);
    const got = acquireGraphLock(dir);
    t.eq(got.ok, true, "闸门释放后死进程遗留锁可回收");
    t.eq(releaseGraphLock(got), true, "释放自己的锁");
    t.eq(nodeFs.existsSync(lockFile), false, "锁文件已移除");
    // r3-03：无法解析的闸门无法确认持有者，绝不能删除/进入回收。
    nodeFs.writeFileSync(lockFile, JSON.stringify({ pid: 2147483646, at: Date.now(), token: "dead-r3" }), "utf8");
    nodeFs.writeFileSync(`${lockFile}.reclaim`, "", "utf8");
    const malformedGate = acquireGraphLock(dir);
    t.eq(malformedGate.ok, false, "空/损坏闸门无法确认持有者时拒绝回收");
    t.eq(nodeFs.existsSync(`${lockFile}.reclaim`), true, "无法确认所有权的闸门不得删除");
    t.includes(nodeFs.readFileSync(lockFile, "utf8"), "dead-r3", "不得绕过闸门删除死锁");
    nodeFs.rmSync(`${lockFile}.reclaim`, { force: true });
    // r3-02：释放锁时临时 rm 失败应保留重试路径，下次 acquire 自动清理自己结束操作的遗留锁。
    const held = acquireGraphLock(dir);
    t.eq(held.ok, true, "回收后可正常获取");
    const realRm = nodeFs.rmSync;
    nodeFs.rmSync = (target, options) => {
      if (String(target) === lockFile) { const err = new Error("injected EACCES"); err.code = "EACCES"; throw err; }
      return realRm(target, options);
    };
    let releaseFailed;
    try { releaseFailed = releaseGraphLock(held); } finally { nodeFs.rmSync = realRm; }
    t.eq(releaseFailed, false, "临时 rm 失败导致本次释放返回 false");
    t.eq(nodeFs.existsSync(lockFile), true, "遗留锁仍在盘上");
    const retried = acquireGraphLock(dir);
    t.eq(retried.ok, true, "下一次 acquire 必须重试清理本进程已结束操作的遗留锁");
    t.eq(releaseGraphLock(retried), true, "新锁可正常释放");
    // w4-01：回收闸门释放遇临时错误时，保留已结束闸门操作的 token，下次回收先重试清理闸门。
    nodeFs.writeFileSync(lockFile, JSON.stringify({ pid: 2147483646, at: Date.now(), token: "dead-gate" }), "utf8");
    const realRm2 = nodeFs.rmSync;
    nodeFs.rmSync = (target, options) => {
      if (String(target).endsWith(".reclaim")) { const err = new Error("injected gate EACCES"); err.code = "EACCES"; throw err; }
      return realRm2(target, options);
    };
    let firstAcquire;
    try { firstAcquire = acquireGraphLock(dir); } finally { nodeFs.rmSync = realRm2; }
    t.eq(firstAcquire.ok, true, "回收死锁成功（闸门释放失败不撤销已拿到的主锁）");
    t.eq(nodeFs.existsSync(`${lockFile}.reclaim`), true, "模拟：旧闸门文件仍在盘上");
    t.eq(releaseGraphLock(firstAcquire), true, "释放主锁");
    nodeFs.writeFileSync(lockFile, JSON.stringify({ pid: 2147483646, at: Date.now(), token: "dead-gate-2" }), "utf8");
    const secondAcquire = acquireGraphLock(dir);
    t.eq(secondAcquire.ok, true, "下次回收必须按保存的闸门 token 重试清理旧闸门并拿到锁");
    t.eq(nodeFs.existsSync(`${lockFile}.reclaim`), false, "旧闸门已清理且新闸门已正确释放");
    t.eq(releaseGraphLock(secondAcquire), true, "释放主锁");
  } finally {
    nodeFs.rmSync(dir, { recursive: true, force: true });
  }
};

tests["r11 合法重复单字符路径恢复，带路径标点的历史污染仍被过滤"] = (t) => {
  const dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), "gokifu-world-r2-"));
  try {
    const w = createWorldTracker({ cwd: dir });
    w.restore(["a", "a", "a"]);
    t.eq(w.size, 1, "三个重复单字符路径应恢复为一个绝对路径");
    const w2 = createWorldTracker({ cwd: dir });
    w2.restore(["a", "b", "c"]);
    t.eq(w2.size, 3, "三个不同单字符文件名也是合法路径，不得仅凭长度丢弃");
    const ws = createWorldTracker({ cwd: dir });
    ws.touch("  ");
    t.eq(ws.size, 1, "r3-05：仅由空格组成的合法文件名不得被 trim 误丢");
    const polluted = createWorldTracker({ cwd: dir });
    polluted.restore(["D", ":", "/", "p", "r", "o", "j", "/", "a", "."]);
    t.eq(polluted.size, 0, "带路径标点的逐字符污染仍过滤");
  } finally {
    nodeFs.rmSync(dir, { recursive: true, force: true });
  }
};

tests["r12/r13 YAML 结构扫描：普通标量逗号后的引号不跨行；引号内 suffix: | 不让块标量吞掉闭合引号"] = (t) => {
  const plain = [
    "- id: preset-r12",
    "  name: '@deepseek-ai/dsh-agent-preset'",
    "  config:",
    "    persona:",
    "      note: Say, \"hello",
    "    plugins:",
    "      - id: compaction-basic",
    "        name: '@deepseek-ai/dsh-compaction-basic'",
    "",
  ];
  const foundPlain = findCompactionPluginMembers(plain);
  t.eq(foundPlain.structured, true, "普通标量场景仍识别结构化 preset");
  t.eq(foundPlain.members.length, 1, "真实 plugins 成员被找到");
  t.eq(foundPlain.members[0]?.idIndex, 6, "成员行号指向真实 plugins 之后");
  t.eq(Number.isInteger(foundPlain.members[0]?.nameIndex), true, "成员 name 也定位到真实行，普通标量逗号引号不得把后续结构全吞掉");

  const quoted = [
    "- id: preset-r13",
    "  name: '@deepseek-ai/dsh-agent-preset'",
    "  config:",
    "    persona:",
    '      suffix: "hello',
    "        suffix: |",
    '          world"',
    "    plugins:",
    "      - id: compaction-basic",
    "        name: '@deepseek-ai/dsh-compaction-basic'",
    "",
  ];
  const foundQuoted = findCompactionPluginMembers(quoted);
  t.eq(foundQuoted.structured, true, "跨行引号内出现 suffix: | 时仍识别结构化 preset");
  t.eq(foundQuoted.members.length, 1, "闭合引号后的真实 plugins 成员被找到");
  t.eq(foundQuoted.members[0]?.idIndex, 8, "成员行号指向真实 plugins 之后");
  t.eq(Number.isInteger(foundQuoted.members[0]?.nameIndex), true, "闭合引号之后的结构必须重新可见");

  // r3-06：普通标量续行里的引号也只是正文，不得开启跨行引号吞掉后续真实 plugins。
  const multiPlain = [
    "- id: preset-r306",
    "  name: '@deepseek-ai/dsh-agent-preset'",
    "  config:",
    "    persona:",
    '      prefix: Say "hello',
    '        world "still plain',
    "    plugins:",
    "      - id: compaction-basic",
    "        name: '@deepseek-ai/dsh-compaction-basic'",
    "",
  ];
  const foundMulti = findCompactionPluginMembers(multiPlain);
  t.eq(foundMulti.structured, true, "普通标量多行续行仍识别结构化 preset");
  t.eq(foundMulti.members.length, 1, "续行引号不得屏蔽真实 plugins 成员");
  t.eq(foundMulti.members[0]?.idIndex, 7, "成员行号指向真实 plugins 之后");

  // w4-05：同级带引号键开始前必须结束普通标量续行，之后的真实 plugins 仍被识别。
  const siblingQuotedKey = [
    "- id: preset-w405",
    "  name: '@deepseek-ai/dsh-agent-preset'",
    "  config:",
    "    prefix: hello",
    '    "x: ": goodbye',
    "    plugins:",
    "      - id: compaction-basic",
    "        name: '@deepseek-ai/dsh-compaction-basic'",
    "",
  ];
  const foundSibling = findCompactionPluginMembers(siblingQuotedKey);
  t.eq(foundSibling.structured, true, "含同级带引号键的 preset 仍识别结构化");
  t.eq(foundSibling.members.length, 1, "同级带引号键后的真实 plugins 成员不得被跨行引号屏蔽");
  t.eq(foundSibling.members[0]?.idIndex, 6, "成员行号指向真实 plugins 之后");
};

tests["r09/r10 合并插入同 ID 更新时保留 |+ 尾部空行与块标量正文的空白缩进"] = (t) => {
  const base = [
    "- id: preset-r09",
    "  name: '@deepseek-ai/dsh-agent-preset'",
    "  config:",
    "    persona:",
    "      suffix: |+",
    "        hello",
    "",
    "    plugins:",
    "      - id: compaction-basic",
    "        name: '@deepseek-ai/dsh-compaction-basic'",
    "- id: preset-r09",
    "  disabled: true",
    "",
  ].join("\n");
  const rows = presetRowsNeedingHomeLayer(base);
  t.eq(rows.length, 1, "合并为一条最终 preset 行");
  t.includes(rows[0].text, "suffix: |+\n        hello\n\n    plugins:", "|+ 正文后的尾部空行合并后仍保留");
  t.includes(rows[0].text, "  disabled: true", "后置同 ID 的 disabled 字段仍并入");

  const inserted = [
    "- insert:",
    "    - id: preset-r10",
    "      name: '@deepseek-ai/dsh-agent-preset'",
    "      config:",
    "        persona:",
    "          suffix: |+",
    "            hello",
    "              ",
    "            world",
    "        plugins:",
    "          - id: compaction-basic",
    "            name: '@deepseek-ai/dsh-compaction-basic'",
    "",
  ].join("\n");
  const rows2 = presetRowsNeedingHomeLayer(inserted);
  t.eq(rows2.length, 1, "顶层 insert 子项被识别并展开");
  t.includes(rows2[0].text, "        hello\n          \n        world", "块标量正文纯空白行比内容缩进多出的两个空格保留");
};
