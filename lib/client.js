/** Browser entry shared by the workspace slot and the standalone page. */
(() => {
  'use strict'

  const zh = {
    title: '工具放行',
    description: '放行的工具可直接调用，收纳后可通过工具箱调用。放行设置用于新会话。',
    search: '搜索插件、工具或介绍',
    loading: '正在读取…',
    empty: '没有匹配的结果',
    failed: '无法读取工具列表',
    saveFailed: '保存失败',
    saving: '正在保存…',
    saved: '已保存，新会话使用此选择。',
    eager: '放行',
    lazy: '收纳',
    allLazy: '全部收纳',
    reset: '重置',
    resetDone: '已恢复部署配置。',
    tools: '个工具',
    stateEager: '已放行',
    stateLazy: '已收纳',
    statePartial: '部分放行',
    source: '来源',
    originLocal: '本地开发',
    originBundled: '内置',
    originUnknown: '未知',
    sources: '按插件管理',
    groupsTab: '工具分组',
    showTools: '展开工具详情',
    hideTools: '收起工具详情',
    assignGroup: '整组指定来源',
    selectPlugin: '选择插件',
    editSource: '更正来源',
    automaticSource: '自动识别',
    manualSource: '手动指定',
    inferredSource: '源码推测',
    runtimeSource: '运行时匹配',
    dshOfficial: 'DSH 官方组件',
    unknownSource: '来源未识别',
    ambiguousSource: '来源有冲突，待确认',
    allEager: "全部放行",
    noTools: '当前未匹配到全局工具',
    installedOnly: '已安装，未列入当前组合',
    sessionTools: '个会话注册工具',
    toolboxEntry: '工具箱入口',
    rescan: '重新扫描',
    lessDescription: "收起介绍",
    moreDescription: "展开介绍",
    translated: "机器译文",
    translationExcerpt: "机器译文节选",
    showOriginal: "查看原文",
    translateChinese: "中文机翻",
    translating: "翻译中…",
    translationUnavailable: "请先配置 DSH 默认模型",
    translationForbidden: "请从已登录的 DSH 页面翻译",
    translationBusy: "翻译任务较多，请稍后重试",
    translationFailed: "翻译失败，请重试",
    noTranslationText: "暂无可翻译的说明",
    noDescription: '暂无插件介绍',
    noToolDescription: '暂无工具说明',
    protectedTool: '受保护',
    protectedHint: '核心、界面、图像、压缩和原生直调工具受保护。',
    nativeSkill: '原生技能加载',
    nativeCard: 'DSH 按条件开放',
    missingSkill: '未发现全局 skill',
    missingSkillHint: '未发现全局原生 skill。仅在会话提供原生加载器时才能激活卡片，工具箱读取技能不会触发。',
    nativeSkillHint: '请直接调用原生 skill，DSH 才能记录本轮技能加载。',
    nativeCardHint: '主会话须在本轮直接调用原生 skill 加载对应技能。工具箱读取技能不会激活卡片。',
    sourceHint: "可按插件整批放行或收纳。受保护的工具保持可用。",
    suggestedTools: '待核对的工具来源',
    confirmSuggestions: '确认这些归属',
    repository: '项目主页',
    access: '收纳设置',
    outputTab: "输出压缩",
    outputHint: "仅精简展示给模型的长文本。工具参数、原始返回值和退出状态保持不变。",
    outputEnabled: "启用输出压缩",
    outputMin: "最少字符数",
    outputInclude: "只处理这些工具",
    outputExclude: "跳过这些工具",
    outputDefault: "留空使用内置工具",
    outputNames: "填写工具名，用逗号分隔。排除项可用结尾的 * 匹配前缀，优先于包含项。",
    outputThreshold: "压缩后至少节省 20% 才会生效。通过结果末尾的回看编号，可在当前会话取回原文。每个智能体最多暂存 8 条，最长 15 分钟。",
    outputApply: "保存并应用",
    outputSaved: "已更新压缩设置，下次工具调用生效。",
    outputReset: "恢复压缩默认值",
    outputLocked: "部署配置已关闭输出压缩。",
    outputStats: "本次运行",
    outputCount: "压缩次数",
    outputBefore: "原始 Token",
    outputAfter: "压缩后 Token",
    outputSavedTokens: "估算净节省",
    outputRecall: "回看次数",
    outputEmpty: "还没有符合条件的长输出。开始运行测试或构建后，这里会显示各工具的节省量。",
    outputEstimate: "按插件运行期间的压缩结果估算，已扣除回看原文的消耗。统计只保留计数，不包含命令和日志。",
    outputTool: "工具",
    outputInvalid: "最少字符数应为 256 到 65536 之间的整数。",
  }
  const en = {
    title: 'Tool access',
    description: 'Available tools can be called directly. Deferred tools are available through the toolbox. Access changes apply to new sessions.',
    search: 'Search plugins, tools or descriptions',
    loading: 'Loading…',
    empty: 'No matching results',
    failed: 'Could not load tools',
    saveFailed: 'Could not save',
    saving: 'Saving…',
    saved: 'Saved. New sessions use this selection.',
    eager: 'Allow',
    lazy: 'Defer',
    allLazy: 'Defer all',
    reset: 'Reset',
    resetDone: 'Deployment settings restored.',
    tools: 'tools',
    stateEager: 'Available',
    stateLazy: 'Deferred',
    statePartial: 'Partially available',
    source: 'source',
    originLocal: 'Local development',
    originBundled: 'Built-in',
    originUnknown: 'Unknown',
    sources: 'Manage plugins',
    groupsTab: 'Tool groups',
    showTools: 'Show tool details',
    hideTools: 'Hide tool details',
    assignGroup: 'Assign group source',
    selectPlugin: 'Select plugin',
    editSource: 'Edit source',
    automaticSource: 'Automatic',
    manualSource: 'Manually assigned',
    inferredSource: 'Inferred from source',
    runtimeSource: 'Matched at runtime',
    dshOfficial: 'Official DSH component',
    unknownSource: 'Unknown source',
    ambiguousSource: 'Conflicting sources',
    allEager: "Allow all",
    noTools: 'No global tools matched',
    installedOnly: 'Installed, outside the current composition',
    sessionTools: 'session-scoped tools',
    toolboxEntry: 'Toolbox entry',
    rescan: 'Rescan',
    lessDescription: "Collapse description",
    moreDescription: "Expand description",
    translated: "Machine translated",
    translationExcerpt: "Machine-translated excerpt",
    showOriginal: "Show original",
    translateChinese: "Translate to Chinese",
    translating: "Translating…",
    translationUnavailable: "Set a default model in DSH first",
    translationForbidden: "Open the panel in an authenticated DSH page",
    translationBusy: "Translations are busy. Try again shortly.",
    translationFailed: "Translation failed. Try again.",
    noTranslationText: "No description to translate",
    noDescription: 'No plugin description available',
    noToolDescription: 'No tool description available',
    protectedTool: 'Protected',
    protectedHint: 'Core, UI, image, compression and direct-only tools are protected.',
    nativeSkill: 'Native skill loader',
    nativeCard: 'Conditional access via DSH',
    missingSkill: 'No global skill tool',
    missingSkillHint: 'This session needs a native skill loader to activate cards. Reading instructions in the toolbox cannot activate one.',
    nativeSkillHint: 'Call the native skill tool directly so DSH records the load for this turn.',
    nativeCardHint: 'Load the matching skill directly in the main conversation this turn. Reading instructions in the toolbox cannot activate a card.',
    sourceHint: "Allow or defer each plugin as a whole. Protected tools remain available.",
    suggestedTools: 'Tool sources to review',
    confirmSuggestions: 'Confirm these sources',
    repository: 'Project homepage',
    access: 'Tool access setting',
    outputTab: "Output",
    outputHint: "Only long text shown to the model is condensed. Arguments, returned values and exit status stay intact.",
    outputEnabled: "Compress tool output",
    outputMin: "Minimum characters",
    outputInclude: "Include only",
    outputExclude: "Exclude",
    outputDefault: "Leave empty for built-in tools",
    outputNames: "Separate tool names with commas. Exclusions take precedence and can end in * for a prefix match.",
    outputThreshold: "Applies only when the rendered result saves at least 20%. Use the ID in the footer to retrieve the original in this session. Up to 8 results per agent for 15 minutes.",
    outputApply: "Save and apply",
    outputSaved: "Updated for the next tool call.",
    outputReset: "Reset output settings",
    outputLocked: "Output compression is disabled by the deployment.",
    outputStats: "Since startup",
    outputCount: "Compressed calls",
    outputBefore: "Original tokens",
    outputAfter: "Shown tokens",
    outputSavedTokens: "Est. net saved",
    outputRecall: "Recalls",
    outputEmpty: "No qualifying output yet. Per-tool savings will appear after eligible tests or builds.",
    outputEstimate: "Estimates cover compressed calls since startup, minus recalled text. Statistics contain only counts, never commands or logs.",
    outputTool: "Tool",
    outputInvalid: "Use a whole number between 256 and 65536.",
  }

  const panelCss = `
      .dsh-lazy-tools {
        height: 100%;
        min-height: 0;
        max-width: 1320px;
        box-sizing: border-box;
        margin-inline: auto;
        padding: clamp(12px, 2vw, 24px);
        display: flex;
        flex-direction: column;
        gap: 12px;
        --lazy-line: color-mix(in srgb, currentColor 19%, transparent);
        --lazy-surface: color-mix(in srgb, Canvas 76%, transparent);
        --lazy-accent: #23695e;
      }

      .dsh-lazy-tools h2, .dsh-lazy-tools h3, .dsh-lazy-tools h4, .dsh-lazy-tools p {
        margin: 0;
      }

      .dsh-lazy-tools .lazy-heading {
        font-size: clamp(21px, 2.3vw, 28px);
        font-weight: 650;
        letter-spacing: -.025em;
      }

      .dsh-lazy-tools .lazy-hint, .dsh-lazy-tools .lazy-meta {
        font-size: 12px;
        line-height: 1.55;
        color: color-mix(in srgb, currentColor 80%, transparent);
        overflow-wrap: anywhere;
      }

      .dsh-lazy-tools .lazy-toolbar, .dsh-lazy-tools .lazy-card-head, .dsh-lazy-tools .lazy-source, .dsh-lazy-tools .lazy-footer {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        min-width: 0;
      }

      .dsh-lazy-tools .lazy-toolbar {
        justify-content: space-between;
        flex: none;
        gap: 10px;
      }

      .dsh-lazy-tools .lazy-search {
        flex: 1 1 235px;
        min-width: 0;
        min-height: 36px;
        border-radius: 9px;
        padding: 5px 11px;
        background: var(--lazy-surface);
        border: 1px solid var(--lazy-line);
        color: inherit;
        font: inherit;
      }

      .dsh-lazy-tools :is(button, select, summary) {
        font: inherit;
        color: inherit;
        cursor: pointer;
      }

      .dsh-lazy-tools :is(button, select, input, summary, a):focus-visible {
        outline: 2px solid #62aa9b;
        outline-offset: 2px;
      }

      .dsh-lazy-tools button:disabled {
        cursor: default;
        opacity: .48;
      }

      .dsh-lazy-tools .lazy-button, .dsh-lazy-tools .lazy-select {
        font-size: 12px;
        padding: 5px 10px;
        min-height: 30px;
        border-radius: 8px;
        border: 1px solid var(--lazy-line);
        background: var(--lazy-surface);
      }

      .dsh-lazy-tools .lazy-select {
        max-width: 100%;
        color-scheme: inherit;
      }

      .dsh-lazy-tools .lazy-segment {
        display: inline-flex;
        flex-wrap: wrap;
        max-width: 100%;
        box-sizing: border-box;
        flex: none;
        padding: 2px;
        gap: 2px;
        border: 1px solid var(--lazy-line);
        border-radius: 10px;
        background: color-mix(in srgb, currentColor 6%, transparent);
      }

      .dsh-lazy-tools .lazy-segment button {
        border: 0;
        background: transparent;
        min-height: 27px;
        padding: 4px 11px;
        border-radius: 7px;
        font-size: 12px;
        white-space: nowrap;
      }

      .dsh-lazy-tools .lazy-segment button[aria-pressed=true] {
        background: var(--lazy-accent);
        color: #fff;
      }

      .dsh-lazy-tools .lazy-grid {
        flex: 1 1 auto;
        min-height: 0;
        overflow: auto;
        overscroll-behavior: contain;
        display: grid;
        align-content: start;
        align-items: start;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 365px), 1fr));
        gap: 12px;
        padding: 2px 3px 12px;
      }

      .dsh-lazy-tools .lazy-card {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: clamp(12px, 1.55vw, 20px);
        border: 1px solid var(--lazy-line);
        border-radius: 16px;
        background: linear-gradient(155deg, color-mix(in srgb, currentColor 5%, transparent), transparent 65%), var(--lazy-surface);
        backdrop-filter: blur(16px) saturate(135%);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, .14), 0 5px 18px rgba(0, 0, 0, .08);
      }

      .dsh-lazy-tools .lazy-card-head {
        justify-content: space-between;
      }

      .dsh-lazy-tools .lazy-card-title {
        min-width: 0;
        font-size: 15px;
        line-height: 1.35;
        font-weight: 640;
        overflow-wrap: anywhere;
      }

      .dsh-lazy-tools .lazy-version {
        font: 11px/1.5 ui-monospace, monospace;
        white-space: nowrap;
      }

      .dsh-lazy-tools .lazy-source a {
        color: inherit;
        text-underline-offset: 3px;
      }

      .dsh-lazy-tools .lazy-origin {
        padding: 2px 7px;
        border: 1px solid var(--lazy-line);
        border-radius: 6px;
      }

      .dsh-lazy-tools .lazy-description {
        font-size: 13px;
        line-height: 1.65;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }

      .dsh-lazy-tools .lazy-intro {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }

      .dsh-lazy-tools .lazy-footer {
        justify-content: space-between;
        border-top: 1px solid var(--lazy-line);
        padding-top: 10px;
      }

      .dsh-lazy-tools .lazy-tool-list {
        display: grid;
        gap: 8px;
        min-width: 0;
      }

      .dsh-lazy-tools .lazy-tool {
        padding: 10px 12px;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 8px;
        border: 1px solid var(--lazy-line);
        border-radius: 11px;
        background: color-mix(in srgb, currentColor 4%, transparent);
      }

      .dsh-lazy-tools .lazy-tool-title {
        font: 600 12px/1.55 ui-monospace, monospace;
        overflow-wrap: anywhere;
        min-width: 0;
      }

      .dsh-lazy-tools .lazy-tool .lazy-footer {
        padding-top: 8px;
      }

      .dsh-lazy-tools .lazy-review[open] summary {
        margin-bottom: 5px;
      }

      .dsh-lazy-tools .lazy-review .lazy-button {
        margin-top: 6px;
      }

      .dsh-lazy-tools .lazy-message {
        font-size: 12px;
        min-height: 1.4em;
        overflow-wrap: anywhere;
      }

      .dsh-lazy-tools .lazy-error {
        color: var(--text-error, #c54f51);
      }

      .dsh-lazy-tools .lazy-description-preview {
        display: -webkit-box;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 3;
        overflow: hidden;
      }

      .dsh-lazy-tools .lazy-description-actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 3px 12px;
        min-width: 0;
      }

      .dsh-lazy-tools .lazy-text-button {
        padding: 3px 0;
        border: 0;
        background: none;
        text-decoration: underline;
        text-underline-offset: 3px;
        font-size: 12px;
        color: inherit;
      }

      .dsh-lazy-tools .lazy-tool-rows {
        display: grid;
        min-width: 0;
        gap: 8px;
        max-height: 420px;
        overflow: auto;
      }

      .dsh-lazy-tools [hidden] { display: none !important; }
      .dsh-lazy-tools .lazy-output {
        overflow: auto;
        min-height: 0;
        display: grid;
        grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
        align-items: start;
        gap: 14px;
        padding: 2px 3px 12px;
        container-type: inline-size;
      }
      .dsh-lazy-tools .lazy-output label {
        display: grid;
        gap: 5px;
        font-size: 13px;
        font-weight: 550;
      }
      .dsh-lazy-tools .lazy-output label.lazy-check { display: flex; align-items: center; font-size: 15px; }
      .dsh-lazy-tools .lazy-output input[type=checkbox] { accent-color: var(--lazy-accent); width: 18px; height: 18px; }
      .dsh-lazy-tools .lazy-output input.lazy-search { width: 100%; box-sizing: border-box; font-weight: 400; }
      .dsh-lazy-tools .lazy-output .lazy-button[data-action=save-output] { color: #fff; background: var(--lazy-accent); }
      .dsh-lazy-tools .lazy-metrics { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 10px; }
      .dsh-lazy-tools .lazy-metrics strong { font-size: clamp(18px, 4cqw, 26px); display: block; overflow-wrap: anywhere; }
      .dsh-lazy-tools .lazy-output table { width: 100%; font-size: 12px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
      .dsh-lazy-tools .lazy-output :is(td,th) { padding: 8px 6px; border-bottom: 1px solid var(--lazy-line); text-align: end; }
      .dsh-lazy-tools .lazy-output :is(td,th):first-child { text-align: start; overflow-wrap: anywhere; }
      .dsh-lazy-tools .lazy-output .lazy-scroll { overflow-x: auto; }
      @container (max-width: 770px) {
        .dsh-lazy-tools .lazy-output > .lazy-card { grid-column: 1 / -1; }
      }

      .dsh-lazy-tools .lazy-message:empty {
        display: none;
      }

  `

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]))
  const safeHref = value => typeof value === 'string' && /^https?:\/\//i.test(value) ? value : ''
  const terms = (...parts) => parts.join(' ').toLowerCase()
  const translationErrors = new Set(['translationUnavailable', 'translationForbidden', 'translationBusy', 'translationFailed', 'noDescription'])
  const modeLabels = { eager: 'stateEager', lazy: 'stateLazy', partial: 'statePartial' }

  function mountPanel(root, api, t) {
    const events = new AbortController()
    const { signal } = events
    const state = { groups: [], plugins: [], byPlugin: true, editing: '', saving: false, ready: false, message: t('loading'), error: false }
    const expanded = new Map()
    const translations = new Map()
    const cards = new Map()
    const template = root.ownerDocument.createElement('template')
    let query = ''
    let pluginOptions = ''
    let outputTab = false, outputDirty = false

    const button = (action, text, attrs = '') => '<button type="button" class="lazy-button" data-action="' + action + '" ' + attrs + '>' + escape(text) + '</button>'
    root.innerHTML = '<style>' + panelCss + '</style><section class="dsh-lazy-tools">'
      + '<header><h2 class="lazy-heading">' + escape(t('title')) + '</h2><p class="lazy-hint">' + escape(t('description')) + '</p></header>'
      + '<div class="lazy-toolbar"><span class="lazy-segment">'
      + button('plugins', t('sources'), 'data-control="tab-plugins" aria-pressed="true"')
      + button('groups', t('groupsTab'), 'data-control="tab-groups" aria-pressed="false"')
      + button('output', t('outputTab'), 'data-control="tab-output" aria-pressed="false" hidden')
      + '</span><input type="search" data-control="query" class="lazy-search" placeholder="' + escape(t('search')) + '" aria-label="' + escape(t('search')) + '">'
      + button('refresh', t('rescan'), 'data-control="refresh"')
      + button('all-lazy', t('allLazy'), 'data-control="all" hidden')
      + button('reset', t('reset'), 'data-control="reset" disabled')
      + '</div><p class="lazy-hint" data-control="hint"></p><p class="lazy-message" role="status" aria-live="polite" data-control="message"></p>'
      + '<div class="lazy-grid" data-control="cards"></div>'
      + '<div class="lazy-output" data-control="output" hidden>'
      + '<section class="lazy-card"><h3 class="lazy-card-title">' + escape(t('outputStats')) + '</h3>'
      + '<div data-control="output-stats"></div><p class="lazy-hint">' + escape(t('outputEstimate')) + '</p></section>'
      + '<section class="lazy-card" data-control="output-form">'
      + '<label class="lazy-check"><input type="checkbox" data-control="out-enabled">' + escape(t('outputEnabled')) + '</label>'
      + '<p class="lazy-hint" data-control="out-note"></p>'
      + '<label>' + escape(t('outputMin')) + '<input type="number" min="256" max="65536" step="1" class="lazy-search" data-control="out-min"></label>'
      + '<label>' + escape(t('outputInclude')) + '<input class="lazy-search" data-control="out-include" placeholder="' + escape(t('outputDefault')) + '"></label>'
      + '<p class="lazy-hint" data-control="out-defaults"></p>'
      + '<label>' + escape(t('outputExclude')) + '<input class="lazy-search" data-control="out-exclude" placeholder="git_*, ops_bash"></label>'
      + '<p class="lazy-hint">' + escape(t('outputNames')) + '</p><div class="lazy-footer">'
      + button('save-output', t('outputApply')) + button('reset-output', t('outputReset')) + '</div></section></div></section>'
    const control = name => root.querySelector('[data-control="' + name + '"]')
    const grid = control('cards')
    const search = control('query')
    const message = control('message')
    const stateLabel = mode => t(Object.hasOwn(modeLabels, mode) ? modeLabels[mode] : 'stateLazy')

    function originLabel(origin) {
      if (origin?.kind === 'local') return t('originLocal')
      if (origin?.kind === 'bundled') return t('originBundled')
      return origin?.label || origin?.kind || t('originUnknown')
    }

    function ownerLabel(owner) {
      if (owner?.kind === 'plugin') {
        const label = { manual: 'manualSource', runtime: 'runtimeSource' }[owner.evidence] ?? 'inferredSource'
        return [owner.firstParty ? t('dshOfficial') : '', owner.title || owner.module, t(label)].filter(Boolean).join(' · ')
      }
      if (owner?.kind === 'mcp') {
        const conflict = owner.candidates?.length > 1 ? t('ambiguousSource') : ''
        return [owner.title || owner.module, 'MCP', owner.server, conflict].filter(Boolean).join(' · ')
      }
      return t(owner?.kind === 'ambiguous' ? 'ambiguousSource' : 'unknownSource')
    }

    function access(kind, id, mode, available, canDefer = true) {
      const bulk = kind === 'plugin'
      const choice = (want, label, enabled) => button('mode', t(label), 'data-kind="' + kind + '" data-id="' + escape(id)
        + '" data-mode="' + want + '" aria-pressed="' + (mode === want) + '"'
        + (!enabled ? ' disabled' : ''))
      return '<span class="lazy-segment" role="group" aria-label="' + escape(t('access') + ' · ' + id) + '">'
        + choice('eager', bulk ? 'allEager' : 'eager', available)
        + choice('lazy', bulk ? 'allLazy' : 'lazy', available && canDefer) + '</span>'
    }

    function actionText(action, text, attrs) {
      return '<button type="button" class="lazy-text-button" data-action="' + action + '" ' + attrs + '>' + escape(text) + '</button>'
    }

    function expandButton(key, open, text, subtle = false) {
      const attrs = 'data-id="' + escape(key) + '" aria-expanded="' + open + '"'
      return subtle ? actionText('expand', text, attrs) : button('expand', text, attrs)
    }

    function description(kind, id, primary, canTranslate, detail = []) {
      const key = kind + ':' + id
      const saved = translations.get(key)
      const translated = saved?.text && !saved.showOriginal
      const text = translated ? saved.text : primary
      const open = expanded.get('description:' + key) === true
      const more = !translated && detail.length > 0
      const collapse = more || text.length > 72 || text.includes('\n')
      const cls = collapse && !open ? ' lazy-description-preview' : ''
      const paragraphs = open && more ? detail.map(p => '<p class="lazy-description">' + escape(p) + '</p>').join('') : ''
      const expand = collapse ? expandButton('description:' + key, open, t(open ? 'lessDescription' : 'moreDescription'), true) : ''
      const translate = canTranslate ? actionText('translate', t(saved?.loading ? 'translating' : translated ? 'showOriginal' : 'translateChinese'),
        'data-kind="' + kind + '" data-id="' + escape(id) + '"' + (saved?.loading ? ' disabled' : '')) : ''
      const status = translated ? '<span class="lazy-meta">' + escape(t(saved.truncated ? 'translationExcerpt' : 'translated')) + '</span>' : ''
      const error = saved?.error ? '<span class="lazy-meta lazy-error" role="status">' + escape(t(saved.error === 'noDescription' ? 'noTranslationText' : saved.error)) + '</span>' : ''
      return '<div class="lazy-intro"><p class="lazy-description' + cls + '">' + escape(text) + '</p>' + paragraphs
        + (expand || translate || status || error ? '<div class="lazy-description-actions">' + expand + translate + status + error + '</div>' : '') + '</div>'
    }

    function selectSource(kind, id, label) {
      return '<select class="lazy-select" data-action="assign" data-kind="' + kind + '" data-id="' + escape(id)
        + '" aria-label="' + escape(label) + '">' + pluginOptions + '</select>'
    }

    function toolMatches(tool) {
      return !query || terms(tool.name, tool.description, tool.owner?.title, tool.owner?.module, tool.owner?.server,
        translations.get('tool:' + tool.name)?.text).includes(query)
    }

    const paragraph = value => '<p class="lazy-meta">' + escape(value) + '</p>'
    const footer = (text, controls) => '<div class="lazy-footer"><span class="lazy-meta">' + escape(text) + '</span>' + controls + '</div>'
    const head = (title, note) => '<div class="lazy-card-head"><h3 class="lazy-card-title">' + escape(title) + '</h3>'
      + (note ? '<span class="lazy-meta lazy-version">' + escape(note) + '</span>' : '') + '</div>'

    function nativeLabel(tool) {
      if (tool.name === 'skill') return 'nativeSkill'
      return tool.globalSkill === false ? 'missingSkill' : 'nativeCard'
    }

    function accessLabel(tools, mode) {
      return tools.length === 1 && tools[0].nativeOnly ? t(nativeLabel(tools[0])) : stateLabel(mode)
    }

    function toolCard(tool) {
      const source = state.editing === tool.name ? selectSource('tool', tool.name, t('editSource') + ' · ' + tool.name)
        : actionText('edit', t('editSource'), 'data-id="' + escape(tool.name) + '"')
      return '<article class="lazy-tool" data-tool="' + escape(tool.name) + '">'
        + '<div class="lazy-card-head"><h4 class="lazy-tool-title">' + escape(tool.name) + '</h4>'
        + (tool.protected ? '<span class="lazy-meta">' + escape(t('protectedTool')) + '</span>' : '') + '</div>'
        + '<div class="lazy-source lazy-meta"><span>' + escape(ownerLabel(tool.owner)) + '</span>' + source + '</div>'
        + description('tool', tool.name, tool.description || t('noToolDescription'), tool.canTranslate)
        + (tool.nativeOnly ? paragraph(t(nativeLabel(tool) + 'Hint')) : '')
        + footer(accessLabel([tool], tool.mode), access('tool', tool.name, tool.mode, !tool.nativeOnly, !tool.protected)) + '</article>'
    }

    function toolList(key, tools, initial, before = '') {
      if (!tools.length) return ''
      const open = expanded.get(key) ?? initial
      return '<div class="lazy-tool-list">' + expandButton(key, open, t(open ? 'hideTools' : 'showTools') + ' · ' + tools.length + ' ' + t('tools'))
        + (open ? before + '<div class="lazy-tool-rows">' + tools.map(toolCard).join('') + '</div>' : '') + '</div>'
    }

    function groupCard(row) {
      const tools = Array.isArray(row.tools) ? row.tools : [
        ...(row.eager || []).map(name => ({ name, mode: 'eager' })),
        ...(row.lazy || []).map(name => ({ name, mode: 'lazy' })),
      ]
      const matched = row.key.toLowerCase().includes(query)
      const visible = matched ? tools : tools.filter(toolMatches)
      if (!matched && !visible.length) return ''
      const owners = [...new Set(visible.map(tool => ownerLabel(tool.owner)))]
      const picker = '<label class="lazy-source lazy-meta">' + escape(t('assignGroup')) + ' '
        + selectSource('group', row.key, t('assignGroup') + ' · ' + row.key) + '</label>'
      return '<article class="lazy-card" data-group="' + escape(row.key) + '">'
        + head(row.key, row.count + ' ' + t('tools') + ' · ' + row.tokens + ' tok')
        + paragraph(owners.slice(0, 4).join(' / ') + (owners.length > 4 ? ' …' : ''))
        + footer(accessLabel(tools, row.mode), access('group', row.key, row.mode, tools.some(tool => !tool.nativeOnly), tools.some(tool => !tool.protected)))
        + toolList('group:' + row.key, visible, visible.length <= 4 || visible.length < tools.length, picker) + '</article>'
    }

    function pluginCard(plugin) {
      const id = plugin.module
      const tools = Array.isArray(plugin.tools) ? plugin.tools : []
      const intro = [...new Set([plugin.summary, plugin.description, plugin.introZh, plugin.intro].filter(Boolean).map(text => text.trim()))]
      const matched = terms(id, plugin.title, plugin.author, ...intro, translations.get('plugin:' + id)?.text).includes(query)
      const visible = matched ? tools : tools.filter(toolMatches)
      if (!matched && !visible.length) return ''
      const count = plugin.toolCount ?? tools.length
      const adjustable = plugin.adjustableCount ?? tools.filter(tool => !tool.protected).length
      const protectedCount = plugin.protectedCount ?? count - adjustable
      const href = [plugin.repository, plugin.origin?.href, plugin.homepage].map(safeHref).find(Boolean)
      const link = (url, text, cls = '') => '<a class="' + cls + '" href="' + escape(url) + '" target="_blank" rel="noreferrer">' + escape(text) + '</a>'
      const source = plugin.firstParty ? t('dshOfficial') : t('source') + ' · ' + originLabel(plugin.origin)
      const origin = plugin.origin?.kind === 'npm'
        ? link('https://www.npmjs.com/package/' + encodeURIComponent(id), source, 'lazy-origin')
        : '<span class="lazy-origin" title="' + escape(plugin.origin?.kind === 'local' ? plugin.origin.detail : '') + '">' + escape(source) + '</span>'
      const suggested = plugin.suggestedTools ?? []
      const review = suggested.length ? '<details class="lazy-review lazy-meta"><summary>' + escape(t('suggestedTools')) + ' · ' + suggested.length + '</summary>'
        + paragraph(suggested.join(', ')) + actionText('confirm', t('confirmSuggestions'), 'data-id="' + escape(id) + '"') + '</details>' : ''
      const counts = []
      if (count) counts.push(count + ' ' + t('tools'), accessLabel(tools, plugin.mode))
      if (protectedCount) counts.push(t('protectedTool') + ' ' + protectedCount)
      if (plugin.sessionToolCount) counts.push(plugin.sessionToolCount + ' ' + t('sessionTools'))
      if (plugin.toolbox) counts.push(t('toolboxEntry'), plugin.toolbox)
      const status = counts.join(' · ') || t(plugin.configured === false ? 'installedOnly' : 'noTools')
      return '<article class="lazy-card" data-plugin="' + escape(id) + '">'
        + head(plugin.title || id, plugin.version ? 'v' + plugin.version : '')
        + '<div class="lazy-source lazy-meta">' + origin + (href ? link(href, t('repository')) : '') + '</div>'
        + description('plugin', id, intro[0] || t('noDescription'), plugin.canTranslate, intro.slice(1))
        + footer(status, access('plugin', id, plugin.mode, count > 0 && (!tools.length || tools.some(tool => !tool.nativeOnly)), adjustable > 0))
        + toolList('plugin:' + id, visible, Boolean(query && !matched), review) + '</article>'
    }

    function renderCards() {
      const visible = []
      if (state.byPlugin) {
        for (const plugin of state.plugins) {
          const markup = pluginCard(plugin)
          if (markup) visible.push(['plugin:' + plugin.module, markup])
        }
      } else {
        for (const group of state.groups) {
          const markup = groupCard(group)
          if (markup) visible.push(['group:' + group.key, markup])
        }
      }
      if (!visible.length && state.ready) visible.push(['empty', paragraph(t('empty'))])

      const active = root.ownerDocument.activeElement
      const focus = grid.contains(active) ? active.dataset : null
      const scroll = grid.scrollTop
      let anchor = grid.firstElementChild
      for (const [key, markup] of visible) {
        const previous = cards.get(key)
        let node = previous?.node
        let toolScroll = 0
        if (previous?.markup !== markup) {
          const details = node?.querySelector('.lazy-review')
          toolScroll = node?.querySelector('.lazy-tool-rows')?.scrollTop ?? 0
          template.innerHTML = markup
          const replacement = template.content.firstElementChild
          const nextDetails = replacement.querySelector('.lazy-review')
          if (details?.open && nextDetails) nextDetails.open = true
          if (node === anchor) anchor = node.nextElementSibling
          node?.remove()
          node = replacement
          cards.set(key, { markup, node })
        }
        if (node !== anchor) grid.insertBefore(node, anchor)
        const tools = toolScroll && node.querySelector('.lazy-tool-rows')
        if (tools) tools.scrollTop = toolScroll
        anchor = node.nextElementSibling
      }
      const kept = new Set(visible.map(([key]) => key))
      for (const [key, { node }] of cards) {
        if (kept.has(key)) continue
        node.remove()
        cards.delete(key)
      }
      grid.scrollTop = scroll
      if (focus?.action && !grid.contains(active)) {
        const match = [...grid.querySelectorAll('[data-action]')].find(el =>
          ['action', 'id', 'kind', 'mode'].every(field => el.dataset[field] === focus[field]))
        if (match && !match.disabled) match.focus({ preventScroll: true })
      }
    }

    const outputForm = control('output-form')
    outputForm.addEventListener('input', () => { outputDirty = true }, { signal })
    function renderOutput() {
      const settings = state.compression
      if (!outputDirty) {
        control('out-enabled').checked = settings.enabled
        control('out-min').value = String(settings.minChars)
        control('out-include').value = settings.include.join(', ')
        control('out-exclude').value = settings.exclude.join(', ')
      }
      control('out-note').textContent = t(settings.locked ? 'outputLocked' : 'outputThreshold')
      control('out-defaults').textContent = settings.builtins.join(', ')
      for (const node of outputForm.querySelectorAll('input, button')) node.disabled = state.saving || settings.locked
      const fmt = n => n.toLocaleString()
      const net = row => row.input - row.output - row.recovered
      const rows = [...settings.rows].sort((a, b) => net(b) - net(a))
      const sum = key => rows.reduce((total, row) => total + row[key], 0)
      const metrics = [['outputSavedTokens', rows.reduce((total, row) => total + net(row), 0)],
        ['outputCount', sum('count')], ['outputBefore', sum('input')], ['outputAfter', sum('output')]]
      const heads = ['outputTool', 'outputCount', 'outputRecall', 'outputSavedTokens']
      control('output-stats').innerHTML = '<div class="lazy-metrics">' + metrics.map(([key, value]) =>
        '<div><span class="lazy-hint">' + escape(t(key)) + '</span><strong>' + fmt(value) + '</strong></div>').join('')
        + '</div>' + (rows.length ? '<div class="lazy-scroll"><table><thead><tr>'
          + heads.map(key => '<th scope="col">' + escape(t(key)) + '</th>').join('') + '</tr></thead><tbody>'
          + rows.map(row => '<tr><td>' + escape(row.tool) + '</td><td>' + fmt(row.count) + '</td><td>'
            + fmt(row.recalls) + '</td><td>' + fmt(net(row)) + '</td></tr>').join('') + '</tbody></table></div>'
          : '<p class="lazy-hint">' + escape(t('outputEmpty')) + '</p>')
    }
    function saveOutput() {
      const minChars = Number(control('out-min').value)
      if (!Number.isInteger(minChars) || minChars < 256 || minChars > 65536) {
        state.error = true
        state.message = t('outputInvalid')
        render()
        return
      }
      const list = field => control(field).value.split(/[,，\s]+/).filter(Boolean)
      void request('POST', { compression: { enabled: control('out-enabled').checked, minChars,
        include: list('out-include'), exclude: list('out-exclude') } })
    }

    function render() {
      if (!state.compression) outputTab = false
      control('tab-output').hidden = !state.compression
      control('tab-output').setAttribute('aria-pressed', String(outputTab))
      control('tab-plugins').setAttribute('aria-pressed', String(!outputTab && state.byPlugin))
      control('tab-groups').setAttribute('aria-pressed', String(!outputTab && !state.byPlugin))
      control('hint').textContent = t(outputTab ? 'outputHint' : state.byPlugin ? 'sourceHint' : 'protectedHint')
      control('output').hidden = !outputTab
      grid.hidden = search.hidden = control('reset').hidden = outputTab
      control('all').hidden = outputTab || state.byPlugin
      control('all').disabled = control('reset').disabled = state.saving || !state.ready
      control('refresh').disabled = state.saving || reading
      message.className = 'lazy-message' + (state.error ? ' lazy-error' : '')
      message.textContent = state.message
      if (outputTab) renderOutput()
      else renderCards()
    }

    const post = payload => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal })

    let requestNumber = 0
    let reading = false
    async function request(method, payload, { quiet = false, refresh = false } = {}) {
      const saving = method !== 'GET'
      if (state.saving || (!saving && reading)) return
      const number = ++requestNumber
      if (!saving) reading = true
      state.saving = saving
      if (outputTab && saving) renderOutput()
      control('refresh').disabled = true
      if (!quiet) {
        state.error = false
        state.message = t(saving ? 'saving' : 'loading')
        message.className = 'lazy-message'
        message.textContent = state.message
      }
      try {
        const url = refresh ? api + (api.includes('?') ? '&' : '?') + 'refresh=1' : api
        const response = await fetch(url, method === 'POST' ? post(payload) : { method, signal })
        const out = await response.json()
        if (signal.aborted || number !== requestNumber) return
        if (!out.ok) throw new Error(out.message || t(saving ? 'saveFailed' : 'failed'))
        state.compression = out.compression
        const outputChange = payload && Object.hasOwn(payload, 'compression')
        if (outputChange) outputDirty = false
        state.groups = Array.isArray(out.groups) ? out.groups : []
        const plugins = Array.isArray(out.plugins) ? out.plugins : []
        const hasTools = plugin => Boolean((plugin.toolCount ?? plugin.tools?.length) || plugin.sessionToolCount)
        state.plugins = [...plugins].sort((a, b) => Number(hasTools(b)) - Number(hasTools(a)) || a.module.localeCompare(b.module))
        pluginOptions = '<option value="-" selected disabled>' + escape(t('selectPlugin')) + '</option><option value="">'
          + escape(t('automaticSource')) + '</option>' + plugins.map(p => '<option value="' + escape(p.module) + '">' + escape(p.title || p.module) + '</option>').join('')
        state.ready = true
        if (!quiet) state.message = saving ? t(outputChange ? 'outputSaved' : method === 'DELETE' ? 'resetDone' : 'saved') : ''
      } catch (error) {
        if (signal.aborted || number !== requestNumber || quiet) return
        state.error = true
        state.message = error.message || String(error)
      } finally {
        if (!saving) reading = false
        if (!signal.aborted && number === requestNumber) {
          state.saving = false
          render()
        }
      }
    }

    async function translate(kind, id) {
      const key = kind + ':' + id
      const saved = translations.get(key)
      if (saved?.loading) return
      if (saved?.text) {
        saved.showOriginal = !saved.showOriginal
        render()
        return
      }
      translations.set(key, { loading: true })
      render()
      try {
        const response = await fetch(api + '/translate', post({ [kind]: id }))
        const out = await response.json()
        if (out.ok && typeof out.text === 'string') translations.set(key, { text: out.text, truncated: out.truncated })
        else translations.set(key, { error: translationErrors.has(out.code) ? out.code : 'translationFailed' })
      } catch { translations.set(key, { error: 'translationFailed' }) }
      if (!signal.aborted) render()
    }

    root.addEventListener('click', event => {
      const target = event.target.closest?.('button[data-action]')
      if (!target || target.disabled) return
      const { action, id, kind, mode } = target.dataset
      switch (action) {
        case 'save-output': saveOutput(); break
        case 'reset-output': void request('POST', { compression: null }); break
        case 'output':
          outputTab = true
          render()
          break
        case 'plugins':
        case 'groups':
          outputTab = false
          state.byPlugin = action === 'plugins'
          state.editing = ''
          grid.scrollTop = 0
          render()
          break
        case 'expand':
          expanded.set(id, target.getAttribute('aria-expanded') !== 'true')
          render()
          break
        case 'edit':
          if (state.saving) break
          state.editing = id
          render()
          break
        case 'translate': void translate(kind, id); break
        case 'mode': void request('POST', { [kind]: id, mode }); break
        case 'confirm': void request('POST', { acceptPlugin: id }); break
        case 'all-lazy': void request('POST', { all: 'lazy' }); break
        case 'reset': void request('DELETE'); break
        case 'refresh': void request('GET', undefined, { refresh: true }); break
      }
    }, { signal })
    root.addEventListener('change', event => {
      const target = event.target
      if (target.dataset?.action !== 'assign' || state.saving) return
      const field = target.dataset.kind === 'group' ? 'assignGroup' : 'assignTool'
      state.editing = ''
      void request('POST', { [field]: target.dataset.id, plugin: target.value || null })
    }, { signal })
    search.addEventListener('input', () => {
      query = search.value.trim().toLowerCase()
      grid.scrollTop = 0
      render()
    }, { signal })
    void request('GET')
    const doc = root.ownerDocument
    const refreshVisible = () => {
      if (doc.visibilityState === 'visible') void request('GET', undefined, { quiet: state.ready })
    }
    const timer = typeof doc.visibilityState === 'string' ? setInterval(refreshVisible, 15_000) : undefined
    doc.addEventListener('visibilitychange', refreshVisible, { signal })
    return () => {
      clearInterval(timer)
      events.abort()
      root.replaceChildren()
    }
  }

  const standalone = typeof document !== 'undefined' ? document.getElementById('lazy-tools-root') : null
  if (standalone?.dataset.lazyToolsApi) {
    mountPanel(standalone, standalone.dataset.lazyToolsApi, key => zh[key] || key)
    return
  }

  if (typeof window === 'undefined' || typeof window.__ModuleLoader__?.load !== 'function') return
  window.__ModuleLoader__.load({
    id: '@chsw/dsh-lazy-tools',
    factory: require => {
      const { createElement: h, useEffect, useRef } = require('react')
      const NS = 'settings.lazyTools'
      const inject = ['slots', 'locale']

      function apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'lazy-tools: dictionaries')
        const translate = ctx.locale.bind(NS)
        function Panel(props) {
          const t = typeof props?.t === 'function' ? props.t : translate
          const locale = t('title')
          const root = useRef(null)
          useEffect(() => mountPanel(root.current, '/lazy-tools/api', t), [locale])
          return h('div', { ref: root, style: { height: '100%', minHeight: 0 } })
        }
        const Icon = () => h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
          h('path', { d: 'M4 7h16M4 12h10M4 17h7', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }))
        const seat = (slot, options, component) => ctx.effect(
          () => ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, ...options }, component)), 'lazy-tools: ' + slot,
        )
        seat('main', { key: 'lazy-tools', locale: NS }, Panel)
        seat('sidebar.panellist', { id: 'lazy-tools', order: 45, label: () => translate('title') }, Icon)
      }
      return { NS, apply, inject }
    },
  })
})()
