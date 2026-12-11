window.__ModuleLoader__.load({
  id: `@chsw/dsh-lazy-tools`,
  factory: require => {
    const React = require('react')
    const { createElement: h, useEffect, useRef, useState } = React
    const NS = 'settings.lazyTools'
    const API = '/lazy-tools/api'

    const zh = {
      title: '工具放行',
      description: '放行的工具可直接调用，收纳后可通过工具箱调用。设置用于新会话。',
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
      unknownSource: '来源未识别',
      ambiguousSource: '来源有冲突，待确认',
      allEager: "全部放行",
      noTools: "暂无可归属的工具",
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
      protectedHint: '核心、界面和图像工具受保护。',
      sourceHint: "可按插件整批放行或收纳。受保护的工具保持可用。",
      suggestedTools: '待核对的工具来源',
      confirmSuggestions: '确认这些归属',
      repository: '项目主页',
      access: '收纳设置',
    }
    const en = {
      title: 'Tool access',
      description: 'Available tools can be called directly. Deferred tools are available through the toolbox. Settings apply to new sessions.',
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
      unknownSource: 'Unknown source',
      ambiguousSource: 'Conflicting sources',
      allEager: "Allow all",
      noTools: "No associated tools",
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
      protectedHint: 'Core, UI and image tools are protected.',
      sourceHint: "Allow or defer each plugin as a whole. Protected tools remain available.",
      suggestedTools: 'Tool sources to review',
      confirmSuggestions: 'Confirm these sources',
      repository: 'Project homepage',
      access: 'Tool access setting',
    }

    const PANEL_CSS = `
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

      .dsh-lazy-tools .lazy-message:empty {
        display: none;
      }

    `

    function originLabel(t, origin) {
      if (!origin || origin.kind === 'unknown') return t('originUnknown')
      if (origin.kind === 'local') return t('originLocal')
      if (origin.kind === 'bundled') return t('originBundled')
      return origin.label || origin.kind
    }

    function safeHref(value) {
      return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : ''
    }

    function toolMatches(tool, needle) {
      return [tool.name, tool.description, tool.owner?.title, tool.owner?.module, tool.owner?.server].join(' ').toLowerCase().includes(needle)
    }

    const translationErrors = new Set(['translationUnavailable', 'translationForbidden', 'translationBusy', 'translationFailed', 'noDescription'])
    let fallbackTranslate = key => zh[key] || key

    function Panel(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackTranslate
      const [groups, setGroups] = useState(null)
      const [plugins, setPlugins] = useState([])
      const [view, setView] = useState('sources')
      const [query, setQuery] = useState('')
      const [note, setNote] = useState('')
      const [failure, setFailure] = useState('')
      const [expanded, setExpanded] = useState({})
      const [editing, setEditing] = useState('')
      const [saving, setSaving] = useState(false)
      const [translations, setTranslations] = useState({})
      const mutation = useRef(false)

      function accept(out) {
        setGroups(Array.isArray(out.groups) ? out.groups : [])
        setPlugins(Array.isArray(out.plugins) ? out.plugins : [])
      }

      useEffect(() => {
        let live = true
        fetch(API)
          .then(response => response.json())
          .then(out => { if (!out.ok) throw new Error(out.message || t('failed')); if (live) accept(out) })
          .catch(error => { if (live) setFailure(String(error.message || error)) })
        return () => { live = false }
      }, [])

      async function save(payload) {
        if (mutation.current) return
        mutation.current = true
        setSaving(true)
        setFailure('')
        setNote('')
        try {
          const response = await fetch(API, payload ? {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
          } : { method: 'DELETE' })
          const out = await response.json()
          if (!out.ok) throw new Error(out.message || t('saveFailed'))
          accept(out)
          setNote(t(payload ? 'saved' : 'resetDone'))
        } catch (error) {
          setFailure(String(error.message || error))
        } finally {
          mutation.current = false
          setSaving(false)
        }
      }

      const needle = query.trim().toLowerCase()
      const stateLabel = mode => t(mode === 'eager' ? 'stateEager' : mode === 'partial' ? 'statePartial' : 'stateLazy')
      const ownerLabel = owner => {
        if (owner?.kind === 'plugin') return (owner.title || owner.module) + ' · ' + t(owner.evidence === 'manual' ? 'manualSource' : 'inferredSource')
        if (owner?.kind === 'mcp') return 'MCP · ' + owner.server
        return t(owner?.kind === 'ambiguous' ? 'ambiguousSource' : 'unknownSource')
      }

      function accessButtons(target, label, mode, available, canDefer = true, bulk = false) {
        return h('span', { className: 'lazy-segment', role: 'group', 'aria-label': t('access') + ' · ' + label },
          h('button', { type: 'button', disabled: saving || !available, 'aria-pressed': mode === 'eager', onClick: () => save({ ...target, mode: 'eager' }) }, t(bulk ? 'allEager' : 'eager')),
          h('button', { type: 'button', disabled: saving || !available || !canDefer, 'aria-pressed': mode === 'lazy', onClick: () => save({ ...target, mode: 'lazy' }) }, t(bulk ? 'allLazy' : 'lazy')))
      }

      function sourcePicker(field, name, label) {
        return h('select', {
          key: name, className: 'lazy-select', disabled: saving, defaultValue: '__choose__', 'aria-label': label,
          onChange: event => {
            const select = event.currentTarget
            if (field === 'assignTool') setEditing('')
            save({ [field]: name, plugin: select.value || null })
            select.value = '__choose__'
          },
        }, h('option', { value: '__choose__', disabled: true }, t('selectPlugin')),
        h('option', { value: '' }, t('automaticSource')),
        plugins.map(plugin => h('option', { key: plugin.module, value: plugin.module }, plugin.title || plugin.module)))
      }

      async function translateDescription(key, target) {
        const existing = translations[key]
        if (existing?.loading) return
        if (existing?.text) {
          setTranslations(previous => ({ ...previous, [key]: { ...existing, showOriginal: !existing.showOriginal } }))
          return
        }
        const update = value => setTranslations(previous => ({ ...previous, [key]: value }))
        update({ loading: true })
        try {
          const response = await fetch(API + '/translate', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(target),
          })
          const out = await response.json()
          if (out.ok && typeof out.text === 'string') update({ text: out.text, truncated: out.truncated })
          else update({ error: translationErrors.has(out.code) ? out.code : 'translationFailed' })
        } catch { update({ error: 'translationFailed' }) }
      }

      function descriptionBlock(key, target, primary, canTranslate, more = []) {
        const result = translations[key]
        const translated = Boolean(result?.text && !result.showOriginal)
        const shown = translated ? result.text : primary
        const details = translated ? [] : more
        const collapsible = shown.length > 72 || shown.includes('\n') || details.length > 0
        const open = Boolean(expanded[key])
        return h('div', { className: 'lazy-intro' },
          h('p', { className: 'lazy-description' + (collapsible && !open ? ' lazy-description-preview' : '') }, shown),
          open ? details.map(paragraph => h('p', { key: paragraph, className: 'lazy-description' }, paragraph)) : null,
          h('div', { className: 'lazy-description-actions' },
            collapsible ? h('button', { type: 'button', className: 'lazy-text-button', 'aria-expanded': open,
              onClick: () => setExpanded(previous => ({ ...previous, [key]: !open })),
            }, t(open ? 'lessDescription' : 'moreDescription')) : null,
            canTranslate ? h('button', { type: 'button', className: 'lazy-text-button', disabled: result?.loading,
              onClick: () => translateDescription(key, target),
            }, t(result?.loading ? 'translating' : translated ? 'showOriginal' : 'translateChinese')) : null,
            translated ? h('span', { className: 'lazy-meta' }, t(result.truncated ? 'translationExcerpt' : 'translated')) : null,
            result?.error ? h('span', { className: 'lazy-meta lazy-error', role: 'status' }, t(result.error === 'noDescription' ? 'noTranslationText' : result.error)) : null))
      }

      function matchesTool(tool) {
        return toolMatches(tool, needle) || (translations['description:tool:' + tool.name]?.text ?? '').toLowerCase().includes(needle)
      }

      function toolCard(tool) {
        return h('article', { key: tool.name, className: 'lazy-tool', 'data-tool': tool.name },
          h('div', { className: 'lazy-card-head' },
            h('h4', { className: 'lazy-tool-title' }, tool.name),
            tool.protected ? h('span', { className: 'lazy-meta' }, t('protectedTool')) : null),
          h('div', { className: 'lazy-source lazy-meta' }, h('span', null, ownerLabel(tool.owner)),
            editing === tool.name
              ? sourcePicker('assignTool', tool.name, t('editSource') + ' · ' + tool.name)
              : h('button', { type: 'button', className: 'lazy-text-button', disabled: saving, onClick: () => setEditing(tool.name) }, t('editSource'))),
          descriptionBlock('description:tool:' + tool.name, { tool: tool.name }, tool.description || t('noToolDescription'), tool.canTranslate),
          h('div', { className: 'lazy-footer' }, h('span', { className: 'lazy-meta' }, stateLabel(tool.mode)),
            accessButtons({ tool: tool.name }, tool.name, tool.mode, true, !tool.protected)))
      }

      function toolList(key, tools, openByDefault, before = null) {
        if (!tools.length) return null
        const open = expanded[key] ?? openByDefault
        return h('div', { className: 'lazy-tool-list' },
          h('button', { type: 'button', className: 'lazy-button', 'aria-expanded': open,
            onClick: () => setExpanded(previous => ({ ...previous, [key]: !open })),
          }, t(open ? 'hideTools' : 'showTools') + ' · ' + tools.length + ' ' + t('tools')),
          open ? before : null,
          open ? h('div', { className: 'lazy-tool-rows' }, tools.map(toolCard)) : null)
      }

      function groupCard(row) {
        const tools = Array.isArray(row.tools) ? row.tools : [
          ...row.eager.map(name => ({ name, mode: 'eager' })),
          ...row.lazy.map(name => ({ name, mode: 'lazy' })),
        ]
        const byName = row.key.toLowerCase().includes(needle)
        const visible = byName ? tools : tools.filter(matchesTool)
        if (!byName && !visible.length) return null
        const owners = [...new Set(visible.map(tool => ownerLabel(tool.owner)))]
        return h('article', { key: row.key, className: 'lazy-card', 'data-group': row.key },
          h('div', { className: 'lazy-card-head' }, h('h3', { className: 'lazy-card-title' }, row.key),
            h('span', { className: 'lazy-meta' }, row.count + ' ' + t('tools') + ' · ' + row.tokens + ' tok')),
          h('p', { className: 'lazy-meta' }, owners.slice(0, 4).join(' / ') + (owners.length > 4 ? ' …' : '')),
          h('div', { className: 'lazy-footer' }, h('span', { className: 'lazy-meta' }, stateLabel(row.mode)),
            accessButtons({ group: row.key }, row.key, row.mode, true, tools.some(tool => !tool.protected))),
          toolList('group:' + row.key, visible, visible.length <= 4 || visible.length < tools.length,
            h('label', { className: 'lazy-source lazy-meta' }, t('assignGroup'), sourcePicker('assignGroup', row.key, t('assignGroup') + ' · ' + row.key))))
      }

      function pluginCard(plugin) {
        const tools = Array.isArray(plugin.tools) ? plugin.tools : []
        const key = 'description:plugin:' + plugin.module
        const intro = [...new Set([plugin.summary, plugin.description, plugin.introZh, plugin.intro].map(value => value?.trim()).filter(Boolean))]
        const matches = [plugin.module, plugin.title, plugin.author, ...intro, translations[key]?.text].join(' ').toLowerCase().includes(needle)
        const visible = matches ? tools : tools.filter(matchesTool)
        if (!matches && !visible.length) return null
        const title = plugin.title || plugin.module
        const count = plugin.toolCount ?? tools.length
        const adjustable = plugin.adjustableCount ?? tools.filter(tool => !tool.protected).length
        const protectedCount = plugin.protectedCount ?? count - adjustable
        const suggested = Array.isArray(plugin.suggestedTools) ? plugin.suggestedTools : []
        const href = [plugin.repository, plugin.origin?.href, plugin.homepage].map(safeHref).find(Boolean)
        const npmHref = plugin.origin?.kind === 'npm' ? 'https://www.npmjs.com/package/' + encodeURIComponent(plugin.module) : ''
        const source = t('source') + ' · ' + originLabel(t, plugin.origin)
        const review = suggested.length ? h('details', { className: 'lazy-review lazy-meta' },
          h('summary', null, t('suggestedTools') + ' · ' + suggested.length),
          h('p', null, suggested.join(', ')),
          h('button', { type: 'button', className: 'lazy-text-button', disabled: saving, onClick: () => save({ acceptPlugin: plugin.module }) }, t('confirmSuggestions'))) : null
        return h('article', { key: plugin.module, className: 'lazy-card', 'data-plugin': plugin.module },
          h('div', { className: 'lazy-card-head' }, h('h3', { className: 'lazy-card-title' }, title),
            plugin.version ? h('span', { className: 'lazy-meta lazy-version' }, 'v' + plugin.version) : null),
          h('div', { className: 'lazy-source lazy-meta' },
            npmHref ? h('a', { className: 'lazy-origin', href: npmHref, target: '_blank', rel: 'noreferrer' }, source)
              : h('span', { className: 'lazy-origin', title: plugin.origin?.kind === 'local' ? plugin.origin.detail : undefined }, source),
            href ? h('a', { href, target: '_blank', rel: 'noreferrer' }, t('repository')) : null),
          descriptionBlock(key, { plugin: plugin.module }, intro[0] || t('noDescription'), plugin.canTranslate, intro.slice(1)),
          h('div', { className: 'lazy-footer' },
            h('span', { className: 'lazy-meta' }, count ? count + ' ' + t('tools') + ' · ' + stateLabel(plugin.mode)
              + (protectedCount ? ' · ' + t('protectedTool') + ' ' + protectedCount : '') : t('noTools')),
            accessButtons({ plugin: plugin.module }, title, plugin.mode, count > 0, adjustable > 0, true)),
          toolList('plugin:' + plugin.module, visible, Boolean(needle && !matches), review))
      }

      const byPlugin = view === 'sources'
      const hasTools = plugin => Boolean(plugin.toolCount ?? plugin.tools?.length)
      const cards = (byPlugin
        ? [...plugins].sort((a, b) => Number(hasTools(b)) - Number(hasTools(a)) || a.module.localeCompare(b.module)).map(pluginCard)
        : (groups || []).map(groupCard)).filter(Boolean)
      return h('section', { className: 'dsh-lazy-tools' },
        h('style', null, PANEL_CSS),
        h('header', null, h('h2', { className: 'lazy-heading' }, t('title')), h('p', { className: 'lazy-hint' }, t('description'))),
        groups === null ? h('p', { className: failure ? 'lazy-error' : 'lazy-hint', role: failure ? 'alert' : 'status' }, failure || t('loading')) : [
          h('div', { key: 'toolbar', className: 'lazy-toolbar' },
            h('span', { className: 'lazy-segment' },
              h('button', { type: 'button', 'aria-pressed': byPlugin, onClick: () => { setView('sources'); setEditing('') } }, t('sources')),
              h('button', { type: 'button', 'aria-pressed': !byPlugin, onClick: () => { setView('groups'); setEditing('') } }, t('groupsTab'))),
            h('input', { type: 'search', className: 'lazy-search', value: query, placeholder: t('search'), 'aria-label': t('search'), onChange: event => setQuery(event.target.value) }),
            byPlugin ? null : h('button', { type: 'button', className: 'lazy-button', disabled: saving, onClick: () => save({ all: 'lazy' }) }, t('allLazy')),
            h('button', { type: 'button', className: 'lazy-button', disabled: saving, onClick: () => save() }, t('reset'))),
          h('p', { key: 'hint', className: 'lazy-hint' }, t(byPlugin ? 'sourceHint' : 'protectedHint')),
          h('p', { key: 'message', className: failure ? 'lazy-message lazy-error' : 'lazy-message', role: 'status' }, failure || (saving ? t('saving') : note)),
          h('div', { key: 'grid', className: 'lazy-grid' }, cards.length ? cards : h('p', { className: 'lazy-hint' }, t('empty'))),
        ])
    }

    const inject = ['slots', 'locale']

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'lazy-tools: dictionaries')
      const t = ctx.locale.bind(NS)
      fallbackTranslate = t
      const PANEL_ID = 'lazy-tools'

      const PanelIcon = () => React.createElement('svg',
        { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        React.createElement('path', { d: 'M4 7h16M4 12h10M4 17h7', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }))

      const seat = (slot, register, label) => {
        try {
          ctx.effect(() => ctx.slots.inject(slot, register), label)
        } catch (error) {
          console.error('[dsh-lazy-tools] could not register into ' + slot + ':', error)
        }
      }

      seat('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, Panel), 'lazy-tools: panel page')
      seat('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 45, label: () => t('title') }, PanelIcon), 'lazy-tools: rail entry')
    }

    const module = { exports: {} }
    const exports = module.exports
    exports.NS = NS
    exports.apply = apply
    exports.inject = inject
    return exports
  },
})
