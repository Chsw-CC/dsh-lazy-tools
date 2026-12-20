import { createHash } from 'node:crypto'
import { isAbsolute, normalize, parse } from 'node:path'
import { describeFields, PRESET_KEYS, validatePatch } from '../compact/src/rooms/config-schema.mjs'

// Preset ownership stays with the toolbox. The old autoBackfill switch is obsolete.
export const kifuFields = describeFields().filter(({ key }) =>
  PRESET_KEYS.includes(key) && key !== 'foreignPresets' && key !== 'autoBackfill')
export const kifuDefaults = Object.fromEntries(kifuFields.map(field => [field.key, field.default]))

export function kifuRoute(provider = '', model = '') {
  if (![provider, model].every(s => typeof s === 'string' && s.length <= 256 && !/[\x00-\x1f\x7f]/.test(s)) ||
      Boolean(provider.trim()) !== Boolean(model.trim())) throw new Error('Invalid summary route')
  return { provider: provider.trim(), model: model.trim() }
}

export function kifuOptions(settings = {}) {
  const raw = settings.kifuConfig ?? {}
  if (typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(key => !Object.hasOwn(kifuDefaults, key))) {
    throw new Error('Invalid Kifu configuration')
  }
  const { patch } = validatePatch(raw)
  const config = { ...kifuDefaults, ...patch }
  if (config.retainRatio >= config.thresholdRatio) throw new Error('Invalid retention ratio')
  const { provider, model } = kifuRoute(config.summarizationProvider, config.summarizationModel)
  if ('summarizationProvider' in patch || 'summarizationModel' in patch) {
    patch.summarizationProvider = config.summarizationProvider = provider
    patch.summarizationModel = config.summarizationModel = model
  }
  const path = settings.kifuGraphDir?.trim() || ''
  if (path && (!isAbsolute(path) || path.includes('\0') || normalize(path) === parse(path).root)) throw new Error('Invalid Kifu root')
  const graphDir = path ? normalize(path) : ''
  const revision = createHash('sha256').update(JSON.stringify([graphDir, config, Object.keys(patch).sort(), settings.kifuPresets ?? []])).digest('hex')
  return { graphDir, patch, config, revision }
}
