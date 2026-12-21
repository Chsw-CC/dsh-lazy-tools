/**
 * audit-engine-ui.test.mjs —— CodeRabbit 整体审查：面板读图/定价回归（findings 26/43/44）。
 *
 * 这里直接调 ui.mjs 的导出纯函数，不启动 DSH、不访问网络。
 */
import nodeFs from "node:fs";
import nodePath from "node:path";
import nodeOs from "node:os";
import { collectGraphFiles, latestGraphFrom, latestFoldMarksFrom, todayAggregateFrom, priceForModel, estimateFoldCostUsd } from "../src/ui.mjs";
import { encodeDeltaFrame, sha } from "../src/rooms/kifu-model.mjs";

export const tests = {};

function withHome(fn) {
  const home = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), "gokifu-audit-ui-"));
  try {
    return fn(home);
  } finally {
    nodeFs.rmSync(home, { recursive: true, force: true });
  }
}

function writeSession(home, id, graph, deltaFrames = []) {
  const dir = nodePath.join(home, "chess-context", "sessions", id);
  nodeFs.mkdirSync(dir, { recursive: true });
  const file = nodePath.join(dir, "graph.json");
  const text = JSON.stringify(graph);
  nodeFs.writeFileSync(file, text, "utf8");
  if (deltaFrames.length > 0) {
    const baseHash = sha(text).slice(0, 16);
    nodeFs.writeFileSync(`${file}.delta.jsonl`, deltaFrames.map((frame) => encodeDeltaFrame(baseHash, frame)).join(""), "utf8");
  }
  return { dir, file, deltaFile: `${file}.delta.jsonl` };
}

function mark(overrides = {}) {
  return {
    at: Date.now(),
    seqStart: 1,
    seqEnd: 10,
    trigger: "pressure",
    summaryChars: 100,
    usage: { inputTokens: 1000, outputTokens: 100, totalTokens: 1100, model: "deepseek-flash" },
    finishReason: "stop",
    ...overrides,
  };
}

tests["finding43 面板摘要通过持久层同口径重放 delta，且 delta 变化会令缓存失效"] = (t) => {
  const now = Date.now();
  withHome((home) => {
    const baselineMark = mark({ at: now - 2000, seqEnd: 10 });
    const baseGraph = {
      version: 1,
      sessionId: "delta-sess",
      nodes: {},
      edges: {},
      order: [],
      foldCount: 1,
      lastFoldTotalTokens: 100,
      foldMarks: [baselineMark],
    };
    const secondMark = mark({ at: now - 1000, seqStart: 11, seqEnd: 20, totalAfter: 777, windowTokens: 128000 });
    const { deltaFile } = writeSession(home, "delta-sess", baseGraph, [{
      v: 1,
      scalars: { foldCount: 2, lastFoldTotalTokens: 777, foldMarks: [baselineMark, secondMark] },
      nodes: {}, edges: {},
    }]);
    let scan = collectGraphFiles(home);
    let latest = latestGraphFrom(scan);
    t.eq(latest.foldCount, 2, "delta 里的 foldCount 必须可见");
    t.eq(latest.totalAfter, 777, "delta 里的 lastFoldTotalTokens 必须可见");
    t.eq(latest.windowTokens, 128000, "窗口来自产出该测量的折痕");
    t.eq(latestFoldMarksFrom(scan).length, 2, "全局折痕列表包含 delta 追加的折痕");
    t.eq(todayAggregateFrom(scan).folds, 2, "今日聚合同样看到 delta 折痕");

    // 追加一帧：即使基线 graph.json 未变，delta 变化也必须让缓存失效。
    const thirdMark = mark({ at: now, seqStart: 21, seqEnd: 30, totalAfter: 888, windowTokens: 200000 });
    const baseHash = sha(nodeFs.readFileSync(nodePath.join(home, "chess-context", "sessions", "delta-sess", "graph.json"), "utf8")).slice(0, 16);
    nodeFs.appendFileSync(deltaFile, encodeDeltaFrame(baseHash, {
      v: 1,
      scalars: { foldCount: 3, lastFoldTotalTokens: 888, foldMarks: [baselineMark, secondMark, thirdMark] },
      nodes: {}, edges: {},
    }), "utf8");
    scan = collectGraphFiles(home);
    latest = latestGraphFrom(scan);
    t.eq(latest.foldCount, 3, "追加 delta 后必须重读（缓存按 delta 失效）");
    t.eq(latest.totalAfter, 888, "追加 delta 后的测量可见");
    t.eq(latest.windowTokens, 200000, "窗口随最新测量更新");
    t.eq(latestFoldMarksFrom(scan).length, 3, "全局折痕同步更新");
    t.eq(todayAggregateFrom(scan).folds, 3, "今日聚合同步更新");
  });
};

tests["finding43 坏基线仍按坏图降级且只读，不修改磁盘"] = (t) => {
  withHome((home) => {
    const dir = nodePath.join(home, "chess-context", "sessions", "bad");
    nodeFs.mkdirSync(dir, { recursive: true });
    const file = nodePath.join(dir, "graph.json");
    const broken = "{ not json";
    nodeFs.writeFileSync(file, broken, "utf8");
    const scan = collectGraphFiles(home);
    t.eq(latestGraphFrom(scan), null, "坏基线返回 null");
    t.eq(latestFoldMarksFrom(scan).length, 0, "坏图不出现在折痕列表");
    t.eq(nodeFs.readFileSync(file, "utf8"), broken, "只读读取不得隔离/改写坏基线");
    t.eq(nodeFs.existsSync(`${file}.bak-1`) || nodeFs.readdirSync(dir).some((name) => name.includes(".bak-")), false, "不得产生备份文件");
  });
};

tests["finding26 latest.windowTokens 只绑定产出本次测量的折痕，缺失时为 null"] = (t) => {
  withHome((home) => {
    const measured = mark({ at: Date.now() - 3000, totalAfter: 500, windowTokens: 128000 });
    const laterManual = { at: Date.now() - 2000, seqStart: 11, seqEnd: 20, trigger: "manual", summaryChars: 20 };
    writeSession(home, "s-bound", {
      version: 1, sessionId: "s-bound", nodes: {}, edges: {}, order: [],
      foldCount: 1, lastFoldTotalTokens: 500, foldMarks: [measured, laterManual],
    });
    const latest = latestGraphFrom(collectGraphFiles(home));
    t.eq(latest.windowTokens, 128000, "后续无窗口字段的手动折痕不覆盖本次测量的窗口");

    writeSession(home, "s-missing", {
      version: 1, sessionId: "s-missing", nodes: {}, edges: {}, order: [],
      foldCount: 1, lastFoldTotalTokens: 700,
      foldMarks: [mark({ totalAfter: 700 })],
    });
    const dir = nodePath.join(home, "chess-context", "sessions", "s-missing");
    t.eq(latestGraphFrom({ files: collectGraphFiles(home).files.filter((file) => file.file.startsWith(dir)) }).windowTokens, null, "折痕没记录窗口时返回 null（页面隐藏进度条）");
  });
};

tests["finding44 定价只认确切模型 id，未知模型不计入面板估算成本"] = (t) => {
  const offAt = Date.UTC(2026, 10, 7, 12);
  t.eq(priceForModel("deepseek-v4-pro", { at: offAt }).matched, true, "确切 pro 模型匹配");
  t.eq(priceForModel("deepseek-v4-pro", { at: offAt }).miss, 0.66, "pro 用 pro 价");
  t.eq(priceForModel("deepseek-flash", { at: offAt }).matched, true, "确切 flash 模型匹配");
  const fakePro = priceForModel("gpt-4o-pro", { at: offAt });
  t.eq(fakePro.matched, false, "名称里含 pro 不等于 pro 模型");
  t.eq(fakePro.miss, 0.15, "未知模型不得套 pro 价");
  t.eq(priceForModel("myflash", { at: offAt }).matched, false, "名称里含 flash 不等于 flash 模型");

  const usage = { inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0, totalTokens: 1_000_000 };
  t.eq(estimateFoldCostUsd(usage, "deepseek-flash", { at: offAt }), 0.15, "已知模型按价表估算");
  withHome((home) => {
    const now = Date.now();
    writeSession(home, "cost-sess", {
      version: 1, sessionId: "cost-sess", nodes: {}, edges: {}, order: [],
      foldCount: 2, lastFoldTotalTokens: 10,
      foldMarks: [
        mark({ at: now - 1000, usage: { ...usage, model: "deepseek-flash" } }),
        mark({ at: now, usage: { ...usage, model: "mystery-pro" } }),
      ],
    });
    const today = todayAggregateFrom(collectGraphFiles(home));
    t.eq(today.costKnown, 1, "未知路由的 fold 不计入有定价的估算次数");
    t.ok(Math.abs(today.costUsd - estimateFoldCostUsd(usage, "deepseek-flash", { at: now - 1000 })) < 1e-9, "未知模型不按固定 flash 价混入今日成本");
  });
};
