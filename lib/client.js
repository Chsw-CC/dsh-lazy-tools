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
      sources: '插件来源',
      groupsTab: '工具分组',
      sourceHint: '显示已安装插件的来源；工具分组与插件的对应关系根据名称推测。',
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
      sources: 'Plugin sources',
      groupsTab: 'Tool groups',
      sourceHint: 'Installed plugin sources. Group associations are inferred from names.',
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
        const plugin = row.plugin
        const hay = String(row.key) + ' ' + (plugin ? [plugin.title, plugin.module, plugin.description, plugin.intro].join(' ') : '')
        return hay.toLowerCase().includes(needle)
      })

      const toggle = (key, want) => write({ group: key, mode: want })

      const cards = visible.map(row => {
        const plugin = row.plugin
        const on = row.mode === 'eager'
        const stateLabel = row.mode === 'eager' ? t('stateEager') : (row.mode === 'partial' ? t('statePartial') : t('stateLazy'))
        const names = row.eager.concat(row.lazy).slice(0, 3).join(', ')
        const origin = plugin ? plugin.origin : undefined
        const moduleName = plugin ? plugin.module : ''
        const href = safeHref(plugin && (plugin.repository || (origin && origin.href)))
        const source = React.createElement('div', { key: 's', style: S_SRC_ROW },
          React.createElement('span', { style: S_SRC_CHIP }, (plugin ? t('guessed') : t('source')) + ' · ' + originLabel(t, origin)),
          href
            ? React.createElement('a', { style: Object.assign({}, S_SRC_TEXT, S_LINK), href, target: '_blank', rel: 'noreferrer' }, moduleName || href)
            : React.createElement('span', { style: S_SRC_TEXT }, moduleName || t('noPlugin')))
        return React.createElement('article', { key: row.key, style: S_CARD },
          React.createElement('div', { style: S_GLOSS }),
          React.createElement('div', { style: S_INNER },
            React.createElement('div', { style: S_HEAD },
              React.createElement('span', { style: S_CARD_TITLE }, plugin ? plugin.title : row.key + '_*'),
              React.createElement('span', { style: S_COUNT }, String(row.count) + ' ' + t('tools'))),
            React.createElement('span', { style: S_META }, row.key + '_*' + (plugin && plugin.version ? '  ·  v' + plugin.version : '') + '  ·  ' + stateLabel + (names ? '  ·  ' + t('sample') + ' ' + names : '')),
            source,
            plugin && (plugin.intro || plugin.description)
              ? React.createElement('p', { style: S_DESC }, plugin.intro || plugin.description)
              : React.createElement('p', { style: Object.assign({}, S_DESC, { opacity: 0.5 }) }, plugin ? t('noDescription') : t('noPlugin')),
            React.createElement('div', { style: S_FOOT },
              React.createElement('span', { style: S_TOKENS }, String(row.tokens) + ' tok'),
              React.createElement('span', { style: S_SEG },
                React.createElement('button', { type: 'button', style: on ? S_ON : S_OFF, onClick: () => toggle(row.key, 'eager') }, t('eager')),
                React.createElement('button', { type: 'button', style: row.mode === 'lazy' ? S_ON : S_OFF, onClick: () => toggle(row.key, 'lazy') }, t('lazy'))))))
      })

      const sourceCards = plugins.filter(plugin => {
        const hay = [plugin.module, plugin.title, plugin.description, plugin.intro, plugin.author].join(' ').toLowerCase()
        return !needle || hay.includes(needle)
      }).map(plugin => {
        const href = safeHref(plugin.repository || (plugin.origin && plugin.origin.href) || plugin.homepage)
        const npmHref = plugin.origin && plugin.origin.kind === 'npm'
          ? 'https://www.npmjs.com/package/' + encodeURIComponent(plugin.module)
          : ''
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
            href ? React.createElement('a', { style: Object.assign({}, S_SRC_TEXT, S_LINK), href, target: '_blank', rel: 'noreferrer' }, href) : null))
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
