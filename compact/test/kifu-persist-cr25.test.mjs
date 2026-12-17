import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkV1Rollback, createFsPort, createPersistStore, sessionPaths } from "../src/rooms/kifu-persist.mjs";
import { addUserNodeId, createGraph, encodeDeltaFrame, peekDirty, toJSON } from "./graph-fixtures.mjs";

const session = { id: "fixture-persist", cwd: "/fixture" };
const fresh = () => createGraph({ sessionId: session.id, cwd: session.cwd });
const add = (graph, seq) => addUserNodeId(graph, { seq, text: `node-${seq}` });

function fixture(fn) {
  const root = fs.mkdtempSync(fileURLToPath(new URL("./.harness-cr25-", import.meta.url)));
  try {
    const p = sessionPaths(root, session.id);
    fs.mkdirSync(p.dir, { recursive: true });
    fn(root, p, createFsPort());
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export const tests = {};
for (const failure of ["marker", "backup", "rename"]) {
  tests[`CR25 坏基线 ${failure} 故障阻止普通及全量提交，修复后重试保留新账`] = () => fixture((root, p, port) => {
    const bad = Buffer.from([123, 255, 34]);
    fs.writeFileSync(p.graphFile, bad);
    fs.writeFileSync(p.deltaFile, "original");
    let failing = true;
    port.writeFileSync = (file, ...args) => {
      if (failing && ((failure === "marker" && file === p.historyIncompleteFile)
        || (failure === "backup" && file.startsWith(`${p.graphFile}.bak-`)))) throw new Error(failure);
      fs.writeFileSync(file, ...args);
    };
    port.renameSync = (from, to) => {
      if (failing && failure === "rename" && from === p.graphFile) throw new Error(failure);
      fs.renameSync(from, to);
    };
    const store = createPersistStore({ root, port });
    const loaded = store.load(session);
    assert.equal(loaded.baselineBlocked, true);
    assert.match(loaded.repairedReason, new RegExp(failure));
    add(loaded.graph, 1);
    for (const options of [{}, { full: true, tree: true, repaired: true }]) {
      const result = store.flush(session, loaded.graph, options);
      assert.equal(result.ok, false);
      assert.equal(result.dirtyKept, true);
      assert.equal(peekDirty(loaded.graph).empty, false);
      assert.deepEqual(fs.readFileSync(p.graphFile), bad);
      assert.equal(fs.readFileSync(p.deltaFile, "utf8"), "original");
      assert.equal(fs.existsSync(p.indexFile), false);
    }
    if (failure === "rename") assert.equal(fs.readdirSync(p.dir).filter(name => name.includes(".bak-")).length, 1);
    failing = false;
    assert.equal(store.flush(session, loaded.graph).wroteBaseline, true);
    const backup = fs.readdirSync(p.dir).find(name => name.endsWith(".orig"));
    assert.deepEqual(fs.readFileSync(path.join(p.dir, backup)), bad);
    const restarted = createPersistStore({ root }).load(session);
    assert.equal(restarted.incomplete, true);
    assert.equal(restarted.graph.nodes.n1.text, "node-1");
  });
}

tests["CR25 隔离重试不能挪走已由另一实例修复的基线"] = () => fixture((root, p, port) => {
  fs.writeFileSync(p.graphFile, "broken");
  port.renameSync = () => { throw new Error("blocked"); };
  const store = createPersistStore({ root, port });
  const { graph } = store.load(session);
  add(graph, 1);
  const repaired = toJSON(fresh());
  fs.writeFileSync(p.graphFile, repaired);
  port.renameSync = fs.renameSync;
  assert.equal(store.flush(session, graph).ok, false);
  assert.equal(fs.readFileSync(p.graphFile, "utf8"), repaired);
  assert.equal(peekDirty(graph).empty, false);
});

function seed(root) {
  const graph = fresh();
  const store = createPersistStore({ root });
  add(graph, 1);
  const { baseHash } = store.flush(session, graph);
  add(graph, 2);
  assert.equal(store.flush(session, graph).wroteDelta, true);
  return baseHash;
}

tests["CR25 暂时读不到基线时禁止隔离，恢复后合并本地与磁盘"] = () => fixture((root, p, port) => {
  seed(root);
  port.readFileSync = (file, ...args) => {
    if (file === p.graphFile) throw new Error("EIO");
    return fs.readFileSync(file, ...args);
  };
  const store = createPersistStore({ root, port });
  const { graph } = store.load(session);
  add(graph, 3);
  assert.equal(store.flush(session, graph).ok, false);
  assert.equal(fs.existsSync(p.historyIncompleteFile), false);
  port.readFileSync = fs.readFileSync;
  assert.equal(store.flush(session, graph).wroteBaseline, true);
  const result = createPersistStore({ root }).load(session);
  assert.deepEqual(Object.values(result.graph.nodes).map(n => n.text).sort(), ["node-1", "node-2", "node-3"]);
});

for (const state of ["mismatch", "match", "bad-tail"]) {
  tests[`基线 EIO 恢复按当前哈希和 delta 状态判定清理回执（${state}）`] = () => fixture((root, p, port) => {
    const base = seed(root);
    const baseHash = state === "mismatch" ? "ffffffffffffffff" : base;
    fs.writeFileSync(p.historyIncompleteFile, JSON.stringify({ version: 1, pendingCleanup: true, baseHash }));
    if (state === "bad-tail") fs.appendFileSync(p.deltaFile, "bad");
    port.readFileSync = (file, ...args) => {
      if (file === p.graphFile) throw new Error("EIO");
      return fs.readFileSync(file, ...args);
    };
    const store = createPersistStore({ root, port });
    const { graph, deltaUnreadable } = store.load(session);
    assert.equal(deltaUnreadable, true);
    port.readFileSync = fs.readFileSync;
    const recovery = store.retryDeltaRecovery(session, graph);
    const incomplete = state !== "match";
    assert.equal(recovery.recovered, true);
    assert.equal(recovery.incomplete, incomplete);
    assert.equal(store.isIncompleteGraph(graph), incomplete);
    assert.equal(store.isHistoryTruncated(graph), incomplete);
    assert.equal(fs.existsSync(p.historyIncompleteFile), incomplete);
    if (state === "bad-tail") assert.equal(JSON.parse(fs.readFileSync(p.historyIncompleteFile)).pendingCleanup, undefined);
    assert.equal(store.flush(session, graph).wroteBaseline, true);
    assert.equal(store.isIncompleteGraph(graph), incomplete);
    assert.equal(createPersistStore({ root }).load(session).incomplete, incomplete);
  });
}

tests["flush 直接恢复读取时与冷加载一致，不能凭旧回执清理历史文档"] = () => fixture((root, p, port) => {
  seed(root);
  fs.writeFileSync(p.historyIncompleteFile, JSON.stringify({ version: 1, pendingCleanup: true, baseHash: "ffffffffffffffff" }));
  assert.equal(createPersistStore({ root }).load(session).incomplete, true);
  port.readFileSync = (file, ...args) => {
    if (file === p.graphFile) throw new Error("EIO");
    return fs.readFileSync(file, ...args);
  };
  const store = createPersistStore({ root, port });
  const { graph } = store.load(session);
  const oldDoc = path.join(p.dir, "nodes", "n999.md");
  fs.writeFileSync(oldDoc, "old");
  port.readFileSync = fs.readFileSync;
  assert.equal(store.flush(session, graph, { tree: true }).wroteBaseline, true);
  assert.equal(store.isIncompleteGraph(graph), true);
  assert.equal(fs.readFileSync(oldDoc, "utf8"), "old");
});

tests["基线缺失时无法核对清理回执，保留历史保护"] = () => fixture((root, p) => {
  fs.writeFileSync(p.historyIncompleteFile, JSON.stringify({ version: 1, pendingCleanup: true, baseHash: "ffffffffffffffff" }));
  const store = createPersistStore({ root });
  const loaded = store.load(session);
  assert.equal(loaded.incomplete, true);
  assert.equal(store.isHistoryTruncated(loaded.graph), true);
});

for (const tail of ["bad", "stale"]) {
  tests[`CR25 ${tail} delta 清理失败可重试，只有坏尾会保留历史保护`] = () => fixture((root, p, port) => {
    seed(root);
    fs.appendFileSync(p.deltaFile, tail === "bad" ? "bad" : encodeDeltaFrame("stale", { v: 1 }));
    const before = fs.readFileSync(p.deltaFile, "utf8");
    port.renameSync = () => { throw new Error("locked"); };
    const store = createPersistStore({ root, port });
    const loaded = store.load(session);
    assert.equal(loaded.deltaCleanupFailed, true);
    assert.equal(loaded.deltaUnreadable, true);
    assert.equal(loaded.graph.nodes.n2.text, "node-2");
    assert.equal(fs.readFileSync(p.deltaFile, "utf8"), before);
    add(loaded.graph, 3);
    port.renameSync = fs.renameSync;
    assert.equal(store.retryDeltaRecovery(session, loaded.graph).recovered, true);
    assert.equal(store.isDeltaUnreadable(session.id, loaded.graph), false);
    assert.equal(store.flush(session, loaded.graph).wroteBaseline, true);
    const result = createPersistStore({ root }).load(session);
    assert.equal(result.incomplete, tail === "bad");
    assert.deepEqual(deltaBackups(p), tail === "bad" ? [Buffer.from(before)] : []);
    assert.deepEqual(result.graph.order, ["n1", "n2", "n3"]);
  });
}

function poisonDelta(root, p) {
  const base = seed(root);
  const frame = data => encodeDeltaFrame(base, { v: 1, ...data });
  fs.appendFileSync(p.deltaFile, "\n" + frame({ scalars: { foldCount: 7 } }));
  const prefix = fs.readFileSync(p.deltaFile);
  fs.appendFileSync(p.deltaFile, frame({ nodes: { n2: null }, scalars: { foldCount: 9 }, orderDrop: {} })
    + frame({ scalars: { foldCount: 11 } }));
  fs.appendFileSync(p.deltaFile, Buffer.from([255])); // 备份不能经过 UTF-8 转码
  return { prefix, original: fs.readFileSync(p.deltaFile) };
}

function deltaBackups(p) {
  return fs.readdirSync(p.dir).filter(name => name.startsWith(`${path.basename(p.deltaFile)}.bad-`))
    .map(name => fs.readFileSync(path.join(p.dir, name)));
}

for (const retry of [false, true]) {
  for (const blocked of [false, true]) {
    tests[`坏尾${retry ? " EIO 恢复" : "加载"}先备份完整原件，备份${blocked ? "失败时禁止提交" : "成功后保留原字节前缀"}`] = () => fixture((root, p, port) => {
      const base = seed(root);
      const baseline = fs.readFileSync(p.graphFile);
      fs.appendFileSync(p.deltaFile, "\n" + encodeDeltaFrame(base, { v: 1, scalars: { foldCount: 7 } }));
      const prefix = fs.readFileSync(p.deltaFile);
      fs.appendFileSync(p.deltaFile, `${base}\t-1\t{"v":1}\n`);
      fs.appendFileSync(p.deltaFile, Buffer.from([255]));
      const original = fs.readFileSync(p.deltaFile);
      if (retry) port.readFileSync = (file, ...args) => {
        if (file === p.deltaFile) throw new Error("EIO");
        return fs.readFileSync(file, ...args);
      };
      if (blocked) port.writeFileSync = (file, ...args) => {
        if (file.startsWith(`${p.deltaFile}.bad-`)) throw new Error("blocked-backup");
        fs.writeFileSync(file, ...args);
      };
      const store = createPersistStore({ root, port });
      const loaded = store.load(session);
      const { graph } = loaded;
      assert.equal(loaded.deltaUnreadable, retry || blocked);
      assert.equal(loaded.deltaCleanupFailed, !retry && blocked);
      port.readFileSync = fs.readFileSync;
      if (blocked) {
        add(graph, 3);
        const result = store.flush(session, graph, { full: true });
        assert.equal(result.ok, false);
        assert.match(result.error, /blocked-backup/);
        assert.equal(peekDirty(graph).empty, false);
        assert.deepEqual(fs.readFileSync(p.graphFile), baseline);
        assert.deepEqual(fs.readFileSync(p.deltaFile), original);
        port.writeFileSync = fs.writeFileSync;
      }
      if (retry || blocked) assert.equal(store.retryDeltaRecovery(session, graph).recovered, true);
      assert.equal(store.isHistoryTruncated(graph), true);
      assert.equal(graph.foldCount, 7);
      assert.deepEqual(deltaBackups(p), [original]);
      assert.deepEqual(fs.readFileSync(p.deltaFile), prefix);
      assert.equal(store.flush(session, graph).wroteBaseline, true);
      assert.deepEqual(deltaBackups(p), [original]);
      const cold = createPersistStore({ root }).load(session);
      assert.equal(cold.incomplete, true);
      assert.equal(cold.graph.nodes.n2.text, "node-2");
      if (blocked) assert.equal(cold.graph.nodes.n3.text, "node-3");
    });
  }
}

for (const retry of [false, true]) {
  tests[`CR25 ${retry ? "恢复" : "加载"}时保留成功前缀，撤销抛错帧的部分写入并跳过后缀`] = () => fixture((root, p, port) => {
    const { prefix, original } = poisonDelta(root, p);
    if (retry) port.readFileSync = (file, ...args) => {
      if (file === p.deltaFile) throw new Error("EIO");
      return fs.readFileSync(file, ...args);
    };
    const store = createPersistStore({ root, port });
    const { graph } = store.load(session);
    if (retry) {
      port.readFileSync = fs.readFileSync;
      assert.equal(store.retryDeltaRecovery(session, graph).recovered, true);
    }
    assert.equal(graph.nodes.n2.text, "node-2");
    assert.equal(graph.foldCount, 7);
    assert.equal(store.isHistoryTruncated(graph), true);
    for (let i = 0; i < 2; i++) {
      const cold = createPersistStore({ root }).load(session);
      assert.deepEqual(cold.graph.order, ["n1", "n2"]);
      assert.equal(cold.graph.foldCount, 7);
      assert.equal(cold.incomplete, true);
      assert.equal(cold.deltaDropped, null);
      assert.deepEqual(fs.readFileSync(p.deltaFile), prefix);
      assert.deepEqual(deltaBackups(p), [original]);
    }
    assert.equal(store.flush(session, graph).wroteBaseline, true);
    assert.equal(createPersistStore({ root }).load(session).graph.foldCount, 7);
    assert.deepEqual(deltaBackups(p), [original]);
  });
}

for (const failure of ["backup", "temporary", "replace"]) {
  tests[`毒帧隔离 ${failure} 失败保留原件、阻止提交，重试成功后冷读仍有前缀`] = () => fixture((root, p, port) => {
    const { prefix, original } = poisonDelta(root, p);
    const baseline = fs.readFileSync(p.graphFile);
    port.writeFileSync = (file, ...args) => {
      if (failure === "backup" && file.startsWith(`${p.deltaFile}.bad-`)) throw new Error("blocked-backup");
      if (failure === "temporary" && file.startsWith(`${p.deltaFile}.tmp-`)) {
        fs.writeFileSync(file, "partial");
        throw new Error("blocked-temporary");
      }
      fs.writeFileSync(file, ...args);
    };
    port.renameSync = (from, to) => {
      if (failure === "replace" && to === p.deltaFile) {
        assert.equal(path.dirname(from), p.dir);
        assert.deepEqual(fs.readFileSync(from), prefix);
        assert.deepEqual(fs.readFileSync(to), original);
        assert.deepEqual(deltaBackups(p), [original]);
        throw new Error("blocked-replace");
      }
      fs.renameSync(from, to);
    };
    const store = createPersistStore({ root, port });
    const loaded = store.load(session);
    assert.equal(loaded.deltaCleanupFailed, true);
    assert.equal(loaded.deltaUnreadable, true);
    assert.match(loaded.deltaDropped, new RegExp(`blocked-${failure}`));
    assert.equal(loaded.graph.foldCount, 7);
    assert.equal(store.isHistoryTruncated(loaded.graph), true);
    add(loaded.graph, 3);
    const blocked = store.flush(session, loaded.graph, { full: true });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, new RegExp(`blocked-${failure}`));
    assert.equal(peekDirty(loaded.graph).empty, false);
    assert.deepEqual(fs.readFileSync(p.graphFile), baseline);
    assert.deepEqual(fs.readFileSync(p.deltaFile), original);
    assert.equal(fs.readdirSync(p.dir).some(name => name.includes(".tmp-")), false);
    Object.assign(port, createFsPort());
    assert.equal(store.retryDeltaRecovery(session, loaded.graph).recovered, true);
    assert.deepEqual(fs.readFileSync(p.deltaFile), prefix);
    assert.deepEqual(deltaBackups(p), [original]);
    assert.deepEqual(createPersistStore({ root }).load(session).graph.order, ["n1", "n2"]);
    assert.equal(store.flush(session, loaded.graph).wroteBaseline, true);
    assert.deepEqual(createPersistStore({ root }).load(session).graph.order, ["n1", "n2", "n3"]);
  });
}

tests["毒帧备份期间活动日志已更新，不覆盖新日志或旧证据"] = () => fixture((root, p, port) => {
  const { prefix, original } = poisonDelta(root, p);
  const base = prefix.toString().split("\t", 1)[0];
  const updated = prefix.toString() + encodeDeltaFrame(base, { v: 1, scalars: { foldCount: 42 } });
  port.writeFileSync = (file, ...args) => {
    fs.writeFileSync(file, ...args);
    if (file.startsWith(`${p.deltaFile}.bad-`)) fs.writeFileSync(p.deltaFile, updated);
  };
  const loaded = createPersistStore({ root, port }).load(session);
  assert.equal(loaded.deltaUnreadable, true);
  assert.match(loaded.deltaDropped, /已变更/);
  assert.equal(fs.readFileSync(p.deltaFile, "utf8"), updated);
  assert.equal(createPersistStore({ root }).load(session).graph.foldCount, 42);
  assert.deepEqual(deltaBackups(p), [original]);
});

tests["毒帧隔离重试不覆盖上次备份写入中断留下的文件"] = () => fixture((root, p, port) => {
  const { prefix, original } = poisonDelta(root, p);
  let partial;
  port.writeFileSync = (file, ...args) => {
    if (file.startsWith(`${p.deltaFile}.bad-`)) {
      partial = file;
      fs.writeFileSync(file, "partial");
      throw new Error("ENOSPC");
    }
    fs.writeFileSync(file, ...args);
  };
  assert.equal(createPersistStore({ root, port }).load(session).deltaCleanupFailed, true);
  assert.deepEqual(fs.readFileSync(p.deltaFile), original);
  assert.equal(createPersistStore({ root }).load(session).deltaCleanupFailed, false);
  assert.equal(fs.readFileSync(partial, "utf8"), "partial");
  assert.ok(deltaBackups(p).some(bytes => bytes.equals(original)));
  assert.deepEqual(fs.readFileSync(p.deltaFile), prefix);
});

tests["CR25 多帧成功重放的整图序列化次数与帧数无关"] = () => fixture((root, p, port) => {
  const base = seed(root);
  const run = (count, retry) => {
    const frames = Array.from({ length: count }, (_, i) => encodeDeltaFrame(base, { v: 1, scalars: { foldCount: i + 1 } }));
    fs.writeFileSync(p.deltaFile, frames.join(""));
    const store = createPersistStore({ root, port });
    if (retry) port.readFileSync = (file, ...args) => {
      if (file === p.deltaFile) throw new Error("EIO");
      return fs.readFileSync(file, ...args);
    };
    let copies = 0;
    const stringify = JSON.stringify;
    try {
      JSON.stringify = (value, ...args) => {
        if (value?.nodes && value?.edges && value?.order) copies++;
        return stringify(value, ...args);
      };
      const { graph } = store.load(session);
      if (retry) {
        port.readFileSync = fs.readFileSync;
        assert.equal(store.retryDeltaRecovery(session, graph).recovered, true);
      }
      assert.equal(graph.foldCount, count);
    } finally {
      JSON.stringify = stringify;
    }
    return copies;
  };
  for (const retry of [false, true]) assert.equal(run(200, retry), run(1, retry));
});

tests["根包降级预检命令只读检查，拒绝缺参、v3 和坏尾，放行完整 v1"] = () => fixture((root, p) => {
  const run = (...args) => spawnSync(process.execPath, ["lib/check-kifu-rollback.js", ...args], {
    cwd: new URL("../../", import.meta.url), encoding: "utf8",
  });
  assert.notEqual(run().status, 0);
  seed(root);
  const baseline = fs.readFileSync(p.graphFile);
  const ok = run(root);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), { ok: true, checked: 1 });
  fs.appendFileSync(p.deltaFile, "bad");
  const original = fs.readFileSync(p.deltaFile);
  const names = fs.readdirSync(p.dir);
  const bad = run(root);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /禁止降级.*delta/);
  assert.deepEqual(fs.readFileSync(p.deltaFile), original);
  assert.deepEqual(fs.readFileSync(p.graphFile), baseline);
  assert.deepEqual(fs.readdirSync(p.dir), names);
  const graph = fresh();
  graph.historyHandoffs = [{ edgeId: "e1", callId: "c1" }];
  assert.equal(createPersistStore({ root }).flush(session, graph, { full: true }).wroteBaseline, true);
  const v3 = fs.readFileSync(p.graphFile);
  const denied = run(root);
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /禁止降级.*基线版本 3/);
  assert.deepEqual(fs.readFileSync(p.graphFile), v3);
});

tests["CR25 只读降级检查拒绝 v3，重启后交接结算触发普通提交重写 v1"] = () => fixture((root, p) => {
  const graph = fresh();
  add(graph, 1);
  graph.historyHandoffs = [{ edgeId: "e1", callId: "c1" }];
  assert.equal(createPersistStore({ root }).flush(session, graph).wroteBaseline, true);
  const original = fs.readFileSync(p.graphFile, "utf8");
  assert.equal(JSON.parse(original).version, 3);
  assert.throws(() => checkV1Rollback(root), /禁止降级.*基线版本 3/);
  assert.equal(fs.readFileSync(p.graphFile, "utf8"), original);
  const store = createPersistStore({ root });
  const loaded = store.load(session);
  assert.deepEqual(loaded.graph.historyHandoffs, graph.historyHandoffs);
  delete loaded.graph.historyHandoffs;
  assert.equal(store.flush(session, loaded.graph).wroteBaseline, true);
  assert.equal(JSON.parse(fs.readFileSync(p.graphFile, "utf8")).version, 1);
  assert.deepEqual(checkV1Rollback(root), { ok: true, checked: 1 });
});

tests["CR25 降级检查拒绝不可读、隔离或损坏状态及 delta 交接，不截断文件"] = () => fixture((root, p, port) => {
  assert.throws(() => checkV1Rollback(root), /禁止降级/);
  const base = seed(root);
  assert.equal(checkV1Rollback(root).ok, true);
  port.readFileSync = () => { throw new Error("EACCES"); };
  assert.throws(() => checkV1Rollback(root, port), /禁止降级.*EACCES/);
  for (const delta of ["bad", encodeDeltaFrame("old", { v: 1 }), encodeDeltaFrame(base, { v: 9 }),
    encodeDeltaFrame(base, { v: 1, scalars: { historyHandoffs: [{ edgeId: "e1" }] } })]) {
    fs.writeFileSync(p.deltaFile, delta);
    assert.throws(() => checkV1Rollback(root), /禁止降级/);
    assert.equal(fs.readFileSync(p.deltaFile, "utf8"), delta);
  }
  fs.writeFileSync(p.deltaFile, "");
  fs.writeFileSync(p.historyIncompleteFile, "{}");
  assert.throws(() => checkV1Rollback(root), /历史不完整/);
});

tests["CR25 降级检查覆盖每个活动目录，拒绝未提交基线与未判明的历史状态"] = () => fixture((root, p) => {
  seed(root);
  const next = sessionPaths(root, "s2");
  fs.mkdirSync(next.dir);
  const graph = createGraph({ sessionId: "s2" });
  for (const patch of [{ version: 2 }, { sessionId: "other" }, { nodes: [] }, { order: ["missing"] },
    { historyHandoffs: {} }, { historyPending: 9 }, { historyOrphans: [{}] }, { historyBoundary: { seq: 2 } }]) {
    fs.writeFileSync(next.graphFile, JSON.stringify({ ...graph, ...patch }));
    assert.throws(() => checkV1Rollback(root), /禁止降级.*s2/);
  }
  fs.writeFileSync(next.graphFile, toJSON(graph));
  assert.deepEqual(checkV1Rollback(root), { ok: true, checked: 2 });
  fs.writeFileSync(`${p.graphFile}.tmp`, "interrupted");
  assert.throws(() => checkV1Rollback(root), /基线提交未完成/);
});
