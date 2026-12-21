// Only read public registry metadata. The live composition can differ from the
// initial session header after a preset switch or an inherited composition.
export function validPreset(id) {
  return typeof id === 'string' && id.length > 0 && id.length < 200 && id.trim() === id && !/[\u0000-\u001f]/.test(id)
}

export function agentPreset(ctx, agent) {
  let registry
  try {
    registry = ctx.get?.('agentPresets')
    const active = agent?.ctx && registry?.composedPreset?.(agent.ctx)
    if (validPreset(active)) return active
  } catch { /* The optional service or its binding can be going away. */ }
  try {
    const recorded = agent?.session && registry?.presetForSession?.(agent.session)
    if (validPreset(recorded)) return recorded
  } catch { /* Older sessions may not have a projection. */ }
  const initial = agent?.session?.header?.agentPreset
  return validPreset(initial) ? initial : ''
}

// Only the registry can confirm a new choice. Active agents, usage history and
// overrides may outlive their preset. Keep those available for review and removal.
export async function availablePresets(ctx, timeout = 1500) {
  let timer
  try {
    const service = ctx.get?.('agentPresets')
    if (typeof service?.list !== 'function') return
    const deadline = new Promise(resolve => { timer = setTimeout(resolve, timeout) })
    const list = await Promise.race([service.list(), deadline])
    if (!Array.isArray(list)) return
    const choices = new Map()
    for (const row of list) {
      if (!validPreset(row?.id) || row.broken || row.enabled === false || row.disabled === true) continue
      choices.set(row.id, typeof row.name === 'string' && row.name.trim() ? row.name.trim() : row.id)
    }
    return choices
  } catch { /* A missing or restarting optional registry should not block editing saved rules. */ }
  finally { clearTimeout(timer) }
}

export function knownPresets(ctx, available, presets, usage) {
  const known = new Map(available)
  const remember = id => { if (validPreset(id) && !known.has(id)) known.set(id, id) }
  try {
    for (const agent of ctx.get?.('agents')?.list?.() ?? []) remember(agentPreset(ctx, agent))
  } catch { /* An agent may disappear while listing the roster. */ }
  for (const id of Object.keys(presets)) remember(id)
  for (const row of usage) remember(row.preset)
  return known
}
