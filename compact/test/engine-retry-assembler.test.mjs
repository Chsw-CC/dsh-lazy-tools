/**
 * engine-retry-assembler.test.mjs —— B1：「摘要模型不可用 ⇒ 退回当前路由重试」这条分支
 * 在**新版宿主 `BlockAssembler`（`@deepseek-ai/dsh-llm@0.2.1-rc.5` 形状）**上必须仍然可用。
 *
 * 为什么要有这个测试：
 *   `src/engine.mjs` 的回退分支旧写法是**往旧实例回写**——
 *     `assembler.chunks.length = 0; for (const c of retry.chunks) assembler.push(c);
 *      assembler.finish = retry.finish; assembler.usage = retry.usage;`
 *   rc.5 的 `BlockAssembler` **没有 `chunks`**，且 `usage` / `finish` 是**只读 getter**
 *   （ESM 严格模式下赋值抛 TypeError）。而这段代码外面还包着一层
 *   `catch { if (mode !== "hybrid") throw; …退回规则摘要 }` ⇒
 *   **真实后果不是崩，而是回退分支静默失效、fold 降级成规则摘要**（摘要质量掉一档，且只留一条
 *   会误导人的 warn「摘要模型全部不可用」）。所以本用例的判据是「**不许降级成 rules**」。
 *
 * 做法（沿用 `test/engine-harness.test.mjs` 的「假 DSH」套路）：
 *   把 `src/engine.mjs` 源码读出来，把 `@deepseek-ai/*` 换成 stub 写到 `src/.engine-under-test-rc5.mjs`
 *   （点开头的生成物，`.gitignore` 与 package.json 的 `files` 都已排除），
 *   其中 llm 模块换成**复刻 rc.5 形状**的替身：没有 `chunks`、`usage`/`finish` 只读 getter。
 *   本文件先断言「替身形状确实是 rc.5 形状」（防止有人把替身改宽容来把用例弄绿）。
 */

import nodeFs from "node:fs";
import nodePath from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const tests = {};

const HERE = nodePath.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = nodePath.join(HERE, "..", "src");
const SRC_ENGINE = nodePath.join(SRC_DIR, "engine.mjs");
// ★ 与 engine-harness 同一个生成目录：放 src/ 旁边是因为 engine.mjs 里有 `./rooms/*` 相对 import。
const STUBS = nodePath.join(SRC_DIR, ".harness-stubs");
const COPY = nodePath.join(SRC_DIR, ".engine-under-test-rc5.mjs");
const STUB_RC5 = nodePath.join(STUBS, "stub-llm-rc5.mjs");

/**
 * rc.5 形状的 llm 替身。**关键差异（就是这两条让旧代码红）**：
 *   · 没有 `chunks` 字段 ⇒ `assembler.chunks.length = 0` 直接 TypeError；
 *   · `usage` / `finish` 是 `get` ⇒ 严格模式赋值 TypeError。
 * 另外保留 rc.5 实测成员表：partials/order/push/ensure/assemble/mustGet/assembled/
 * blocks/interruptedBlocks/get usage/get finish/get replayState/message。
 */
const RC5_LLM_STUB = `export class LlmError extends Error {
  constructor(m, code, cause) { super(m); this.code = code; this.cause = cause; }
}
export function contentHasImage(blocks) {
  return Array.isArray(blocks) && blocks.some((b) => b && b.type === "image");
}
export function createUserMessage(input) {
  return { id: "m" + Math.random().toString(36).slice(2), role: "user", ...input };
}
/** 0.2.1-rc.5 形状：无 chunks；usage/finish 只读 getter。 */
export class BlockAssembler {
  #text = "";
  #usage = undefined;
  #finish = { kind: "stop" };
  constructor() {
    this.partials = [];
    this.order = [];
  }
  push(chunk) {
    if (!chunk || typeof chunk !== "object") return;
    if (chunk.type === "text-delta") this.#text += String(chunk.text ?? "");
    else if (chunk.type === "usage") this.#usage = chunk.usage;
    else if (chunk.type === "finish") this.#finish = chunk.finish ?? this.#finish;
    this.partials.push(chunk);
  }
  ensure() { return this; }
  assemble() { return this.blocks(); }
  mustGet() { return this.blocks(); }
  blocks() {
    if (this.#text.length === 0) return [];
    return [{ type: "text", text: this.#text }];
  }
  interruptedBlocks() { return []; }
  get usage() { return this.#usage; }
  get finish() { return this.#finish; }
  get replayState() { return { partials: this.partials.length, order: this.order.length }; }
  get message() { return { id: "msg", role: "assistant", content: this.blocks() }; }
  get assembled() { return this.blocks(); }
}
`;

const BAD_MODEL = "ima/deepseek-v4.1-flash";
const BAD_PROVIDER = "magpie";
const ROUTED_TEXT = "## 目标\n- 来自当前路由（retry）的摘要";

/** 生成 rc.5 形状的 engine 副本并 import。 */
async function loadRc5Engine() {
  // 复用 engine-harness 的 stub 生成：schemastery / compaction / basic 三个与 llm 形状无关。
  const harness = await import("./engine-harness.test.mjs");
  const { graphDir } = await harness.load();
  nodeFs.mkdirSync(STUBS, { recursive: true });
  nodeFs.writeFileSync(STUB_RC5, RC5_LLM_STUB, "utf8");

  const patched = nodeFs
    .readFileSync(SRC_ENGINE, "utf8")
    .replace(`from "@deepseek-ai/schemastery"`, `from "./.harness-stubs/stub-schemastery.mjs"`)
    .replace(`from "@deepseek-ai/dsh-compaction-basic"`, `from "./.harness-stubs/stub-basic.mjs"`)
    .replace(`from "@deepseek-ai/dsh-compaction"`, `from "./.harness-stubs/stub-compaction.mjs"`)
    .replace(`from "@deepseek-ai/dsh-llm"`, `from "./.harness-stubs/stub-llm-rc5.mjs"`);
  if (!patched.includes(`stub-llm-rc5.mjs`)) {
    throw new Error("夹具构造失败：engine.mjs 的 @deepseek-ai/dsh-llm import 没被换掉（源码形状变了？）");
  }
  nodeFs.writeFileSync(COPY, patched, "utf8");
  const mod = await import(pathToFileURL(COPY).href);
  const stub = await import(pathToFileURL(STUB_RC5).href);
  return { Engine: mod.default, graphDir, BlockAssembler: stub.BlockAssembler };
}

/* ── 会话事件（与 engine-harness 同形，够 runStream/facts 用即可） ── */
function userEvent(text, seq) {
  return { type: "user/message", seq, data: { id: "u", role: "user", content: [{ type: "text", text }], source: { kind: "prompt" } } };
}
function assistantEvent(callId, tool, args, seq, text = "接下来我要试试这个办法。") {
  return {
    type: "assistant/message",
    seq,
    data: {
      message: {
        id: "a",
        role: "assistant",
        content: [
          { type: "text", text },
          { type: "tool-call", id: callId, name: tool, arguments: JSON.stringify(args) },
        ],
        source: { kind: "model", provider: "p", model: "m" },
      },
    },
  };
}
function resultEvent(callId, text, seq, isError = false) {
  return {
    type: "tool/result",
    seq,
    data: {
      message: {
        id: "r",
        role: "tool",
        toolCallId: callId,
        source: { kind: "tool", callId },
        content: [{ type: "text", text }],
        isError,
      },
    },
  };
}

/** 造一个「摘要模型配错、当前路由可用」的引擎 + 4 条真实事件。 */
async function makeRig(extraConfig = {}) {
  const harness = await import("./engine-harness.test.mjs");
  const { Engine, graphDir, BlockAssembler } = await loadRc5Engine();
  const session = harness.makeSession({ id: "sess-retry-rc5" });
  const ctx = harness.makeCtx({ failModels: new Set([BAD_MODEL]) });
  // 覆盖 stream：第一次（配错的摘要模型）抛错；第二次（当前路由 p/m）成功且产出**可辨识**的文本。
  ctx.llm.stream = async function* (options) {
    ctx.streamCalls.push(options);
    if (options.model === BAD_MODEL) {
      throw new Error(`pi-ai provider "${options.provider}" has no configured model "${options.model}"`);
    }
    yield { type: "text-delta", text: ROUTED_TEXT };
    yield { type: "usage", usage: { inputTokens: 11, outputTokens: 22 } };
  };
  const engine = new Engine(ctx, {
    graphDir,
    auto: false,
    summarizationProvider: BAD_PROVIDER,
    summarizationModel: BAD_MODEL,
    ...extraConfig,
  });
  await ctx.emitRaw("session/event", session, userEvent("把测试跑绿。", 1));
  await ctx.emitRaw("session/event", session, assistantEvent("c1", "bash", { command: "npm test" }, 2));
  await ctx.emitRaw("session/event", session, resultEvent("c1", "boom\n[exit code: 1]", 3));
  await ctx.emitRaw("session/event", session, { type: "step/end", seq: 4, data: { turn: 1, step: 1 } });
  return { Engine, engine, ctx, session, BlockAssembler, graphDir };
}

tests["B1-0 夹具自检：替身确实是 rc.5 形状（没有 chunks；usage/finish 只读）"] = async () => {
  const { BlockAssembler } = await loadRc5Engine();
  const a = new BlockAssembler();
  const proto = Object.getPrototypeOf(a);
  if ("chunks" in a) throw new Error("替身有 chunks —— 那就复刻不出 rc.5 形状，本用例会假绿");
  for (const name of ["usage", "finish"]) {
    const d = Object.getOwnPropertyDescriptor(proto, name);
    if (!d || typeof d.get !== "function" || d.set !== undefined) {
      throw new Error(`替身的 ${name} 必须只有 getter（rc.5 只读），实际描述符 ${JSON.stringify(Object.keys(d ?? {}))}`);
    }
    let threw = false;
    try {
      a[name] = { kind: "error" };
    } catch {
      threw = true;
    }
    if (!threw) throw new Error(`替身的 ${name} 可写 —— 复刻不出 rc.5 的「只读 getter」，本用例会假绿`);
  }
  for (const name of ["push", "ensure", "assemble", "mustGet", "blocks", "interruptedBlocks"]) {
    if (typeof a[name] !== "function") throw new Error(`替身缺 rc.5 成员 ${name}`);
  }
  if (typeof a.replayState !== "object") throw new Error("替身缺 replayState");
  if (typeof a.message !== "object") throw new Error("替身缺 message");
};

tests["B1-1 回退分支在 rc.5 形状的 BlockAssembler 上必须真的走通（不得降级成规则摘要）"] = async (t) => {
  const { engine, ctx, session } = await makeRig();
  const out = await engine.summarize({ messages: [] }, { session, options: {} }, undefined);
  if (!out) throw new Error("summarize 返回空");

  // ① 旧代码在这里被外层 catch 吃成 degraded: "rules"（TYPE_ERROR → 规则摘要）
  t.eq(out.degraded, undefined, "回退分支不得降级成规则摘要（旧代码在 rc.5 形状上 TypeError ⇒ degraded=rules）");
  t.eq(ctx.streamCalls.length, 2, "必须两次调用：先配错的摘要模型，再退回当前路由");
  t.eq(ctx.streamCalls[0].model, BAD_MODEL, "第一次必须先用配置的摘要模型");
  t.eq(ctx.streamCalls[1].model, "m", "第二次必须退回当前路由模型 m");

  // ② provider/model 是 routed，不是配错的那个
  t.eq(out.provider, "p", "out.provider 必须是当前路由 p");
  t.eq(out.model, "m", "out.model 必须是当前路由 m");

  // ③ 摘要文本来自 **retry 那次** 的产出（换引用后 blocks() 读的是 retry 实例）
  const text = (out.summary ?? []).map((b) => String(b?.text ?? "")).join("\n");
  t.includes(text, ROUTED_TEXT, "摘要文本必须来自 retry 的产出");

  // ④ usage 来自 retry 实例的只读 getter（旧写法 assembler.usage = retry.usage 会 TypeError）
  t.eq(out.usage, { inputTokens: 11, outputTokens: 22 }, "usage 必须来自 retry 实例");

  // ⑤ 不该出现「摘要模型全部不可用」那条误导性 warn（那是旧代码吞掉 TypeError 的痕迹）
  t.notIncludes(ctx.warns.join("\n"), "全部不可用", "不得出现「摘要模型全部不可用」—— 说明回退其实成功了");
};

tests["#28 摘要流达到输出上限：保留已输出正文并自动续写一次"] = async (t) => {
  const { engine, ctx, session } = await makeRig({ autoContinueSummary: true });
  ctx.streamCalls.length = 0;
  let calls = 0;
  ctx.llm.stream = async function* (options) {
    ctx.streamCalls.push(options);
    calls += 1;
    if (calls === 1) {
      yield { type: "text-delta", text: "## 目标\n- 前半段摘要" };
      yield { type: "usage", usage: { inputTokens: 10, outputTokens: 90 } };
      yield { type: "finish", finish: { kind: "max-tokens" } };
      return;
    }
    yield { type: "text-delta", text: "\n## 已建立事实\n- 后半段摘要" };
    yield { type: "usage", usage: { inputTokens: 12, outputTokens: 30 } };
    yield { type: "finish", finish: { kind: "stop" } };
  };
  const out = await engine.summarize({ messages: [] }, { session, options: {} }, undefined);
  t.eq(calls, 2, "被输出上限截断后只自动续写一次");
  const continuation = ctx.streamCalls[1];
  const tail = continuation.messages.slice(-2);
  t.eq(tail[0].role, "assistant", "续写请求把已输出正文作为 assistant 轮带回");
  t.eq(tail[0].content[0].text, "## 目标\n- 前半段摘要", "带回的是截断前已有的正文");
  t.eq(tail[1].role, "user", "assistant 正文后跟续写指令");
  t.includes(tail[1].content[0].text, "紧接着上面停下的位置继续写完", "续写指令要求从断点继续、不重复");
  const text = (out.summary ?? []).map((b) => String(b?.text ?? "")).join("\n");
  t.includes(text, "## 目标\n- 前半段摘要", "前段正文保留");
  t.includes(text, "## 已建立事实\n- 后半段摘要", "续写正文拼回同一份摘要");
  t.eq(out.usage, { inputTokens: 22, outputTokens: 120 }, "两次摘要调用的 usage 合并");
  t.eq(engine._lastSummaryFinishReason, "stop", "续写完成 ⇒ 最终 finish 为 stop");
};

tests["#28 摘要续写仍撞上限：保留两段正文并诚实标 max-tokens，不丢首段"] = async (t) => {
  const { engine, ctx, session } = await makeRig({ autoContinueSummary: true });
  ctx.streamCalls.length = 0;
  let calls = 0;
  ctx.llm.stream = async function* (options) {
    ctx.streamCalls.push(options);
    calls += 1;
    yield { type: "text-delta", text: calls === 1 ? "## 目标\n- 第一段" : "\n- 第二段" };
    yield { type: "usage", usage: { inputTokens: 5, outputTokens: 90 } };
    yield { type: "finish", finish: { kind: "max-tokens" } };
  };
  const out = await engine.summarize({ messages: [] }, { session, options: {} }, undefined);
  t.eq(calls, 2, "只追加一次续写，不无限重发");
  const text = (out.summary ?? []).map((b) => String(b?.text ?? "")).join("\n");
  t.includes(text, "## 目标\n- 第一段", "首段正文保留");
  t.includes(text, "- 第二段", "续写段正文保留");
  t.eq(engine._lastSummaryFinishReason, "max-tokens", "最终仍被截断必须诚实记账");
  t.eq(out.usage, { inputTokens: 10, outputTokens: 180 }, "两段 usage 都进账");
};

tests["#28 续写跨轮正文直接拼接进最终摘要，不在断词处插换行"] = async (t) => {
  const { engine, ctx, session } = await makeRig({ autoContinueSummary: true });
  ctx.streamCalls.length = 0;
  let calls = 0;
  ctx.llm.stream = async function* (options) {
    ctx.streamCalls.push(options);
    calls += 1;
    yield { type: "text-delta", text: calls === 1 ? "## 目标\n- 修复 src/engi" : "ne.mjs 的截断续写" };
    yield { type: "usage", usage: { inputTokens: 2, outputTokens: 8 } };
    yield { type: "finish", finish: { kind: calls === 1 ? "max-tokens" : "stop" } };
  };
  const out = await engine.summarize({ messages: [] }, { session, options: {} }, undefined);
  const text = (out.summary ?? []).map((block) => String(block?.text ?? "")).join("\n");
  t.includes(text, "src/engine.mjs", "最终摘要使用跨轮连续正文");
  t.eq(text.includes("src/engi\nne.mjs"), false, "断词处不得被多块换行拼接拆开");
};


tests["#28 默认关闭：只保留首段正文与截断状态，不追加第二次请求"] = async (t) => {
  const { engine, ctx, session } = await makeRig();
  ctx.streamCalls.length = 0;
  let calls = 0;
  ctx.llm.stream = async function* (options) {
    ctx.streamCalls.push(options);
    if (options.model === BAD_MODEL) throw new Error("wrong model in switch test");
    calls += 1;
    yield { type: "text-delta", text: "## 目标\n- 默认关闭仍保留首段" };
    yield { type: "usage", usage: { inputTokens: 7, outputTokens: 33 } };
    yield { type: "finish", finish: { kind: "max-tokens" } };
  };
  const out = await engine.summarize({ messages: [] }, { session, options: {} }, undefined);
  t.eq(calls, 1, "autoContinueSummary 默认 false 不得追加续写请求");
  const text = (out.summary ?? []).map((b) => String(b?.text ?? "")).join("\n");
  t.includes(text, "默认关闭仍保留首段", "关闭开关仍保留首段正文");
  t.eq(out.usage, { inputTokens: 7, outputTokens: 33 }, "保持首轮 usage");
  t.eq(engine._lastSummaryFinishReason, "max-tokens", "诚实记截断");
};

tests["#28 续写流在收到正文后异常：合并第二轮已收正文与 usage"] = async (t) => {
  const { engine, ctx, session } = await makeRig({ autoContinueSummary: true });
  ctx.streamCalls.length = 0;
  let calls = 0;
  ctx.llm.stream = async function* (options) {
    ctx.streamCalls.push(options);
    if (options.model === BAD_MODEL) throw new Error("wrong model in exception test");
    calls += 1;
    if (calls === 1) {
      yield { type: "text-delta", text: "## 目标\n- A" };
      yield { type: "usage", usage: { inputTokens: 10, outputTokens: 20 } };
      yield { type: "finish", finish: { kind: "max-tokens" } };
      return;
    }
    yield { type: "text-delta", text: "\n- B" };
    yield { type: "usage", usage: { inputTokens: 5, outputTokens: 7 } };
    throw new Error("network broke after partial");
  };
  const out = await engine.summarize({ messages: [] }, { session, options: {} }, undefined);
  t.eq(calls, 2, "只续写一次");
  const text = (out.summary ?? []).map((b) => String(b?.text ?? "")).join("\n");
  t.includes(text, "## 目标\n- A", "首段保留");
  t.includes(text, "- B", "异常前第二轮已收到的正文必须保留");
  t.eq(out.usage, { inputTokens: 15, outputTokens: 27 }, "第二轮已收到的 usage 必须入账");
  t.eq(engine._lastSummaryFinishReason, "max-tokens", "异常收尾仍是未完成截断");
};
