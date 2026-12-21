// Static audit only. Never import or execute modules from the inspected archive.
import { join } from 'node:path'
import { declaredToolNames } from '../lib/ownership.js'
import { DEFAULT_CORE_TOOLS, protectedEntries } from '../lib/tool-policy.js'

const MiB = 1024 * 1024

async function bytes(blob, start, length) {
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(length) || length < 0 || start + length > blob.size) {
    throw new Error('Invalid or truncated ASAR range')
  }
  const data = Buffer.from(await blob.slice(start, start + length).arrayBuffer())
  if (data.length !== length) throw new Error('Short ASAR read')
  return data
}

export async function scanArchive(blob) {
  const prefix = await bytes(blob, 0, 16)
  const size = prefix.readUInt32LE(4), length = prefix.readUInt32LE(12)
  if (prefix.readUInt32LE(0) !== 4 || size !== prefix.readUInt32LE(8) + 4 || size > 32 * MiB ||
      size !== 8 + Math.ceil(length / 4) * 4 || size + 8 > blob.size) throw new Error('Invalid ASAR header')
  const header = JSON.parse((await bytes(blob, 16, length)).toString('utf8'))
  const names = new Set(), skipped = [], dynamic = []
  let inspected = 0, total = 0
  const queue = [['', header]]
  while (queue.length) {
    const [path, entry] = queue.pop()
    if (entry.files) {
      for (const [name, child] of Object.entries(entry.files)) queue.push([path ? path + '/' + name : name, child])
      continue
    }
    if (!/^(?:dsh\/)?node_modules\/@deepseek-ai\/dsh-(?!client-)[^/]+\/lib\/(?!client[./-]|devtools\/|assets\/)(?:[^/]+\/)*[^/]+\.[cm]?js$/.test(path)) continue
    if (entry.unpacked || entry.link || entry.size > 8 * MiB) { skipped.push(path); continue }
    if (!Number.isSafeInteger(entry.size) || !/^\d+$/.test(entry.offset) || (total += entry.size) > 128 * MiB) throw new Error('Invalid or oversized ASAR module set')
    const source = (await bytes(blob, 8 + size + Number(entry.offset), entry.size)).toString('utf8')
    inspected++
    // Same fast-path guard as sourceEvidence() in lib/ownership.js. It must cover
    // every registration form the shared extractor supports (for example
    // `const registry = ctx.get('tools'); registry.register({...})`).
    if (!/\b(?:execute|defineTool\w*|register)\b/.test(source)) continue
    const found = declaredToolNames(source)
    for (const name of found) names.add(name)
    if (!found.size || /\bname:\s*(?:toolName|config\.)/.test(source)) dynamic.push(path)
  }
  if (!names.size) throw new Error('No static DSH tool names found. Check the archive and package layout.')
  const index = new Map([...names].map(name => [name, { name }]))
  const protectedNames = new Set([...DEFAULT_CORE_TOOLS, ...protectedEntries(index, new Set(), true)])
  return { names: [...names].sort(), review: [...names].filter(n => !protectedNames.has(n)).sort(),
    inspected, skipped: skipped.sort(), dynamic: dynamic.sort() }
}

export function compareNames(current, baseline) {
  if (!Array.isArray(baseline) || !baseline.every(n => typeof n === 'string')) throw new Error('Expected a names array')
  return { added: current.filter(n => !baseline.includes(n)), removed: baseline.filter(n => !current.includes(n)) }
}

if (import.meta.main) {
  const [, , argument, baseline] = process.argv
  const path = argument || process.env.DSH_ASAR || (process.platform === 'win32' && process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'app.asar') : undefined)
  if (!path) throw new Error('Pass the path to app.asar or set DSH_ASAR')
  const result = await scanArchive(Bun.file(path))
  if (baseline) {
    const previous = await Bun.file(baseline).json()
    const diff = compareNames(result.names, previous.names ?? previous)
    Object.assign(result, diff)
    if (diff.added.length || diff.removed.length) process.exitCode = 1
  }
  console.log(JSON.stringify(result, null, 2))
}
