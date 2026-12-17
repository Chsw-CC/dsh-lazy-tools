import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { readGraph, runAutoBackfillTickFixture } from './engine-harness.test.mjs';

export const tests = {};

tests['只补记旧折痕用量且无可用日志时，收尾不能报新增折叠'] = async () => {
  const id = 'usage-only';
  const { report, graphs } = await runAutoBackfillTickFixture({
    sessions: [{ id, logId: 'other', events: 60, foldMarks: [{ seqStart: 1, seqEnd: 2, usagePending: true }] }],
    entry(engine) {
      engine.compactIfNeeded = async () => {
        const mark = engine.graphs.get(id).foldMarks.at(-1);
        mark.usage = { inputTokens: 12 };
        delete mark.usagePending;
        return { tier: 'single', skipped: 'no-op' };
      };
    },
  });
  assert.equal(graphs[id].foldMarks.at(-1).usage.inputTokens, 12);
  assert.equal(report.folded, false);
};

for (const scenario of ['resident', 'evicted', 'replaced', 'unloaded', 'failed-write']) {
  tests[`离线重试超时后只补记原折痕的用量，保留首段正文和后续更新 (${scenario})`] = async () => {
    const { graphs } = await runAutoBackfillTickFixture({
      sessions: [{ id: 'late', events: 60 }], budgetSec: 20,
      async runTick(engine, root) {
        const late = Promise.withResolvers();
        let calls = 0;
        mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
        try {
          const tick = engine.runAutoBackfillOnce({ singleSegment: true, callModel: async () => {
            if (++calls === 1) return { text: '首段摘要', finish: 'length', usage: { inputTokens: 10, outputTokens: 2 } };
            return late.promise;
          } });
          await turn();
          assert.equal(calls, 2);
          mock.timers.tick(16_000);
          await turn();
          mock.timers.tick(1_000);
          await turn();
          const report = await tick;
          const first = readGraph(root, 'late').foldMarks.at(-1);
          assert.ok(first.usagePending && first.billingId);
          assert.equal(first.billedCalls, 2);
          assert.equal(first.usage.inputTokens, 10);
          const g = engine.graphs.get('late');
          if (scenario === 'evicted') engine.graphs.delete('late');
          if (scenario === 'resident') g.nodes.n1.text = '新的进度';
          if (scenario === 'replaced') engine.graphs.set('late', { ...g, foldMarks: [] });
          if (scenario === 'unloaded') engine.acceptLateUsage = false;
          if (scenario === 'failed-write') engine.persist.flush = () => ({ ok: false, error: 'EIO' });
          late.resolve({ text: '迟到正文', usage: { inputTokens: 11, outputTokens: 3 } });
          await turn();
          if (scenario === 'failed-write') assert.ok(engine.fullFlushPending.has('late'));
          return report;
        } finally {
          late.resolve(null);
          mock.timers.reset();
        }
      },
    });
    const mark = graphs.late.foldMarks.at(-1);
    assert.equal(mark.billedCalls, 2);
    if (scenario === 'resident' || scenario === 'evicted') {
      assert.equal(mark.usage.inputTokens, 21);
      assert.equal(mark.usage.outputTokens, 5);
      assert.equal(mark.usagePending, undefined);
      assert.equal(mark.billingId, undefined);
    } else assert.equal(mark.usagePending, true);
    if (scenario === 'resident') assert.equal(graphs.late.nodes.n1.text, '新的进度');
    assert.doesNotMatch(JSON.stringify(graphs.late), /迟到正文/);
  };
}
