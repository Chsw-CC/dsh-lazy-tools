// Keep the integration fixtures independent of the plugin's compatibility code.
import * as tools from '@deepseek-ai/dsh-tools'
import * as pipeline from '@deepseek-ai/dsh-tools/pipeline'

export const modern = typeof pipeline.ToolStep?.capture === 'function'

export async function mountTools(root) {
  await root.plugin(tools.ToolsService).await()
  if (modern) {
    const registry = await import('@deepseek-ai/dsh-tool-registry-native')
    await root.plugin(registry).await()
  }
}

export function describeTools(ctx) {
  if (!modern) ctx.tools.setExecutor({
    describe: definitions => ({ schemas: definitions.map(def => tools.projectToolSchema(def, true)) }),
  })
}

export async function withStep(ctx, agent, signal, run) {
  if (modern) return run({ toolStep: pipeline.ToolStep.capture(ctx.tools, agent) })
  const toolSet = await ctx.tools.resolve({ agent, signal })
  try { return await run({ toolSet }) }
  finally { toolSet.dispose() }
}

// Compression and card tests need the completed value or a simulated parent.
// Discovery also exercises the native batch executor when the host provides it.
export function createCaller(ctx, signal, { batch = false } = {}) {
  const executor = modern ? new pipeline.ToolExecutionPipeline(ctx, {
    get(name, scope, step) {
      const entry = ctx.tools.get(name, scope)
      return entry && (!step || step.declares(entry)) ? entry : undefined
    },
  }) : new pipeline.ToolExecutionPipeline(ctx)
  let sequence = 0
  return (agent, name, args, parentId) => withStep(ctx, agent, signal, async snapshot => {
    const callId = 'test-' + ++sequence
    let result
    if (modern && batch) {
      const response = await ctx.tools.execute({
        calls: [{ type: 'tool-call', id: callId, name, arguments: JSON.stringify(args) }],
        agent, signal, ...snapshot,
      })
      result = response.results[0].result
    } else {
      const parent = parentId && (modern ? { token: parentId, host: undefined } : Symbol(parentId))
      const step = await executor.prepare({ callId, agent, name, arguments: args, signal, ...snapshot, parent })
      const outcome = step.kind === 'dispatch' ? await executor.dispatch(step.exec) : step
      result = await executor.complete(step.exec, outcome)
    }
    const text = result.content?.map(c => c.text).join('') || result.error?.message || ''
    return { failed: !!result.isError, text, value: result.value }
  })
}
