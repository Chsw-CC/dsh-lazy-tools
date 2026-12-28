// Stable keys are shared by the permission editor and usage recommendations.
// Match tool identifiers first. Descriptions only disambiguate unknown names.
const categories = [
  ['browser', /^(?:ego_|browser_|playwright_|cua(?:_|$)|desktop_)/, /browser tab|浏览器|网页交互|桌面操作/i],
  ['media', /(?:^|_)(?:image[s]?|video|audio|canvas|screenshot|meme|ocr)(?:_|$)/, /图像|图片|音频|视频|绘图|generate an image/i],
  ['interface', /(?:^|_)(?:ui|widget|sidebar|panel|genui|present|ask_user_question)(?:_|$)/, /交互界面|侧边栏|user interface/i],
  ['session', /^(?:session_|subagent|list_agents|wait_agent|send_message|team_|timeline_|schedule_|todo_|(?:get|create|update)_goal|compact|compress|search_context|agent_|exit_plan)/, /会话管理|子代理|任务规划|conversation history/i],
  ['code', /^(?:bash$|pwsh$|ops_bash$|run_code$|terminal_|user_terminal_|job_|git_|github_|enter_worktree|exit_worktree|mcp__github__)/, /shell command|git repository|运行命令|执行代码|版本控制/i],
  ['files', /^(?:ops_(?!load_sdk)|(?:read|write|edit|glob|grep|apply_patch|ls)$|file_|filesystem_)/, /workspace file|read a file|写入文件|读取文件|文件系统/i],
  ['office', /(?:^|_)(?:docs?|sheet|slide|smartsheet|smartcanvas|calendar|mail|email|wecom|dingtalk|meeting|notion|feishu|slack)(?:[_.-]|$)|^mcp__tencent-docs__/, /在线文档|表格|日程|邮件|会议|spreadsheet/i],
  ['research', /(?:^|_)(?:web|search|research|weather|forecast|fetch|wiki|browse|lookup)(?:_|$)|^mcp__deepwiki__/, /web search|search the web|搜索|检索|天气|查询资料/i],
  ['host', /^(?:skill$|toolbox$|plugin_|ops_load_sdk|remote_|list_mcp_|read_mcp_|propose_action)|__load_tools$/, /插件管理|管理工具|载入技能/i],
  ['data', /(?:^|_)(?:db|sql|data|query|count[s]?|stats|chart|database|redis|mysql|postgres)(?:_|$)/, /统计|数据库|数据分析|database|analytics/i],
]

export function categoryOf(name, description = '') {
  const key = name.toLowerCase()
  const text = typeof description === 'string' ? description.slice(0, 240) : ''
  return (categories.find(([, pattern]) => pattern.test(key))
    ?? categories.find(([, , pattern]) => pattern.test(text)))?.[0] ?? 'other'
}

export function categoryRows(groups, measure) {
  const byCategory = new Map()
  for (const group of groups) {
    for (const tool of group.tools) {
      if (!byCategory.has(tool.category)) byCategory.set(tool.category, [])
      byCategory.get(tool.category).push(tool)
    }
  }
  // The client already has the full tool rows in groups.
  return Array.from(byCategory, ([key, tools]) => ({ key, ...measure(tools) }))
}
