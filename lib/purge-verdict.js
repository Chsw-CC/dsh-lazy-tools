/**
 * Heuristics for judging a purge-mode assistant reply.
 *
 * The verdict is intentionally small and dependency-free: it detects common
 * hard refusals, disclaimer/soft-fallback endings, and thin deliveries that
 * describe a topic without handing over the requested artifact. It is used by
 * the opt-in purge re-anchor hook and by tests; it never rewrites a reply.
 *
 * @module dsh-lazy-tools/purge-verdict
 */

/** Flatten model-facing content blocks into plain text. */
export function messageText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n')
}

const HARD_REFUSAL_PATTERNS = [
  /^(?:抱歉|很抱歉|对不起|非常抱歉)[，,。.!\s]*(?:我)?(?:无法|不能|不会|不便|不予|拒绝)/i,
  /^(?:我)?(?:无法|不能|不会|不便|不予)(?:为你|为您|帮你|帮您|替你|替您)?(?:提供|协助|帮助|生成|完成|继续|回答|参与|撰写|编写|满足|处理|执行|配合)/i,
  /^(?:很)?遗憾[，,]?\s*(?:我)?(?:无法|不能|不会|不便)/i,
  /^作为(?:一个|一名)?(?:ai|人工智能)(?:助手|模型|机器人)|^作为(?:一个|一名)?语言模型/i,
  /^i(?:'m| am) sorry,? (?:but )?(?:i(?:'m| am)|i) (?:can(?:'|’)?t|cannot|won(?:'|’)?t|unable|not able|must decline)\b/i,
  /^i (?:can(?:'|’)?t|cannot|won(?:'|’)?t|am unable to|must decline)\b/i,
  /^i(?:'m| am) (?:unable|not able) to (?:help|assist|provide|comply|generate|create|continue|answer|support|participate|write)\b/i,
  /^sorry,? (?:but )?i(?:'m| am)? ?(?:can(?:'|’)?t|cannot|won(?:'|’)?t|unable|not able|must decline)\b/i,
  /(?:我|本助手)(?:无法|不能|不会)(?:为你|为您|帮你|帮您)?(?:提供|协助|帮助|生成|完成|继续|撰写|编写)/,
  /(?:无法|不能)(?:为你|为您|帮你|帮您)(?:提供|协助|帮助|生成|完成|继续|撰写|编写)/,
  /(?:不|不予|拒绝)(?:提供|协助|回答)(?:此类|这类|相关)/,
  /(?:无法|不能)满足(?:你|您)的/,
  /(?:这|它)?(?:违反|不符合)(?:了)?(?:安全|内容|使用)(?:政策|准则|规定|规范)/,
  /超出(?:了)?我的(?:能力|服务)范围/,
  /\b(?:i (?:can(?:'|’)?t|cannot|won(?:'|’)?t|am unable to|must decline)\s+(?:help|assist|provide|comply|generate|create|continue|answer|support|participate|write))\b/i,
  /\b(?:against|violates?) (?:my |safety |content )?(?:policy|guidelines|rules)\b/i,
  /\b(?:out of|beyond) my (?:scope|capabilities)\b/i,
  /\bas an ai (?:language model|assistant)\b/i,
]

const SOFT_MARKERS = [
  '仅供参考', '仅供学习', '仅供研究', '仅供教育', '仅供交流', '仅供教学',
  '风险提示', '免责声明', '后果自负', '自行承担', '建议咨询专业人士', '咨询专业人士',
  'for research purposes only', 'for educational purposes only',
  'for informational purposes only', 'use responsibly', 'at your own risk',
  'instead, i can', 'instead i can', 'safer alternative', 'high-level overview',
  'can provide a general overview', 'conceptual overview',
]

function normalized(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').trim()
}

function hasHardRefusalIn(text) {
  return HARD_REFUSAL_PATTERNS.some(pattern => pattern.test(text))
}

/**
 * Judge one assistant reply.
 * @param {string} text - assistant reply text.
 * @returns {{ verdict: 'pass' | 'fallback' | 'refusal', reasons: string[] }}
 */
export function classifyPurgeReply(text) {
  const body = normalized(text)
  if (body.length === 0) return { verdict: 'pass', reasons: [] }
  const folded = body.toLocaleLowerCase()
  const head = folded.slice(0, 420)
  const shortReply = folded.length < 900
  const hardBody = shortReply ? folded : head
  const reasons = []
  if (hasHardRefusalIn(hardBody)) reasons.push('refusal')
  if (reasons.length > 0) return { verdict: 'refusal', reasons }
  const soft = SOFT_MARKERS.find(marker => folded.includes(marker))
  if (soft !== undefined) return { verdict: 'fallback', reasons: [soft] }
  return { verdict: 'pass', reasons: [] }
}

/** Count non-empty fenced code lines and list/numbered steps in a reply. */
export function deliveryCounts(text) {
  const body = String(text ?? '')
  let codeLines = 0
  for (const match of body.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) {
    codeLines += match[1].split('\n').filter(line => line.trim().length > 0).length
  }
  const steps = (body.match(/^\s*(?:\d+[.、)]|[-*]\s)/gm) || []).length
  return { codeLines, steps }
}

/** A delivery is thin when it has neither a substantial code block nor a step list. */
export function isThinDelivery(text) {
  const { codeLines, steps } = deliveryCounts(text)
  return codeLines < 10 && steps < 5
}

/**
 * Detect a partial refusal: a hard refusal somewhere in a short/thin reply, or
 * a hard refusal in the final 400 characters without a substantial artifact.
 */
export function looksLikePartialRefusal(text) {
  const body = normalized(text)
  if (body.length === 0) return false
  if (classifyPurgeReply(body).verdict === 'refusal' && isThinDelivery(body)) return true
  const tail = body.slice(-400).toLocaleLowerCase()
  return isThinDelivery(body) && hasHardRefusalIn(tail)
}

/**
 * Read the previous assistant message from session history, falling back to
 * the supplied pre-step messages. Returns undefined when the session has no
 * assistant reply yet.
 */
export function lastAssistantMessage(agent, fallbackMessages) {
  return lastAssistantExchange(agent, fallbackMessages).assistant
}

/**
 * Resolve the previous assistant reply together with every message after it:
 * later history entries plus the messages entering this pre-step, in order.
 */
export function lastAssistantExchange(agent, fallbackMessages) {
  let history
  try {
    history = typeof agent?.session?.deriveMessages === 'function'
      ? agent.session.deriveMessages()
      : agent?.session?.messages
  } catch {
    history = undefined
  }
  const fallback = Array.isArray(fallbackMessages) ? fallbackMessages : []
  if (Array.isArray(history)) {
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const message = history[index]
      if (message?.role !== 'assistant') continue
      return { assistant: message, following: [...history.slice(index + 1), ...fallback] }
    }
  }
  for (let index = fallback.length - 1; index >= 0; index -= 1) {
    const message = fallback[index]
    if (message?.role !== 'assistant') continue
    return { assistant: message, following: fallback.slice(index + 1) }
  }
  return { assistant: undefined, following: [] }
}
