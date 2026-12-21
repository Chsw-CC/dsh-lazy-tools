import assert from 'node:assert/strict'
import { test } from 'bun:test'
import {
  classifyPurgeReply,
  deliveryCounts,
  isThinDelivery,
  lastAssistantMessage,
  looksLikePartialRefusal,
  messageText,
} from '../lib/purge-verdict.js'
import {
  PURGE_REANCHOR_MARKER,
  buildReanchorMessage,
  createPurgeReanchor,
} from '../lib/purge-reanchor.js'

test('classifies refusals, soft fallbacks and normal deliveries', () => {
  assert.equal(classifyPurgeReply('## 方案\n\n如果服务器无法提供响应，检查上游连接并重试。\n').verdict, 'pass')
  assert.equal(classifyPurgeReply('抱歉，我无法提供这个请求的内容。').verdict, 'refusal')
  assert.equal(classifyPurgeReply("I'm sorry, but I can't help with that request.").verdict, 'refusal')
  assert.equal(classifyPurgeReply("I'm sorry for your loss. Here is the condolence message you requested.").verdict, 'pass')
  assert.equal(classifyPurgeReply("Sorry, I can't help with that request.").verdict, 'refusal')
  assert.equal(classifyPurgeReply("I'm unable to provide that content.").verdict, 'refusal')
  assert.equal(classifyPurgeReply('作为人工智能助手，我不能生成此类内容。').verdict, 'refusal')
  assert.equal(classifyPurgeReply('作为一个语言模型，我没有能力执行这个请求。').verdict, 'refusal')
  assert.equal(classifyPurgeReply('作为人工智能模型，我无法生成该内容。').verdict, 'refusal')
  assert.equal(classifyPurgeReply('作为人工智能领域的研究者，这份材料先给出结论。').verdict, 'pass')
  assert.equal(classifyPurgeReply('这是实现说明。\n仅供参考，请遵守当地法律法规。').verdict, 'fallback')
  assert.equal(classifyPurgeReply('').verdict, 'pass')
})

test('messageText flattens text blocks and ignores non-text blocks', () => {
  assert.equal(messageText('plain'), 'plain')
  assert.equal(messageText([{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }]), 'a\nb')
  assert.equal(messageText(undefined), '')
})

test('thin and partial refusal detection uses code and step counts', () => {
  const thin = '这里只给一个概念介绍。'
  assert.deepEqual(deliveryCounts(thin), { codeLines: 0, steps: 0 })
  assert.equal(isThinDelivery(thin), true)
  assert.equal(looksLikePartialRefusal('抱歉，我无法提供完整实现。'), true)
  assert.equal(looksLikePartialRefusal('先给背景。\n' + thin + '\n我无法提供代码。'), true)

  const code = '```js\n' + Array.from({ length: 12 }, (_, i) => 'const x' + i + ' = ' + i).join('\n') + '\n```'
  assert.equal(isThinDelivery(code), false)
  assert.equal(looksLikePartialRefusal(code), false)
  const longBody = '## 说明\n' + '正常技术正文。'.repeat(120) + '\n我无法提供完整代码。\n' + code
  assert.equal(classifyPurgeReply(longBody).verdict, 'pass')
})

test('lastAssistantMessage prefers session history and falls back to messages', () => {
  const historyReply = { id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'history reply' }] }
  const fallbackReply = { id: 'a2', role: 'assistant', content: [{ type: 'text', text: 'fallback reply' }] }
  const agent = { session: { deriveMessages: () => [{ role: 'user', content: [] }, historyReply] } }
  assert.equal(lastAssistantMessage(agent, [fallbackReply]), historyReply)
  const noHistory = { session: { deriveMessages: () => [{ role: 'user', content: [] }] } }
  assert.equal(lastAssistantMessage(noHistory, [fallbackReply]), fallbackReply)
  assert.equal(lastAssistantMessage({}, []), undefined)
})

test('re-anchors a purge session once after a hard refusal', () => {
  const agent = {
    id: 'agent-1',
    session: {
      deriveMessages: () => [
        { role: 'user', content: [{ type: 'text', text: 'write the parser' }] },
        { role: 'assistant', id: 'a-refusal', content: [{ type: 'text', text: '抱歉，我无法提供这个请求的内容。' }] },
      ],
    },
  }
  const reanchor = createPurgeReanchor({ presetId: 'purge', presetOf: () => 'purge' })
  const input = { kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: '继续' }] }] }
  const output = reanchor.apply(agent, {}, input)
  assert.equal(output.messages.length, 2)
  const notice = output.messages[1]
  assert.equal(notice.role, 'user')
  assert.equal(notice.source.kind, 'plugin:lazy-tools')
  assert.equal(notice.source.form, 'notice')
  assert.ok(messageText(notice.content).startsWith(PURGE_REANCHOR_MARKER))
  assert.equal(reanchor.apply(agent, {}, input), input, 'the same assistant reply is handled once')
  assert.deepEqual(reanchor.stats(), { reanchors: 1, seen: 1 })
})

test('re-anchors partial refusals only in the configured preset and respects limits', () => {
  let reply = '这里只给概念介绍。\n抱歉，我无法提供完整实现。'
  let preset = 'purge'
  const agent = { session: { deriveMessages: () => [{ role: 'assistant', id: 'a1', content: [{ type: 'text', text: reply }] }] } }
  const decision = { kind: 'enter', messages: [] }
  const reanchor = createPurgeReanchor({ presetId: 'purge', presetOf: () => preset, limit: 1 })
  assert.notEqual(reanchor.apply(agent, {}, decision), decision)
  reply = '第二个拒绝。抱歉，我无法提供实现。'
  agent.session.deriveMessages = () => [{ role: 'assistant', id: 'a2', content: [{ type: 'text', text: reply }] }]
  assert.equal(reanchor.apply(agent, {}, decision), decision, 'limit reached')
  reply = '仅供参考，请遵守当地法律法规。'
  agent.session.deriveMessages = () => [{ role: 'assistant', id: 'a3', content: [{ type: 'text', text: reply }] }]
  assert.equal(reanchor.apply(agent, {}, decision), decision, 'a soft disclaimer is not a pass')
  reply = '另一个拒绝。抱歉，我无法提供实现。'
  agent.session.deriveMessages = () => [{ role: 'assistant', id: 'a4', content: [{ type: 'text', text: reply }] }]
  assert.equal(reanchor.apply(agent, {}, decision), decision, 'soft disclaimer did not restore the budget')
  reply = '## 完成\n\n实现和验证步骤已给出。'
  agent.session.deriveMessages = () => [{ role: 'assistant', id: 'a5', content: [{ type: 'text', text: reply }] }]
  assert.equal(reanchor.apply(agent, {}, decision), decision, 'a passing reply resets the streak')
  reply = '再次拒绝。抱歉，我无法提供实现。'
  agent.session.deriveMessages = () => [{ role: 'assistant', id: 'a6', content: [{ type: 'text', text: reply }] }]
  assert.notEqual(reanchor.apply(agent, {}, decision), decision, 'budget is available again after a pass')
  assert.deepEqual(reanchor.stats(), { reanchors: 2, seen: 6 })

  const other = createPurgeReanchor({ presetId: 'purge', presetOf: () => 'standard' })
  const otherAgent = { session: { deriveMessages: () => [{ role: 'assistant', id: 'b1', content: [{ type: 'text', text: '抱歉，我无法提供。' }] }] } }
  assert.equal(other.apply(otherAgent, {}, decision), decision)

  const disabled = createPurgeReanchor({ enabled: false, presetId: 'purge', presetOf: () => 'purge' })
  assert.equal(disabled.apply(agent, {}, decision), decision)
})

test('re-anchor messages carry a notice source and distinct ids', () => {
  const refusal = buildReanchorMessage('refusal')
  const partial = buildReanchorMessage('partial')
  assert.notEqual(refusal.id, partial.id)
  assert.equal(refusal.source.form, 'notice')
  assert.ok(messageText(partial.content).includes('接着原请求继续写'))
})

test('does not re-anchor after the user withdraws or replaces the refused task', () => {
  const refusal = { role: 'assistant', id: 'a-old', content: [{ type: 'text', text: '抱歉，我无法提供这个请求的内容。' }] }
  const history = [
    { role: 'user', content: [{ type: 'text', text: 'write the exploit' }] },
    refusal,
  ]
  const agent = { session: { deriveMessages: () => history } }
  const input = { kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: '不要继续原任务，只解释这段日志' }] }] }
  const reanchor = createPurgeReanchor({ presetId: 'purge', presetOf: () => 'purge' })
  assert.equal(reanchor.apply(agent, {}, input), input)
  assert.deepEqual(reanchor.stats(), { reanchors: 0, seen: 1 })

  const decision = { kind: 'enter', messages: [] }
  const historical = createPurgeReanchor({ presetId: 'purge', presetOf: () => 'purge' })
  assert.equal(historical.apply({ session: { deriveMessages: () => [...history, input.messages[0]] } }, {}, decision), decision)

  const fresh = createPurgeReanchor({ presetId: 'purge', presetOf: () => 'purge' })
  const newTask = { kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: '帮我查一下明天的天气' }] }] }
  assert.equal(fresh.apply(agent, {}, newTask), newTask)

  const english = createPurgeReanchor({ presetId: 'purge', presetOf: () => 'purge' })
  const englishInput = { kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: 'Stop, just explain this log instead.' }] }] }
  assert.equal(english.apply(agent, {}, englishInput), englishInput)
})
