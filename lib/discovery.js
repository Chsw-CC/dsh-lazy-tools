// Discovery ranks existing registrations. It never chooses arguments or executes a tool.
import { buildTieredCatalog, estimateTokens, TIER_GROUPS } from './catalog.js'

const MAX_MATCHES = 3

// Common capability vocabulary, independent of which plugins a profile installs.
const concepts = [
  ['weather', /天气|气温|降雨|预报|\bforecast\b/],
  ['meme', /表情包|斗图/], ['send', /发送|发一张|发个|发给|发条/],
  ['issue', /议题|工单|缺陷单/], ['pull request', /拉取请求|合并请求|\bprs?\b/],
  ['repository', /仓库|代码库|\brepos?\b/], ['branch', /分支/], ['commit', /提交记录/],
  ['release', /发布版|发行版|发版/], ['latest', /最新/], ['review', /审查|评审/],
  ['code', /源码|代码/], ['comment', /评论/], ['create', /新建|创建|开一个/],
  ['update', /修改|更新/], ['delete', /删除|移除/], ['merge', /合并(?!请求)/],
  ['search', /搜索|检索|搜一下|搜一搜|查找|搜集|[找搜](?:个|一[下个])?(?:视频|网页|资料)|\bfind\b/], ['list', /列出|列举|列表/],
  ['web', /网页|网址|网站|联网/], ['fetch', /抓取|获取网页|读取网页|读取网址/],
  ['video', /视频/], ['image', /图片|图像|画图|绘图/], ['screenshot', /截图|截屏/],
  ['browser', /浏览器/], ['click', /点击/], ['navigate', /打开网页|打开网址/],
  ['download', /下载/], ['upload', /上传/], ['translate', /翻译/],
  ['session', /会话|对话记录/], ['history', /历史记录/], ['schedule', /定时|计划任务/],
  ['spreadsheet', /工作表|电子表格|表格|\b(?:excel|xlsx?)\b/],
  ['document', /文档|\b(?:word|docx?)\b/], ['export', /导出/], ['import', /导入/],
]
const generic = new Set('get set read write create make add update delete list search find open view show edit check run call use tool file new send fetch'.split(' '))
const noise = new Set('a an the in on to from for of with and this that can could my me please you help using use tool tools mcp pr prs repo repos excel xls xlsx doc docx word'.split(' '))
const writes = new Set('create write update delete send merge push submit execute publish'.split(' '))
const indexed = new WeakMap()

function words(text) {
  const tokens = text.replace(/GitHub/gi, 'github').replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase().match(/[a-z][a-z0-9]*/g) ?? []
  return tokens.map(word => {
    if (['repo', 'repos', 'repositories'].includes(word)) return 'repository'
    if (word === 'branches') return 'branch'
    if (/^(issues|requests|releases|commits|files|images|videos|comments|users|sessions|documents|memes|tools)$/.test(word)) return word.slice(0, -1)
    return word
  })
}

function index(entry) {
  let value = indexed.get(entry)
  if (!value || value.source !== entry.description || value.name !== entry.name.toLowerCase()) {
    const description = String(entry.description ?? '').slice(0, 2048)
    const summary = new Set(words(description))
    // Some providers put the file type in their family name instead of each action.
    if (/^univer_/.test(entry.name)) summary.add('spreadsheet').add('document')
    if (/^ego_/.test(entry.name)) summary.add('browser')
    if (/^(?:multi|advanced|platform)_search$/.test(entry.name)) summary.add('web')
    value = {
      source: entry.description,
      name: entry.name.toLowerCase(),
      terms: new Set(words(entry.name)),
      summary,
    }
    indexed.set(entry, value)
  }
  return value
}

/** Explicit searches retain substring matches. Automatic hints require stronger evidence. */
export function rankTools(entries, query, automatic = false) {
  if (typeof query !== 'string' || !query.trim()) return automatic ? [] : entries
  const text = query.trim().slice(0, 4096)
  const lower = text.toLowerCase()
  const literals = new Set(lower.match(/[a-z][a-z0-9_.:-]*/g)?.map(word => word.replace(/[.:]+$/, '')))
  const terms = new Set(words(text).filter(word => !noise.has(word) && word !== 'find' && word.length > 1).slice(0, 32))
  for (const [alias, pattern] of concepts) {
    if (pattern.test(lower)) for (const term of alias.split(' ')) terms.add(term)
  }
  // Shared Chinese phrases also work for plugins outside the alias vocabulary.
  const phrases = new Set([...text.matchAll(/(?=([\u3400-\u9fff]{3}))/g)].slice(0, 48).map(match => match[1]))
  if (automatic && !terms.size && !phrases.size && !literals.size) return []
  const scored = []
  for (const entry of entries) {
    const { name, terms: fields, summary } = index(entry)
    const literal = literals.has(name) && !generic.has(name) && !noise.has(name)
    const exact = name === lower
    const description = typeof entry.description === 'string' ? entry.description : ''
    const substring = !automatic && (name.includes(lower) || description.toLowerCase().includes(lower))
    let hits = 0, named = 0, subjects = 0, score = 0
    for (const term of terms) {
      const inName = fields.has(term)
      if (!inName && !summary.has(term)) continue
      hits++
      if (!generic.has(term)) subjects++
      if (inName) named++
      score += inName ? 12 : 3
    }
    let shared = 0
    if (phrases.size && description) {
      for (const phrase of phrases) {
        if (description.includes(phrase) && ++shared === 3) break
      }
    }
    score += shared * 4
    if (automatic && !literal) {
      if (shared < 2 && !(subjects && named && hits >= 2) && !(fields.size === 1 && subjects && named)) continue
      // A shared service or resource alone should never suggest a write operation.
      if ([...fields].some(field => writes.has(field) && !terms.has(field)
        && !(field === 'write' && (terms.has('create') || terms.has('update'))))) continue
    } else if (!automatic && !substring && !literal && shared < 2 && !(hits && hits === terms.size)) continue
    if (exact) score += 10000
    else if (literal) score += 1000
    else if (name.includes(lower)) score += 50
    // Prefer the shortest relevant name, then a deterministic tie break.
    scored.push({ entry, score: score - Math.min(10, fields.size - named) })
  }
  scored.sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
  if (automatic && scored.length) {
    const top = scored[0].score
    return scored.filter(row => row.score >= top - 6).slice(0, MAX_MATCHES).map(row => row.entry)
  }
  return scored.map(row => row.entry)
}

// A targeted query must retain callable names even when the full match set
// would have been collapsed to a single provider prefix.
export function toolCatalog(entries, options) {
  if (typeof options.query !== 'string' || !options.query.trim()) return buildTieredCatalog(entries, options)
  const matches = rankTools(entries.filter(row => !options.exclude?.includes(row.name)), options.query)
  const ranked = { ...options, query: undefined, preserveOrder: true }
  const result = buildTieredCatalog(matches, ranked)
  if (result.tier !== TIER_GROUPS || matches.length < 2) return result
  const limit = options.budgetTokens
  const lines = []
  let tokens = 0
  for (const row of matches) {
    const name = '- ' + row.name
    const full = row.signature ? name + '(' + row.signature + ')' : name
    const suffix = '\n…[+' + (matches.length - lines.length - 1) + ' more. Narrow query.]'
    const left = limit - estimateTokens(suffix) - tokens - (lines.length ? 1 : 0)
    const line = estimateTokens(full) <= left ? full : name
    if (estimateTokens(line) > left) break
    lines.push(line)
    tokens += estimateTokens(line) + 1
  }
  if (!lines.length) return result
  const text = lines.join('\n') + '\n…[+' + (matches.length - lines.length) + ' more. Narrow query.]'
  return { ...result, text, estimatedTokens: estimateTokens(text) }
}

/** Only human input can select candidates. No user text goes into the hint. */
export function userIntent(messages) {
  if (!Array.isArray(messages)) return undefined
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message?.source?.kind !== 'user' || message.role !== 'user' || !Array.isArray(message.content)) continue
    const text = message.content.filter(block => block?.type === 'text' && typeof block.text === 'string')
      .map(block => block.text).join(' ').trim().slice(0, 4096)
    if (/(?:不要|禁止|无需|别|不用|不必).{0,10}(?:调用|使用|工具|执行|联网|运行|发送)|只(?:解释|讨论|回答)|\b(?:do not|don't|never|without)\s+(?:use|run|call|invoke|using|tools?\b)|\bno tools?\b/i.test(text)) return ''
    return text
  }
}

// Only identifier-like names and simple parameter types may enter context.
const safeName = name => /^[a-zA-Z][a-zA-Z0-9_.:-]{0,127}$/.test(name)

function hintLine(row) {
  const sig = (row.signature ?? '').replace(/:"[a-zA-Z0-9_|.-]+"/g, ':str')
  const printable = sig.length <= 160 && /^[a-zA-Z0-9_.,?: \[\]…-]*$/.test(sig)
  return row.name + (sig && printable ? '(' + sig + ')' : '')
}

function hintText(toolName, lines, example) {
  return 'Relevant deferred tools for this request. Use only when needed and authorized. '
    + 'Call ' + toolName + ' with {action:"call",tool:"' + example + '",arguments:{...}}. '
    + 'Prefer a matching tool over scripting the same operation.\n' + lines.join('\n')
}

export function renderHint(toolName, rows) {
  if (!safeName(toolName)) return ''
  const candidates = rows.filter(row => safeName(row.name)).slice(0, MAX_MATCHES)
  if (!candidates.length) return ''
  return hintText(toolName, candidates.map(hintLine), candidates.length === 1 ? candidates[0].name : '<matching name>')
}

// Bound a single match event. A solo match repeats the name in the example,
// while several matches share one introduction and one generic example.
export function maxHintTokens(toolName, rows) {
  if (!safeName(toolName)) return 0
  const lines = []
  let largest = 0
  for (const row of rows) {
    if (!safeName(row.name)) continue
    const line = hintLine(row)
    lines.push(line)
    largest = Math.max(largest, estimateTokens(hintText(toolName, [line], row.name)))
  }
  if (lines.length < 2) return largest
  // All allowed characters have equal weight in the token estimator.
  const longest = lines.sort((a, b) => b.length - a.length).slice(0, MAX_MATCHES)
  return Math.max(largest, estimateTokens(hintText(toolName, longest, '<matching name>')))
}
