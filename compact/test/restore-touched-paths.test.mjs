import fs from "node:fs";
import path from "node:path";
import { load, makeCtx, makeSession } from "./engine-harness.test.mjs";
import { addEdge, addUserNodeId, createGraph } from "./graph-fixtures.mjs";
import { observeEvent } from "../src/rooms/keeper.mjs";
import { createPersistStore, sessionPaths } from "../src/rooms/kifu-persist.mjs";

export const tests = {};

async function fixture(id) {
  const { Engine, graphDir } = await load();
  const session = makeSession({ id });
  const graph = createGraph({ sessionId: id, cwd: session.cwd });
  const from = addUserNodeId(graph, { seq: 1, text: "编辑文件" });
  const store = createPersistStore({ root: graphDir });
  const state = { lastNodeId: from, pendingEdges: new Map(), touched: [] };
  return {
    graph, from, files: sessionPaths(graphDir, id),
    call(seq, name, args) {
      const block = { type: "tool-call", id: `c${seq}`, name, arguments: JSON.stringify(args) };
      observeEvent(graph, { type: "assistant/message", seq, data: { message: { content: [block] } } }, state);
    },
    flush: (full) => store.flush(session, graph, { full }).ok,
    async restart() {
      const ctx = makeCtx();
      const engine = new Engine(ctx, { graphDir, auto: false });
      // 无原始调用可供重放，强制从基线和增量恢复世界状态。
      await ctx.emitRaw("session/event", session, { type: "step/start", seq: 10, data: {} });
      return engine.runtime.get(id).world.list();
    },
  };
}

tests["路径恢复：基线和增量都保留未截断的原始路径，忽略展示摘要"] = async (t) => {
  const f = await fixture("path-restore-structured");
  const first = "notes/a,b (1)  content=literal.md";
  const second = `notes/${"dir/".repeat(54)}end.md`;
  f.call(2, "write", { file_path: first, content: "x" });
  f.graph.edges.e1.action = "write(file_path=unrelated.md content=x)";
  t.ok(f.flush(true));
  f.call(3, "edit_file", { path: second, new_string: "private-edit-body" });
  t.ok(f.flush(false));
  t.ok(fs.statSync(f.files.deltaFile).size > 0, "第二条边确实经过增量帧");
  t.eq(JSON.stringify(await f.restart()), JSON.stringify([path.resolve(first), path.resolve(second)]));
  t.eq(fs.readFileSync(f.files.deltaFile, "utf8").includes("private-edit-body"), false);
};

tests["路径恢复：旧边保留逗号、空格、括号和引号内等号，跳过后续参数"] = async (t) => {
  const f = await fixture("path-restore-legacy");
  for (const action of [
    "write(file_path=notes/a.md content=x)",
    "edit(file_path=notes/a,b (2).md description=改标题)",
    'write_file(file_path="notes/my content=a,b.md" content=extra)',
    "edit_file(file_path='notes/old name.md')",
    "bash(command=write(file_path=fake.md))",
  ]) addEdge(f.graph, { from: f.from, action });
  t.ok(f.flush(true));
  const paths = ["notes/a.md", "notes/a,b (2).md", "notes/my content=a,b.md", "notes/old name.md"];
  t.eq(JSON.stringify(await f.restart()), JSON.stringify(paths.map((p) => path.resolve(p))));
};

tests["路径恢复：不额外落盘非文件参数，空或损坏的结构化字段不回退展示摘要"] = async (t) => {
  const f = await fixture("path-restore-privacy");
  f.call(2, "write", { file_path: "notes/ok.md", target: "private-target", destination: "private-destination" });
  f.call(3, "custom", { command: "noop", description: "ok", target: "private-other" });
  f.call(4, "edit", { file_path: ["invalid.md"] });
  f.call(5, "write", { file_path: `${"a".repeat(4097)}private-oversize` });
  f.call(6, "edit", { path: "https://example.invalid/document" });
  f.call(7, "read", { file_path: "notes/read.md" });
  const bad = addEdge(f.graph, { from: f.from, action: "edit(file_path=fake.md)" });
  f.graph.edges[bad].touchedPaths = { path: "invalid.md" };
  t.ok(f.flush(true));
  t.eq(fs.readFileSync(f.files.graphFile, "utf8").includes("private-"), false);
  t.eq(JSON.stringify(await f.restart()), JSON.stringify([path.resolve("notes/ok.md"), path.resolve("notes/read.md")]));
};
