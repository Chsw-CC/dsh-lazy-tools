/**
 * audit-persist.test.mjs —— CodeRabbit 审计修复回归（04/05/06/07/11/18/19 + 回灌并发安全）。
 */
import nodeFs from "node:fs";
import nodeOs from "node:os";
import nodePath from "node:path";
import { createHash } from "node:crypto";

import {
  addEdge,
  addUserNode,
  clearDirty,
  createGraph,
  encodeDeltaFrame,
  invalidateGraphCaches,
  markEdgeDirty,
  markNodeDirty,
  peekDirty,
  renderIndexMd,
  restoreFromSnapshot,
  settleEdge,
  toJSON,
} from "./graph-fixtures.mjs";
import {
  acquireGraphLock,
  createFsPort,
  createPersistStore,
  graphLockPath,
  releaseGraphLock,
  sessionPaths,
} from "../src/rooms/kifu-persist.mjs";
import {
  DELTA_NAME,
  SIDECAR_NAME,
  apply,
  mergeSidecar,
  verify,
} from "../src/rooms/migrate.mjs";
import {
  buildOverrideRow,
  directDisabledInfo,
  extractPresetBlocks,
  hasDirectConfigField,
  hasNativeCompaction,
  scanForeignPresetSourcesDetailed,
  swapCompactionWithReport,
} from "../src/rooms/foreign-presets.mjs";
import { findCompactionPluginMembers } from "../src/rooms/yaml-block-scalar.mjs";
import { parseEngineBlock } from "../src/rooms/preset-format.mjs";

const tmpDir = (prefix) => nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), prefix));
const SESSION = { id: "audit-session", cwd: "D:/tmp/audit" };

export const tests = {};

tests["审计04 展开首字段后 config/disabled 位于首键仍生效"] = (t) => {
  const configFirst = ["- config:", "    plugins: []", "  id: preset-demo"].join("\n");
  t.eq(hasDirectConfigField(configFirst, 0, 2), true, "`- config:` 首字段必须识别为直接 config 字段");
  const disabledFirst = ["- disabled: true", "  id: preset-demo", "  config:", "    plugins: []"].join("\n");
  const info = directDisabledInfo(disabledFirst, 0, 2);
  t.eq(info.value, true, "`- disabled: true` 首字段必须读出 true");
  t.eq(info.uncertain, false, "首字段 disabled 不应标为不确定");

  const root = tmpDir("gokifu-audit04-");
  try {
    const profile = nodePath.join(root, "desktop");
    const pkg = nodePath.join(profile, "node_modules", "dsh-third");
    nodeFs.mkdirSync(pkg, { recursive: true });
    nodeFs.writeFileSync(nodePath.join(pkg, "package.json"), JSON.stringify({ name: "dsh-third", dsh: { bundle: { patch: "./cordis.patch.yml" } } }), "utf8");
    const patch = [
      "- id: preset-third",
      "  name: '@deepseek-ai/dsh-agent-preset'",
      "  config:",
      "    plugins:",
      "      - id: compaction-basic",
      "        name: '@deepseek-ai/dsh-compaction-basic'",
      "- config:",
      "    plugins: []",
      "  id: preset-third",
      "- id: preset-third-disabled",
      "  name: '@deepseek-ai/dsh-agent-preset'",
      "  config:",
      "    plugins:",
      "      - id: compaction-basic",
      "        name: '@deepseek-ai/dsh-compaction-basic'",
      "- disabled: true",
      "  id: preset-third-disabled",
      "",
    ].join("\n");
    nodeFs.writeFileSync(nodePath.join(pkg, "cordis.patch.yml"), patch, "utf8");
    const scan = scanForeignPresetSourcesDetailed(profile, { activeBundles: ["dsh-third"] });
    t.eq(scan.sources.length, 2, "两个原生候选都被扫描到");
    t.eq(scan.sources.every((source) => source.shadowedByLater === true), true, "后续首字段 config/disabled 覆盖必须遮蔽旧候选，避免保留已撤销授权");
  } finally {
    nodeFs.rmSync(root, { recursive: true, force: true });
  }
};

tests["审计05 快照后已落盘又变 dirty 的边/节点回滚不得删除"] = (t) => {
  const root = tmpDir("gokifu-audit05-");
  try {
    const store = createPersistStore({ port: createFsPort(), root });
    const g = createGraph({ sessionId: SESSION.id, cwd: SESSION.cwd });
    const u = addUserNode(g, { seq: 1, text: "根目标" }).id;
    store.flush(SESSION, g, { tree: true });
    const snapshot = toJSON(g);
    const snapshotDirty = peekDirty(g);

    const e1 = addEdge(g, { from: u, intent: "已提交的边", action: "bash(ls)" });
    const n2 = addUserNode(g, { seq: 2, text: "已提交的节点" }).id;
    t.eq(store.flush(SESSION, g, { tree: false }).wroteDelta, true, "快照后创建的边/节点先成功落盘");
    settleEdge(g, e1, { result: "failure", verify: { kind: "exit", summary: "exit 1" }, errorSnippet: "boom" });
    markNodeDirty(g, n2);
    t.eq(peekDirty(g).edges.includes(e1), true, "夹具前提：e1 提交后又变为 dirty");

    restoreFromSnapshot(g, snapshot, snapshotDirty);
    t.eq(Object.keys(g.edges).includes(e1), true, "已提交后再次 dirty 的边在回滚时不得被删除");
    t.eq(g.edges[e1]?.result, "untested", "回滚恢复到最后一次已提交版本，而非失败折叠的未提交修改");
    t.eq(Object.keys(g.nodes).includes(n2), true, "已提交后再次 dirty 的节点在回滚时不得被删除");
    t.eq(peekDirty(g).edges.includes(e1), true, "保留的已提交边重新标 dirty，等待再次落盘");

    store.flush(SESSION, g, { tree: true });
    const loaded = createPersistStore({ port: createFsPort(), root }).load(SESSION).graph;
    t.eq(Boolean(loaded.edges[e1]), true, "回滚并落盘后，磁盘上仍保留已提交的边");
    t.eq(Boolean(loaded.nodes[n2]), true, "回滚并落盘后，磁盘上仍保留已提交的节点");
  } finally {
    nodeFs.rmSync(root, { recursive: true, force: true });
  }
};

tests["审计06 边变化刷新端点节点文档（新增/改向，且写后清除待办）"] = (t) => {
  const root = tmpDir("gokifu-audit06-");
  try {
    const store = createPersistStore({ port: createFsPort(), root });
    const g = createGraph({ sessionId: SESSION.id, cwd: SESSION.cwd });
    const u1 = addUserNode(g, { seq: 1, text: "一" }).id;
    const u2 = addUserNode(g, { seq: 2, text: "二" }).id;
    store.flush(SESSION, g, { tree: true });
    const p = sessionPaths(root, SESSION.id);
    const doc = (id) => nodeFs.readFileSync(nodePath.join(p.nodesDir, `${id}.md`), "utf8");

    const e1 = addEdge(g, { from: u1, intent: "新出边", action: "bash(echo hi)" });
    t.eq(store.flush(SESSION, g, { tree: false }).ok, true, "普通 flush 成功");
    t.eq(store.flush(SESSION, g, { tree: true }).ok, true, "后续 tree flush 成功");
    t.includes(doc(u1), e1, "新增边的 from 端点文档必须刷新并出现新边");
    t.eq(store.hasPendingNodeDocs(SESSION.id), false, "端点文档写入成功后待办清空");

    // 边改向：原端点也要刷新掉旧边，新端点出现该边。
    g.edges[e1].from = u2;
    markEdgeDirty(g, e1);
    invalidateGraphCaches(g);
    t.eq(store.flush(SESSION, g, { tree: true }).ok, true, "改向后的 tree flush 成功");
    t.eq(doc(u1).includes(`- ${e1}`), false, "原端点文档必须刷新，不再显示已改向的旧出边");
    t.includes(doc(u2), e1, "新端点文档必须出现改向后的边");
  } finally {
    nodeFs.rmSync(root, { recursive: true, force: true });
  }
};

tests["审计07 仅标量变化（foldCount/foldMarks）也必须写入 delta，无变化才跳过"] = (t) => {
  const root = tmpDir("gokifu-audit07-");
  try {
    const store = createPersistStore({ port: createFsPort(), root });
    const g = createGraph({ sessionId: SESSION.id, cwd: SESSION.cwd });
    addUserNode(g, { seq: 1, text: "根节点" });
    store.flush(SESSION, g, { tree: true });
    clearDirty(g);
    const mark = { at: 1000, seqStart: 1, seqEnd: 2, nodeIds: ["n1"], edgeIds: [] };
    g.foldCount = 1;
    g.foldMarks = [mark];
    g.updatedAt = g.updatedAt + 10;
    t.eq(peekDirty(g).empty, true, "夹具前提：没有任何实体 dirty");
    const p = sessionPaths(root, SESSION.id);
    const written = store.flush(SESSION, g, { tree: true });
    t.eq(written.ok, true, "标量 flush 成功");
    t.eq(written.wroteDelta, true, "只有标量变化时必须写 delta 帧");
    const loaded = createPersistStore({ port: createFsPort(), root }).load(SESSION).graph;
    t.eq(loaded.foldCount, 1, "重启后 foldCount 保留");
    t.eq(loaded.foldMarks.length, 1, "重启后 foldMarks 保留");

    const deltaAfter = nodeFs.readFileSync(p.deltaFile, "utf8");
    const idle = store.flush(SESSION, g, { tree: false });
    t.eq(idle.ok, true, "无变化 flush 成功");
    t.eq(idle.wroteDelta || idle.wroteBaseline, false, "没有任何变化时仍跳过图数据写入");
    t.eq(nodeFs.readFileSync(p.deltaFile, "utf8"), deltaAfter, "无变化 flush 不改写 delta");
  } finally {
    nodeFs.rmSync(root, { recursive: true, force: true });
  }
};

tests["审计11 verify 按 only 子集校验时使用同范围计数，不误报未选会话"] = (t) => {
  const root = tmpDir("gokifu-audit11-");
  const backupRoot = tmpDir("gokifu-audit11-bak-");
  const NOW = Date.now();
  try {
    const makeSession = (id) => {
      const dir = nodePath.join(root, id);
      nodeFs.mkdirSync(dir, { recursive: true });
      const g = createGraph({ sessionId: id });
      const u = addUserNode(g, { seq: 1, text: "目标" }).id;
      const candidate = addEdge(g, { from: u, intent: "陈旧未落地", action: "bash(long)" });
      g.edges[candidate].ts = NOW - 3 * 3600 * 1000;
      const broken = addEdge(g, { from: "n-missing", intent: "悬空来源", action: "bash(x)" });
      settleEdge(g, broken, { to: u, result: "unverified", verify: { kind: "no-exit", summary: "x" } });
      nodeFs.writeFileSync(nodePath.join(dir, "graph.json"), toJSON(g), "utf8");
      nodeFs.writeFileSync(nodePath.join(dir, "index.md"), renderIndexMd(g), "utf8");
    };
    makeSession("A");
    makeSession("B");
    const summary = apply(root, { now: NOW, backupRoot, maxAgeMs: 0 });
    t.eq(summary.candidates, 2, "apply 全局 candidates=2");
    t.eq(summary.fromBroken, 2, "apply 全局 fromBroken=2");
    const subset = verify(root, { now: NOW, backupDir: summary.backupDir, only: ["A"] });
    t.eq(subset.ok, true, `only 子集校验不应拿全局计数比较：${subset.problems.join("; ")}`);
    t.eq(subset.candidates, 1, "子集只统计自身 candidates");
    t.eq(subset.fromBroken, 1, "子集只统计自身 fromBroken");
    t.eq(summary.sessionCounts.A.candidates, 1, "APPLY.json 保存逐会话 candidates");
    t.eq(summary.sessionCounts.B.fromBroken, 1, "APPLY.json 保存逐会话 fromBroken");
  } finally {
    nodeFs.rmSync(root, { recursive: true, force: true });
    nodeFs.rmSync(backupRoot, { recursive: true, force: true });
  }
};

tests["审计18 跳过 YAML 文档头后定位真实引擎成员；根结构不明时拒绝误改"] = (t) => {
  const doc = [
    "---",
    "- id: preset-demo",
    "  name: '@deepseek-ai/dsh-agent-preset'",
    "  config:",
    "    id: demo",
    "    metadata:",
    "      examples:",
    "        - id: gokifu-compact",
    "          name: 'dsh-gokifu-compact/engine'",
    "          config:",
    "            maxTokens: 11111",
    "    plugins:",
    "      - id: gokifu-compact",
    "        name: 'dsh-gokifu-compact/engine'",
    "        config:",
    "          maxTokens: 22222",
    "",
  ].join("\n");
  const found = findCompactionPluginMembers(doc.split("\n"));
  t.eq(found.structured, true, "带 --- 文档头的 preset 仍识别为结构化文档");
  const parsed = parseEngineBlock(doc);
  t.ok(parsed !== null, "parseEngineBlock 应能解析真实引擎成员");
  t.eq(parsed.config.maxTokens, 22222, "必须定位真实 config.plugins 成员，而不是前面的 metadata 示例");

  const mappingRoot = [
    "---",
    "metadata:",
    "  examples:",
    "    - id: gokifu-compact",
    "      name: 'dsh-gokifu-compact/engine'",
    "      config:",
    "        maxTokens: 33333",
    "",
  ].join("\n");
  const uncertain = findCompactionPluginMembers(mappingRoot.split("\n"));
  t.eq(uncertain.structured, true, "完整文档根不是序列时不能降为片段模式");
  t.eq(uncertain.uncertain, true, "根结构无法确认时必须返回 uncertain");
  t.eq(parseEngineBlock(mappingRoot), null, "不确定文档不得退回全文 idRe 误改示例");

  const fragment = ["- id: compaction-basic", "  name: '@deepseek-ai/dsh-compaction-basic'"].join("\n");
  t.eq(findCompactionPluginMembers(fragment.split("\n")).structured, false, "独立成员片段保留旧兼容路径");
};

tests["审计19 跨行引号字符串中的伪 plugins 不当作真实结构键"] = (t) => {
  const doubleQuoted = [
    "- id: preset-demo",
    "  name: '@deepseek-ai/dsh-agent-preset'",
    "  config:",
    "    id: demo",
    '    note: "示例',
    "    plugins:",
    "      - id: compaction-basic",
    "        name: '@deepseek-ai/dsh-compaction-basic'",
    '      示例结束"',
    "    plugins:",
    "      - id: compaction-basic",
    "        name: '@deepseek-ai/dsh-compaction-basic'",
    "",
  ].join("\n");
  const found = findCompactionPluginMembers(doubleQuoted.split("\n"));
  t.eq(found.structured, true, "结构化 preset 识别成功");
  t.eq(found.members.length, 1, "只定位真实 plugins 下的成员");
  t.eq(found.members[0].idIndex, 10, "成员位置指向真实 plugins 之后的行，而非跨行引号里的示例");
  t.eq(hasNativeCompaction(doubleQuoted), true, "真实原生压缩成员被识别");
  const swapped = swapCompactionWithReport(doubleQuoted);
  t.ok(swapped.text !== null, "应能替换真实原生压缩成员");
  t.includes(swapped.text, '    note: "示例\n    plugins:\n      - id: compaction-basic\n        name: \'@deepseek-ai/dsh-compaction-basic\'\n      示例结束"', "跨行引号字符串里的示例必须原样保留");
  t.includes(swapped.text, "    plugins:\n      - id: gokifu-compact\n        name: 'dsh-gokifu-compact/engine'", "真实 plugins 下的原生成员必须被替换");

  const singleQuoted = [
    "- id: preset-demo",
    "  name: '@deepseek-ai/dsh-agent-preset'",
    "  config:",
    "    id: demo",
    "    note: '示例",
    "    plugins:",
    "      - id: compaction-basic",
    '        name: "@deepseek-ai/dsh-compaction-basic"',
    "      结束'",
    "    plugins:",
    "      - id: compaction-basic",
    "        name: '@deepseek-ai/dsh-compaction-basic'",
    "",
  ].join("\n");
  const singleFound = findCompactionPluginMembers(singleQuoted.split("\n"));
  t.eq(singleFound.members.length, 1, "跨行单引号字符串里的示例不产生伪成员");
  t.eq(singleFound.members[0].idIndex, 10, "单引号续行后定位到真实成员");
  const blocks = extractPresetBlocks(singleQuoted);
  t.eq(blocks.length, 1, "整段 preset 块可提取");
  const row = buildOverrideRow(blocks[0]);
  t.ok(row !== null, "真实原生成员可生成覆盖行");
  t.includes(row.text, "      - id: compaction-basic\n        name: \"@deepseek-ai/dsh-compaction-basic\"", "单引号字符串内的示例保持原样");
};

function archivedFixture(prefix) {
  const root = tmpDir(`${prefix}-root-`);
  const backupRoot = tmpDir(`${prefix}-bak-`);
  const dir = nodePath.join(root, "sess-merge");
  nodeFs.mkdirSync(dir, { recursive: true });
  const NOW = Date.now();
  const g = createGraph({ sessionId: "sess-merge" });
  const u = addUserNode(g, { seq: 1, text: "根" }).id;
  const e = addEdge(g, { from: u, intent: "残留", action: "bash(x)" });
  g.edges[e].ts = NOW - 24 * 3600 * 1000;
  settleEdge(g, e, { result: "failure", verify: { kind: "exit", summary: "exit 1" }, errorSnippet: "boom" });
  nodeFs.writeFileSync(nodePath.join(dir, "graph.json"), toJSON(g), "utf8");
  nodeFs.writeFileSync(nodePath.join(dir, "index.md"), renderIndexMd(g), "utf8");
  const summary = apply(root, { now: NOW, backupRoot, maxAgeMs: 0 });
  return { root, backupRoot, dir, now: NOW, edgeId: e, archived: summary };
}

tests["架构B 回灌与引擎共用排他锁：锁被占用拒绝提交且保留原数据"] = (t) => {
  const fx = archivedFixture("gokifu-audit-b1-");
  try {
    const graphFile = nodePath.join(fx.dir, "graph.json");
    const deltaFile = nodePath.join(fx.dir, DELTA_NAME);
    const beforeGraph = nodeFs.readFileSync(graphFile, "utf8");
    const beforeDelta = nodeFs.existsSync(deltaFile) ? nodeFs.readFileSync(deltaFile, "utf8") : null;
    const lockFile = graphLockPath(fx.dir);
    nodeFs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, at: Date.now(), token: "held-by-writer" }), "utf8");

    const merge = mergeSidecar(fx.dir, { apply: true, backupRoot: fx.backupRoot, stamp: new Date(fx.now + 1) });
    t.eq(merge.ok, false, "锁被其他写入方持有时回灌必须拒绝");
    t.ok(merge.errors.some((line) => line.includes("锁定")), `错误信息应说明锁冲突：${merge.errors.join("; ")}`);
    t.eq(merge.backupDir, "", "拒绝提交时不创建备份");
    t.eq(nodeFs.readFileSync(graphFile, "utf8"), beforeGraph, "graph.json 保持原样");
    t.eq(nodeFs.existsSync(deltaFile) ? nodeFs.readFileSync(deltaFile, "utf8") : null, beforeDelta, "delta 保持原样");
    t.eq(nodeFs.readFileSync(lockFile, "utf8").includes("held-by-writer"), true, "不得删除其他写入方的锁");

    // 引擎 flush 同样共用该锁：被占用时保留 dirty 且不改盘。
    const engineRoot = tmpDir("gokifu-audit-b1-engine-");
    try {
    const engineStore = createPersistStore({ port: createFsPort(), root: engineRoot });
    const enginePaths = sessionPaths(engineRoot, "sess-merge");
    nodeFs.mkdirSync(enginePaths.dir, { recursive: true });
    nodeFs.writeFileSync(graphLockPath(enginePaths.dir), JSON.stringify({ pid: process.pid, at: Date.now(), token: "held-engine" }), "utf8");
    const g = createGraph({ sessionId: "sess-merge" });
    addUserNode(g, { seq: 1, text: "引擎新写" });
    const flushed = engineStore.flush({ id: "sess-merge", cwd: "" }, g, { tree: false });
    t.eq(flushed.ok, false, "锁被占用时引擎 flush 必须拒绝");
    t.eq(flushed.dirtyKept, true, "拒绝时保留 dirty");
    t.eq(nodeFs.existsSync(enginePaths.graphFile), false, "引擎 flush 被拒后基线未创建");
    t.eq(nodeFs.readFileSync(graphLockPath(enginePaths.dir), "utf8").includes("held-engine"), true, "引擎不得删除其他写入方的锁");
    } finally {
      nodeFs.rmSync(engineRoot, { recursive: true, force: true });
    }
  } finally {
    nodeFs.rmSync(fx.root, { recursive: true, force: true });
    nodeFs.rmSync(fx.backupRoot, { recursive: true, force: true });
  }
};

tests["架构B 死进程遗留锁可回收；提交前核对 delta 版本冲突则保留现有数据拒绝提交"] = (t) => {
  const fx = archivedFixture("gokifu-audit-b2-");
  try {
    const graphFile = nodePath.join(fx.dir, "graph.json");
    const deltaFile = nodePath.join(fx.dir, DELTA_NAME);
    const lockFile = graphLockPath(fx.dir);
    nodeFs.writeFileSync(lockFile, JSON.stringify({ pid: 2147483646, at: Date.now(), token: "dead" }), "utf8");
    const reclaimed = acquireGraphLock(fx.dir);
    t.eq(reclaimed.ok, true, "持有进程已死的遗留锁必须可回收");
    t.eq(typeof reclaimed.token, "string", "返回持有者 token");
    t.eq(releaseGraphLock(reclaimed), true, "释放自己的锁成功");
    t.eq(nodeFs.existsSync(lockFile), false, "释放后锁文件移除");
  } finally {
    nodeFs.rmSync(fx.root, { recursive: true, force: true });
    nodeFs.rmSync(fx.backupRoot, { recursive: true, force: true });
  }

  const fx2 = archivedFixture("gokifu-audit-b3-");
  const originalRead = nodeFs.readFileSync;
  try {
    const graphFile = nodePath.join(fx2.dir, "graph.json");
    const deltaFile = nodePath.join(fx2.dir, DELTA_NAME);
    const indexFile = nodePath.join(fx2.dir, "index.md");
    const beforeGraph = originalRead.call(nodeFs, graphFile, "utf8");
    const baseHash = createHash("sha256").update(beforeGraph, "utf8").digest("hex").slice(0, 16);
    let injected = false;
    // 模拟不遵守锁的外部写入方：在回灌读取快照之后、提交之前向 delta 追加一帧。
    nodeFs.readFileSync = function patched(file, ...args) {
      const value = originalRead.call(nodeFs, file, ...args);
      if (!injected && file === indexFile) {
        injected = true;
        const frame = encodeDeltaFrame(baseHash, { v: 1, scalars: { foldCount: 9 } });
        nodeFs.appendFileSync(deltaFile, frame, "utf8");
      }
      return value;
    };
    const merge = mergeSidecar(fx2.dir, { apply: true, backupRoot: fx2.backupRoot, stamp: new Date(fx2.now + 1) });
    nodeFs.readFileSync = originalRead;
    t.eq(injected, true, "夹具确实在快照后追加了增量");
    t.eq(merge.ok, false, "提交前发现 delta 版本变化必须拒绝提交");
    t.ok(merge.errors.some((line) => line.includes("已被其他写入方更新")), `错误信息应说明版本冲突：${merge.errors.join("; ")}`);
    t.eq(nodeFs.readFileSync(graphFile, "utf8"), beforeGraph, "冲突时不得替换基线");
    const deltaNow = nodeFs.readFileSync(deltaFile, "utf8");
    t.ok(deltaNow.includes('"foldCount":9'), "冲突时保留并发写入的新增量");
    t.eq(merge.backupDir, "", "提交前发现冲突不创建备份");
  } finally {
    nodeFs.readFileSync = originalRead;
    nodeFs.rmSync(fx2.root, { recursive: true, force: true });
    nodeFs.rmSync(fx2.backupRoot, { recursive: true, force: true });
  }
};
