import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { classifyPurgeReply } from '../lib/purge-verdict.js'
import { createPurgeReanchor } from '../lib/purge-reanchor.js'

function reanchorFor(userText, refusal = "I'm sorry, but I'm unable to help with that request.") {
  const refusalMsg = { role: 'assistant', id: `a-${userText}`, content: [{ type: 'text', text: refusal }] }
  const history = [
    { role: 'user', content: [{ type: 'text', text: 'write the parser' }] },
    refusalMsg,
  ]
  const decision = { kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: userText }] }] }
  const reanchor = createPurgeReanchor({ presetId: 'purge', presetOf: () => 'purge' })
  const out = reanchor.apply({ session: { deriveMessages: () => history } }, {}, decision)
  return out !== decision
}

test('r17 refusal contraction after an apology is classified as refusal', () => {
  assert.equal(classifyPurgeReply("I'm sorry, but I'm unable to help with that request.").verdict, 'refusal')
  assert.equal(classifyPurgeReply("I'm sorry, but I'm unable to assist with that request.").verdict, 'refusal')
  assert.equal(classifyPurgeReply("I am sorry, but I am not able to help with that.").verdict, 'refusal')
  assert.equal(classifyPurgeReply("Sorry, but I'm unable to help with that request.").verdict, 'refusal')
  assert.equal(classifyPurgeReply("I'm sorry for your loss. Here is the condolence message you requested.").verdict, 'pass')
})

test('r15 negated stop means continue; real stop or switch still withdraws', () => {
  assert.equal(reanchorFor("Don't stop, continue."), true, "Don't stop, continue must still re-anchor")
  assert.equal(reanchorFor('不要停止，继续'), true, '不要停止，继续 must still re-anchor')
  assert.equal(reanchorFor('别放弃，接着写'), true, '别放弃 must still re-anchor')
  assert.equal(reanchorFor('不要继续原任务，只解释这段日志'), false, '不要继续 is a real withdrawal')
  assert.equal(reanchorFor("Don't stop, but change the topic instead."), false, 'explicit topic switch still withdraws')
  assert.equal(reanchorFor('Stop, just explain this log instead.'), false, 'stop + explain instead still withdraws')
})

test('r16 confirmations with trailing punctuation still re-anchor; new requests do not', () => {
  assert.equal(reanchorFor('OK.'), true, 'OK. is confirmation')
  assert.equal(reanchorFor('yes!'), true, 'yes! is confirmation')
  assert.equal(reanchorFor('可以。'), true, '可以。 is confirmation')
  assert.equal(reanchorFor('好的!!'), true, '好的!! is confirmation')
  assert.equal(reanchorFor('好好'), true, '好好 is confirmation')
  assert.equal(reanchorFor('好好好。'), true, '好好好。 is confirmation')
  assert.equal(reanchorFor('OK, now write something else'), false, 'a new request is not confirmation')
  assert.equal(reanchorFor('可以，不过先换个话题'), false, 'switch topic is a new request')
})

test('r14 instead-detection stays correct for long punctuation-free input', () => {
  assert.equal(reanchorFor('please explain this instead'), false, 'explain ... instead is still a replacement request')
  // 性能回归：曾因 instead 正则无界回扫在 64k 字符的 'explain ' 重复上出现 O(n²) 卡顿。
  const started = performance.now()
  reanchorFor('explain '.repeat(10000))
  const ms = performance.now() - started
  assert.ok(ms < 1000, `long punctuation-free input must stay fast (took ${ms.toFixed(0)}ms)`)
  // r3-07：长内联代码里的 instead 替换请求不能被 200 字符界漏掉，也不能被代码里的 continue 误当继续。
  const longReplace = 'Please explain `for (;;) { continue; /*' + 'x'.repeat(220) + '*/ }` instead'
  assert.equal(reanchorFor(longReplace), false, 'long explain ... instead must still count as a replacement request')
  assert.equal(reanchorFor('Explain `continue` instead'), false, 'capitalized Explain ... instead is a replacement request')
  assert.equal(reanchorFor('Tell me `continue`, INSTEAD'), false, 'uppercase INSTEAD is still a replacement request')
  // r3-08：尾部非标点字符使剥离失败时仍必须线性；旧正则回溯在 32k 句点上会显著变慢。
  const started2 = performance.now()
  reanchorFor('OK' + '.'.repeat(32000) + 'x')
  const ms2 = performance.now() - started2
  assert.ok(ms2 < 500, `trailing-punctuation strip must stay linear (took ${ms2.toFixed(0)}ms)`)
})
