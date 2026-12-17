import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { applyOfflineFoldToGraph, runOfflineFold } from '../src/rooms/offline-fold.mjs';
import { makeSession, readGraph, runAutoBackfillTickFixture } from './engine-harness.test.mjs';

export const tests = {};
const first = { text: '首轮', finish: 'length', usage: { inputTokens: 10, outputTokens: 2 } };

for (const mode of ['calls-only', 'empty', 'zero', 'complete']) {
  tests[`宽限期内取消的重试按可核实用量结算 (${mode})`] = async () => {
    mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    try {
      const graph = { nodes: {}, edges: {}, foldMarks: [] };
      const fold = runOfflineFold({
        graph, rangeStart: 1, rangeEnd: 1, deadline: Date.now() + 5000,
        events: [{ seq: 1, type: 'user/message', data: { content: '查构建结果' } }],
        callModel: async (_, { signal }) => {
          if (!signal) return first;
          await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
          if (mode === 'calls-only') throw Object.assign(new Error('aborted'), { offlineSummaryBilledCalls: 1 });
          const usage = mode === 'empty' ? {} : { total_tokens: mode === 'zero' ? 0 : 8 };
          return { text: '取消后的正文', billedCalls: 2, billedUsage: usage };
        },
      });
      await turn();
      mock.timers.tick(3000);
      const result = await Promise.race([fold, turn()]);
      assert.ok(result, '收到回执后应立即返回');
      const applied = applyOfflineFoldToGraph(graph, result);
      const [mark] = graph.foldMarks;
      const pending = mode === 'calls-only' || mode === 'empty';
      assert.equal(graph.lastOfflineSummary.text, first.text);
      assert.equal(mark.billedCalls, mode === 'calls-only' ? 2 : 3);
      assert.equal(mark.usage.totalTokens, mode === 'complete' ? 20 : 12);
      assert.equal(mark.usagePending, pending ? true : undefined);
      assert.equal(Boolean(mark.billingId), pending);
      assert.equal(applied.pendingUsage, undefined);
    } finally {
      mock.timers.reset();
    }
  };
}

for (const mode of ['throw', 'null']) {
  tests[`在线折叠回滚后 idle 落盘保留同图迟到结算 (${mode})`] = async () => {
    const id = 'usage-rollback';
    const { graphs } = await runAutoBackfillTickFixture({
      sessions: [{ id, events: 60 }], budgetSec: 20,
      async runTick(engine, root) {
        const late = Promise.withResolvers();
        mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
        try {
          let calls = 0;
          const tick = engine.runAutoBackfillOnce({ singleSegment: true, callModel: () => ++calls === 1 ? first : late.promise });
          await turn();
          assert.equal(calls, 2);
          mock.timers.tick(16_000);
          await turn();
          mock.timers.tick(1000);
          const report = await tick;
          const graph = engine.graphs.get(id);
          const pending = graph.foldMarks.at(-1);
          assert.ok(pending.usagePending && pending.billingId);
          // 同一时间、同一区间的另一笔待确认账单不能被覆盖。
          graph.foldMarks.unshift({ ...pending, billingId: 'other' });
          const session = makeSession({ id });
          for (let i = 0; i < 20; i++) session.push('user/message', { content: '后续进度' });
          const agent = { session, options: {} };
          engine.compactRegion = async () => {
            late.resolve({ text: '迟到正文', billedCalls: 2, usage: { inputTokens: 11, outputTokens: 3 } });
            await turn();
            assert.equal(readGraph(root, id).foldMarks.at(-1).usage.totalTokens, 26);
            graph.foldMarks.push({ trigger: 'discard' });
            if (mode === 'throw') throw new Error('injected failure');
            return null;
          };
          const online = engine.compactIfNeeded(agent, 'context-overflow');
          if (mode === 'throw') await assert.rejects(online, /injected failure/);
          else assert.equal(await online, null);
          await engine.ctx.emitRaw('agent/status', { agent, status: 'idle' });
          return report;
        } finally {
          late.resolve(null);
          mock.timers.reset();
        }
      },
    });
    const { foldMarks, lastOfflineSummary } = graphs[id];
    assert.equal(foldMarks.length, 2);
    assert.equal(foldMarks[0].billingId, 'other');
    assert.equal(foldMarks[0].usagePending, true);
    assert.equal(foldMarks[1].usage.totalTokens, 26);
    assert.equal(foldMarks[1].billedCalls, 3);
    assert.equal(foldMarks[1].usagePending, undefined);
    assert.equal(foldMarks[1].billingId, undefined);
    assert.equal(lastOfflineSummary.text, first.text);
  };
}
