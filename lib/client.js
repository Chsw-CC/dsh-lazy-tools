window.__ModuleLoader__.load({
  id: `@chsw/dsh-lazy-tools`,
  factory: require => {
    const React = require('react')
    const { useEffect, useState } = React
    const NS = 'settings.lazyTools'
    const API = '/lazy-tools/api'

    const zh = {
      title: '工具放行',
      description: '每个卡片是一个工具分组。放行的分组常驻提示词，模型直接调用；收纳的在工具箱里，调用时多一次 list+call。对新会话生效。',
      search: '筛选分组、插件名或简介',
      loading: '正在读取…',
      empty: '没有匹配的分组',
      failed: '读取失败',
      saved: '已保存，新会话使用此选择。',
      eager: '放行',
      lazy: '收纳',
      allLazy: '全部收纳',
      reset: '重置',
      resetDone: '已清空；部署配置的列表重新生效。',
      tools: '个工具',
      noPlugin: '未识别到归属插件',
      stateEager: '已放行',
      stateLazy: '工具箱',
      statePartial: '部分放行',
      source: '来源',
      originLocal: '本地',
      originBundled: '内置',
      originUnknown: '未知',
      sources: '按插件管理',
      viewTools: '工具及来源',
      assignGroup: '整组指定来源',
      selectPlugin: '选择插件',
      editSource: '更正来源',
      automaticSource: '自动识别',
      manualSource: '手动指定',
      inferredSource: '源码推测',
      unknownSource: '来源未识别',
      ambiguousSource: '来源有冲突，待确认',
      pluginTools: '个已确认工具',
      noTools: '暂无已确认工具',
      suggestedTools: '待确认的源码推测',
      confirmSuggestions: '确认这些归属',
      groupsTab: '工具分组',
      sourceHint: '插件开关只操作已确认的工具。请先查看并确认推测来源；新增工具需重新选择。',
      noDescription: '暂无插件介绍',
      guessed: '可能归属',
      protectedHint: '核心、界面和图像工具会保持放行。',
      sample: '含',
    }
    const en = {
      title: 'Tool access',
      description: 'Each card is one tool group. Eager groups stay in the prompt and are called directly; lazy ones live in the toolbox, one list+call away. Applies to new sessions.',
      search: 'Filter by group, plugin name or description',
      loading: 'Reading…',
      empty: 'No group matches that filter',
      failed: 'Could not read the selection',
      saved: 'Saved. New sessions use this selection.',
      eager: 'eager',
      lazy: 'lazy',
      allLazy: 'All lazy',
      reset: 'Reset',
      resetDone: 'Selection cleared; the deployment list applies again.',
      tools: 'tools',
      noPlugin: 'no owning plugin identified',
      stateEager: 'eager',
      stateLazy: 'toolbox',
      statePartial: 'partial',
      source: 'source',
      originLocal: 'local',
      originBundled: 'bundled',
      originUnknown: 'unknown',
      sources: 'Manage plugins',
      viewTools: 'Tools and sources',
      assignGroup: 'Assign group source',
      selectPlugin: 'Select plugin',
      editSource: 'Edit source',
      automaticSource: 'Automatic',
      manualSource: 'Manually assigned',
      inferredSource: 'Inferred from source',
      unknownSource: 'Unknown source',
      ambiguousSource: 'Conflicting sources',
      pluginTools: 'confirmed tools',
      noTools: 'No confirmed tools',
      suggestedTools: 'Inferred sources to review',
      confirmSuggestions: 'Confirm these sources',
      groupsTab: 'Tool groups',
      sourceHint: 'Actions affect confirmed tools only. Review inferred sources first; reapply after new tools are added.',
      noDescription: 'No plugin description available',
      guessed: 'Possible owner',
      protectedHint: 'Core, UI and image tools stay available.',
      sample: 'e.g.',
    }

    // Mica-like glass: a translucent gradient over a blurred backdrop, with an
    // inset highlight on the top edge and a soft drop shadow. Inline styles because
    // the panel ships no stylesheet, and a host theme change repaints it for free.
    const GLASS = {
      background: 'linear-gradient(155deg, rgba(255,255,255,.17), rgba(255,255,255,.05))',
      backdropFilter: 'blur(18px) saturate(165%)',
      WebkitBackdropFilter: 'blur(18px) saturate(165%)',
      border: '1px solid rgba(255,255,255,.20)',
      boxShadow: '0 10px 28px rgba(0,0,0,.20), inset 0 1px 0 rgba(255,255,255,.40), inset 0 -1px 0 rgba(0,0,0,.07)',
    }
    const S_PANE = { height: '100%', minHeight: 0, boxSizing: 'border-box', padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }
    const S_FIXED = { flex: '0 0 auto' }
    const S_GRID = Object.assign({}, {
      flex: '1 1 auto',
      minHeight: 0,
      maxHeight: 'calc(100vh - 190px)',
      overflowY: 'auto',
      overscrollBehavior: 'contain',
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 310px), 1fr))',
      gap: '12px',
      alignContent: 'start',
      padding: '2px 6px 2px 2px',
    })
    const S_CARD = Object.assign({}, GLASS, {
      position: 'relative',
      borderRadius: '16px',
      padding: '14px',
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
      minWidth: 0,
      overflow: 'hidden',
    })
    const S_GLOSS = { position: 'absolute', inset: 0, pointerEvents: 'none', background: 'linear-gradient(180deg, rgba(255,255,255,.20), rgba(255,255,255,0) 46%)' }
    const S_INNER = { position: 'relative', display: 'flex', flexDirection: 'column', gap: '8px', flex: '1 1 auto', minWidth: 0 }
    const S_HEAD = { display: 'flex', alignItems: 'baseline', gap: '8px', minWidth: 0 }
    const S_CARD_TITLE = { fontSize: '14px', fontWeight: 600, wordBreak: 'break-word', minWidth: 0, textShadow: '0 1px 0 rgba(255,255,255,.18)' }
    const S_COUNT = { fontSize: '11px', padding: '1px 7px', borderRadius: '999px', background: 'rgba(127,127,127,.20)', border: '1px solid rgba(255,255,255,.16)', whiteSpace: 'nowrap', flex: '0 0 auto' }
    const S_META = { fontSize: '11.5px', opacity: 0.72, wordBreak: 'break-all' }
    const S_SRC_ROW = { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', minWidth: 0 }
    const S_SRC_CHIP = { fontSize: '10.5px', padding: '1px 7px', borderRadius: '999px', background: 'rgba(80,140,255,.22)', border: '1px solid rgba(120,170,255,.35)', whiteSpace: 'nowrap' }
    const S_SRC_TEXT = { fontSize: '11px', opacity: 0.78, wordBreak: 'break-all', minWidth: 0 }
    const S_LINK = { color: 'inherit', textDecoration: 'underline', textUnderlineOffset: '2px', opacity: 0.9 }
    const S_DESC = { margin: 0, fontSize: '12px', opacity: 0.85, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }
    const S_FOOT = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginTop: 'auto', paddingTop: '4px' }
    const S_TOKENS = { fontSize: '11.5px', opacity: 0.62, whiteSpace: 'nowrap' }
    const S_SEG = { display: 'inline-flex', border: '1px solid rgba(255,255,255,.28)', borderRadius: '999px', overflow: 'hidden', flex: '0 0 auto', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.28)' }
    const S_OFF = { border: 0, background: 'transparent', color: 'inherit', font: 'inherit', fontSize: '11.5px', padding: '3px 12px', cursor: 'pointer', opacity: 0.72 }
    const S_ON = { border: 0, background: 'rgba(80,140,255,.92)', color: '#fff', font: 'inherit', fontSize: '11.5px', padding: '3px 12px', cursor: 'pointer', opacity: 1 }
    const S_ACT = Object.assign({}, GLASS, { borderRadius: '8px', color: 'inherit', font: 'inherit', fontSize: '12px', padding: '5px 11px', cursor: 'pointer' })
    const S_INPUT = Object.assign({}, GLASS, { flex: '1 1 200px', borderRadius: '8px', color: 'inherit', font: 'inherit', padding: '5px 9px' })

    function originLabel(t, origin) {
      if (!origin || origin.kind === 'unknown') return t('originUnknown')
      if (origin.kind === 'local') return t('originLocal')
      if (origin.kind === 'bundled') return t('originBundled')
      return origin.label || origin.kind
    }

    function safeHref(value) {
      return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : ''
    }

    let fallbackTranslate = key => zh[key] || key

    function Panel(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackTranslate
      const [groups, setGroups] = useState(null)
      const [plugins, setPlugins] = useState([])
      const [view, setView] = useState('groups')
      const [query, setQuery] = useState('')
      const [note, setNote] = useState('')
      const [failure, setFailure] = useState('')
      const [expanded, setExpanded] = useState({})
      const [editing, setEditing] = useState('')

      const accept = (out) => {
        setGroups(Array.isArray(out.groups) ? out.groups : [])
        setPlugins(Array.isArray(out.plugins) ? out.plugins : [])
      }

      useEffect(() => {
        let live = true
        fetch(API)
          .then(r => r.json())
          .then(out => { if (!out.ok) throw new Error(out.message || t('failed')); if (live) accept(out) })
          .catch(error => { if (live) setFailure(String((error && error.message) || error)) })
        return () => { live = false }
      }, [])

      const write = (payload) => {
        setNote('')
        setFailure('')
        fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
          .then(r => r.json())
          .then(out => {
            if (!out.ok) throw new Error(out.message || t('failed'))
            accept(out)
            setNote(t('saved'))
          })
          .catch(error => setFailure(String((error && error.message) || error)))
      }

      const reset = () => {
        setNote('')
        setFailure('')
        fetch(API, { method: 'DELETE' })
          .then(r => r.json())
          .then(out => {
            if (!out.ok) throw new Error(out.message || t('failed'))
            accept(out)
            setNote(t('resetDone'))
          })
          .catch(error => setFailure(String((error && error.message) || error)))
      }

      const head = [
        React.createElement('h2', { key: 'h', style: { margin: '0 0 4px', fontSize: '16px' } }, t('title')),
        React.createElement('p', { key: 'd', style: { margin: '0 0 12px', opacity: 0.72, fontSize: '12px', lineHeight: 1.6 } }, t('description')),
      ]

      if (groups === null && failure === '') {
        return React.createElement('section', { style: S_PANE }, React.createElement('div', { style: S_FIXED }, head),
          React.createElement('p', { style: { opacity: 0.7 } }, t('loading')))
      }
      if (groups === null) {
        return React.createElement('section', { style: S_PANE }, React.createElement('div', { style: S_FIXED }, head),
          React.createElement('p', { style: { color: '#e06' } }, t('failed') + ': ' + failure))
      }

      const needle = query.trim().toLowerCase()
      const visible = groups.filter(row => {
        if (!needle) return true
        const hay = String(row.key) + ' ' + (row.tools || []).map(tool => [tool.name, tool.owner && tool.owner.title, tool.owner && tool.owner.module].join(' ')).join(' ')
        return hay.toLowerCase().includes(needle)
      })

      const toggle = (key, want) => write({ group: key, mode: want })

      const ownerLabel = owner => {
        if (owner && owner.kind === 'plugin') return (owner.title || owner.module) + ' · ' + t(owner.evidence === 'manual' ? 'manualSource' : 'inferredSource')
        if (owner && owner.kind === 'mcp') return 'MCP · ' + owner.server
        if (owner && owner.kind === 'ambiguous') return t('ambiguousSource')
        return t('unknownSource')
      }
      const assignOptions = () => [React.createElement('option', { key: '', value: '' }, t('automaticSource'))].concat(
        plugins.map(plugin => React.createElement('option', { key: plugin.module, value: plugin.module }, plugin.title || plugin.module)))
      const cards = visible.map(row => {
        const stateLabel = row.mode === 'eager' ? t('stateEager') : (row.mode === 'partial' ? t('statePartial') : t('stateLazy'))
        const tools = Array.isArray(row.tools) ? row.tools : row.eager.concat(row.lazy).map(name => ({ name, owner: { kind: 'unknown' } }))
        const summary = [...new Set(tools.map(tool => ownerLabel(tool.owner)))]
        const isOpen = expanded && expanded[row.key] === true
        const detail = isOpen ? React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '7px' } },
          React.createElement('label', { style: S_META }, t('assignGroup'), ' ',
            React.createElement('select', { defaultValue: '', onChange: event => { const value = event.target.value; if (value) write({ assignGroup: row.key, plugin: value === '__automatic__' ? null : value }); event.target.value = '' } },
              React.createElement('option', { value: '' }, t('selectPlugin')),
              React.createElement('option', { value: '__automatic__' }, t('automaticSource')),
              plugins.map(plugin => React.createElement('option', { key: plugin.module, value: plugin.module }, plugin.title || plugin.module)))),
          tools.map(tool => React.createElement('div', { key: tool.name, style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '5px', borderTop: '1px solid rgba(127,127,127,.18)', paddingTop: '6px' } },
            React.createElement('span', { style: { fontSize: '11.5px', fontWeight: 600, overflowWrap: 'anywhere' } }, tool.name),
            React.createElement('span', { style: S_SRC_TEXT }, ownerLabel(tool.owner)),
            editing === tool.name
              ? React.createElement('select', { defaultValue: '__choose__', 'aria-label': t('editSource') + ' ' + tool.name, onChange: event => { write({ assignTool: tool.name, plugin: event.target.value || null }); setEditing('') } }, React.createElement('option', { value: '__choose__', disabled: true }, t('selectPlugin')), assignOptions())
              : React.createElement('button', { type: 'button', style: S_OFF, onClick: () => setEditing(tool.name) }, t('editSource'))))) : null
        return React.createElement('article', { key: row.key, style: S_CARD },
          React.createElement('div', { style: S_GLOSS }),
          React.createElement('div', { style: S_INNER },
            React.createElement('div', { style: S_HEAD },
              React.createElement('span', { style: S_CARD_TITLE }, row.key),
              React.createElement('span', { style: S_COUNT }, String(row.count) + ' ' + t('tools'))),
            React.createElement('span', { style: S_META }, stateLabel + '  ·  ' + row.eager.concat(row.lazy).slice(0, 3).join(', ')),
            React.createElement('span', { style: S_SRC_TEXT }, t('source') + ' · ' + summary.slice(0, 4).join(' / ') + (summary.length > 4 ? ' …' : '')),
            React.createElement('button', { type: 'button', style: S_ACT, 'aria-expanded': isOpen, onClick: () => setExpanded(Object.assign({}, expanded, { [row.key]: !isOpen })) }, t('viewTools') + ' · ' + String(row.count)),
            detail,
            React.createElement('div', { style: S_FOOT },
              React.createElement('span', { style: S_TOKENS }, String(row.tokens) + ' tok'),
              React.createElement('span', { style: S_SEG },
                React.createElement('button', { type: 'button', style: row.mode === 'eager' ? S_ON : S_OFF, onClick: () => toggle(row.key, 'eager') }, t('eager')),
                React.createElement('button', { type: 'button', style: row.mode === 'lazy' ? S_ON : S_OFF, onClick: () => toggle(row.key, 'lazy') }, t('lazy'))))))
      })

      const sourceCards = plugins.filter(plugin => {
        const hay = [plugin.module, plugin.title, plugin.description, plugin.intro, plugin.author].join(' ').toLowerCase()
        return !needle || hay.includes(needle)
      }).map(plugin => {
        const href = safeHref(plugin.repository || (plugin.origin && plugin.origin.href) || plugin.homepage)
        const npmHref = plugin.origin && plugin.origin.kind === 'npm' ? 'https://www.npmjs.com/package/' + encodeURIComponent(plugin.module) : ''
        const count = plugin.toolCount || 0
        const suggested = Array.isArray(plugin.suggestedTools) ? plugin.suggestedTools : []
        return React.createElement('article', { key: plugin.module, style: S_CARD },
          React.createElement('div', { style: S_GLOSS }),
          React.createElement('div', { style: S_INNER },
            React.createElement('div', { style: S_HEAD },
              React.createElement('span', { style: S_CARD_TITLE }, plugin.title || plugin.module),
              plugin.version ? React.createElement('span', { style: S_COUNT }, 'v' + plugin.version) : null),
            React.createElement('div', { style: S_SRC_ROW },
              React.createElement('span', { style: S_SRC_CHIP }, t('source') + ' · ' + originLabel(t, plugin.origin)),
              npmHref ? React.createElement('a', { style: Object.assign({}, S_SRC_TEXT, S_LINK), href: npmHref, target: '_blank', rel: 'noreferrer' }, plugin.module)
                : React.createElement('span', { style: S_SRC_TEXT }, plugin.module)),
            React.createElement('p', { style: S_DESC }, plugin.intro || plugin.description || t('noDescription')),
            href ? React.createElement('a', { style: Object.assign({}, S_SRC_TEXT, S_LINK), href, target: '_blank', rel: 'noreferrer' }, href) : null,
            suggested.length ? React.createElement('details', { style: S_META },
              React.createElement('summary', { style: { cursor: 'pointer' } }, t('suggestedTools') + ' · ' + String(suggested.length)),
              React.createElement('p', { style: S_SRC_TEXT }, suggested.join(', ')),
              React.createElement('button', { type: 'button', style: S_ACT, onClick: () => write({ acceptPlugin: plugin.module }) }, t('confirmSuggestions'))) : null,
            React.createElement('div', { style: S_FOOT },
              React.createElement('span', { style: S_TOKENS }, count ? String(count) + ' ' + t('pluginTools') : t('noTools')),
              React.createElement('span', { style: S_SEG },
                React.createElement('button', { type: 'button', disabled: count === 0, style: plugin.mode === 'eager' ? S_ON : S_OFF, onClick: () => write({ plugin: plugin.module, mode: 'eager' }) }, t('eager')),
                React.createElement('button', { type: 'button', disabled: count === 0, style: plugin.mode === 'lazy' ? S_ON : S_OFF, onClick: () => write({ plugin: plugin.module, mode: 'lazy' }) }, t('lazy'))))))
      })
      const shownCards = view === 'sources' ? sourceCards : cards
      return React.createElement('section', { style: S_PANE },
        React.createElement('div', { style: S_FIXED }, head),
        React.createElement('div', { style: Object.assign({}, S_FIXED, { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }) },
          React.createElement('span', { style: S_SEG },
            React.createElement('button', { type: 'button', style: view === 'groups' ? S_ON : S_OFF, onClick: () => setView('groups') }, t('groupsTab')),
            React.createElement('button', { type: 'button', style: view === 'sources' ? S_ON : S_OFF, onClick: () => setView('sources') }, t('sources'))),
          React.createElement('span', { style: S_META }, view === 'sources' ? t('sourceHint') : t('protectedHint'))),
        React.createElement('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', flex: '0 0 auto' } },
          React.createElement('input', {
            type: 'search', value: query, placeholder: t('search'), 'aria-label': t('search'),
            onChange: event => setQuery(event.target.value), style: S_INPUT,
          }),
          view === 'groups' ? React.createElement('button', { type: 'button', style: S_ACT, onClick: () => write({ all: 'lazy' }) }, t('allLazy')) : null,
          view === 'groups' ? React.createElement('button', { type: 'button', style: S_ACT, onClick: reset }, t('reset')) : null),
        note ? React.createElement('div', { key: 'n', style: { fontSize: '12px', opacity: 0.8, flex: '0 0 auto' } }, note) : null,
        failure ? React.createElement('div', { key: 'f', style: { fontSize: '12px', color: '#e06', flex: '0 0 auto' } }, failure) : null,
        shownCards.length === 0
          ? React.createElement('p', { style: S_FIXED }, t('empty'))
          : React.createElement('div', { style: S_GRID }, shownCards))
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
