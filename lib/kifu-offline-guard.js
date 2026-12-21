import * as toolsPipeline from '@deepseek-ai/dsh-tools/pipeline'

export const name = 'lazy-tools-kifu-offline-guard'
export const inject = ['tools']

// DSH 0.3 selects a root per preset. A tool-less host has no unscoped root
// to enumerate. Restrict inherited registrations before installing our own,
// and filter even tools registered later directly on the child Agent.
export function apply(ctx) {
  const tools = ctx.tools
  if (!tools || typeof tools.restrict !== 'function') {
    throw new Error('lazy-tools kifu offline guard: host tools.restrict is unavailable')
  }
  // 0.2 的 ToolsService 没有 setRoot，也没有 pipeline.NativeToolRegistry；
  // allow: [] 是那条路径已经验证过的白名单入口。0.3 再把根收窄成只含
  // structured_output（不依赖枚举，空 composition 也能安全加载）。
  tools.restrict({ allow: [] })
  const NativeToolRegistry = toolsPipeline.NativeToolRegistry
  if (typeof tools.setRoot === 'function' && typeof NativeToolRegistry === 'function') {
    const root = new NativeToolRegistry()
    tools.setRoot({
      register: root.register.bind(root),
      include: root.include.bind(root),
      get: (key, scope) => key === 'structured_output' ? root.get(key, scope) : undefined,
      getAll: scope => root.getAll(scope).filter(tool => tool.name === 'structured_output'),
    })
  }
}
