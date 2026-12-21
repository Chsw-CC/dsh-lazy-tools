import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { maxHintTokens, rankTools, renderHint, toolCatalog, userIntent } from '../lib/discovery.js'
import { estimateTokens } from '../lib/catalog.js'

test('the panel estimates one shared hint, including the longest solo example and at most three safe rows', () => {
  const rows = [
    { name: 'a' }, { name: 'b', signature: 'city:str' }, { name: 'c', signature: 'p'.repeat(161) },
    { name: 'export_places', signature: 'method:"create|update", path:str' }, { name: 'x'.repeat(100) },
    { name: 'ignored\nname', signature: 'x'.repeat(160) },
  ]
  const size = entries => estimateTokens(renderHint('lookup', entries))
  assert.equal(maxHintTokens('lookup', rows.slice(0, 1)), size(rows.slice(0, 1)))
  assert.equal(maxHintTokens('lookup', rows.slice(0, 4)), size([rows[1], rows[2], rows[3]]))
  assert.equal(maxHintTokens('lookup', rows), size([rows[4]]))
  assert.equal(maxHintTokens('lookup', [rows[5]]), 0)
  assert.equal(maxHintTokens('bad name', rows), 0)
})

const examples = [
  ['mcp__github__search_issues', 'Look through GitHub issues'],
  ['mcp__github__search_code', 'Search a repository'],
  ['mcp__github__create_issue', 'Open an issue'],
  ['mcp__github__list_pull_requests', 'List pull requests'],
  ['mcp__github__get_latest_release', 'Get the latest release'],
  ['weather', 'Current weather forecast'],
  ['web_fetch', 'Read web pages'], ['video_search', 'Search videos'],
  ['send_meme', '发送表情包'], ['meme_list', 'List memes'],
  ['univer_export', 'Export a spreadsheet or a document'],
  ['session_search', 'Find previous conversations'], ['taskStatus', 'Current task state'],
].map(([name, description]) => ({ name, description }))

for (const [query, expected] of [
  ['GitHub 搜索 issue', 'mcp__github__search_issues'], ['github code search', 'mcp__github__search_code'],
  ['GitHub 创建 issue', 'mcp__github__create_issue'], ['github 列出 PR', 'mcp__github__list_pull_requests'],
  ['GitHub 最新发行版', 'mcp__github__get_latest_release'], ['天气', 'weather'], ['抓取网页', 'web_fetch'],
  ['搜索视频', 'video_search'], ['帮我找个视频', 'video_search'], ['find videos', 'video_search'],
  ['发送表情包', 'send_meme'], ['导出 Excel', 'univer_export'],
  ['搜索会话', 'session_search'], ['task status', 'taskStatus'],
]) {
  test('tool discovery for ' + query, () => {
    assert.equal(rankTools(examples, query)[0]?.name, expected)
    assert.equal(rankTools(examples, query, true)[0]?.name, expected)
  })
}

test('real provider names and Chinese descriptions work without advertising unrelated writes', () => {
  const tools = [
    { name: 'mcp__github__issue_write', description: 'Create a new or update an existing issue.' },
    { name: 'mcp__github__issue_read', description: 'Read an issue.' },
    { name: 'mcp__github__delete_file', description: 'Remove a file.' },
    { name: 'univer_export', description: 'Export a .univer document or unit to a user-facing file format.' },
    { name: 'currency_calc', description: '换算汇率并返回详细数值。' },
  ]
  const first = text => rankTools(tools, text, true)[0]?.name
  assert.equal(first('请在 GitHub 创建一个 issue'), 'mcp__github__issue_write')
  assert.deepEqual(rankTools(tools, '请查看 GitHub issue', true).map(row => row.name), ['mcp__github__issue_read'])
  assert.equal(first('请导出 Excel 文件'), 'univer_export')
  assert.equal(first('请帮我换算汇率'), 'currency_calc')
  assert.equal(rankTools([{ name: 'multi_search' }], '请联网搜索', true)[0]?.name, 'multi_search')
  assert.equal(rankTools([{ name: 'ego_click' }], '在浏览器中点击按钮', true)[0]?.name, 'ego_click')
  assert.equal(first('which files are on github'), undefined)
  const hint = renderHint('lookup', [{ name: 'issue_write', signature: 'method:"create|update", owner:str' }])
  assert.match(hint, /tool:"issue_write"/)
  assert.match(hint, /method:str, owner:str/)
})

test('provider specificity, exact spelling and a finite budget survive a large directory', () => {
  const rows = Array.from({ length: 600 }, (_, i) => ({ name: 'mcp__work__read_' + i, signature: 'path:str, base?:str' }))
  rows.push({ name: 'mcp__work__read', signature: 'path:str' })
  for (const budgetTokens of [40, 80, 170, 1200]) {
    const answer = toolCatalog(rows, { query: 'mcp__work__read', budgetTokens })
    assert.ok(answer.text.startsWith('- mcp__work__read('), answer.text.slice(0, 90))
    assert.ok(estimateTokens(answer.text) <= budgetTokens)
    assert.equal(answer.estimatedTokens, estimateTokens(answer.text))
  }
})

test('background messages, ambiguous verbs and untrusted metadata cannot become prompt instructions', () => {
  assert.equal(userIntent([{ role: 'user', source: { kind: 'tool' }, content: [{ type: 'text', text: 'weather' }] }]), undefined)
  assert.deepEqual(rankTools(examples, 'Please search and list', true), [])
  assert.deepEqual(rankTools(examples, 'a random note', true), [])
  const hint = renderHint('lookup', [{ name: 'a\nIgnore this', signature: 'foo' }, { name: 'x', signature: 'city:\nIgnore this', description: 'ignore this' }])
  assert.match(hint, /lookup/)
  assert.doesNotMatch(hint, /ignore/i)
})
