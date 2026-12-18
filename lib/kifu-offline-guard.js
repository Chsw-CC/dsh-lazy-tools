import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'

export const name = 'lazy-tools-kifu-offline-guard'
export const inject = ['tools']

// DSH 0.3 selects a root per preset. A tool-less host has no unscoped root
// to enumerate. Restrict inherited registrations before installing our own,
// and filter even tools registered later directly on the child Agent.
export function apply(ctx) {
  ctx.tools.restrict({ allow: [] })
  const root = new NativeToolRegistry()
  ctx.tools.setRoot({
    register: root.register.bind(root),
    include: root.include.bind(root),
    get: (key, scope) => key === 'structured_output' ? root.get(key, scope) : undefined,
    getAll: scope => root.getAll(scope).filter(tool => tool.name === 'structured_output'),
  })
}
