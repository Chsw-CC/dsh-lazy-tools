window.__ModuleLoader__.load({
  id: `@chsw/dsh-lazy-tools`,
  factory: require => {
    const React = require('react')
    const { useEffect, useRef, useState } = React
    const NS = 'settings.lazyTools'

    const zh = {
      title: '插件收录',
      description: '勾选后，这些插件的工具会在新会话里直接可见；未勾选的工具留在工具箱。匹配按插件名与工具名的词根，勾选结果保存到当前 profile。',
      search: '搜索插件',
      selected: '已选 {count} 个插件',
      roots: '匹配词根',
      loading: '正在读取插件清单…',
      empty: '没有匹配的插件',
      unavailable: '当前部署没有提供可编辑的插件配置。',
      readOnly: '当前部署的设置为只读。',
      saveFailed: '设置没有被接受，请重试。',
      reset: '清空收录',
      noSelection: '尚未选择插件；所有工具仍在工具箱中。',
      active: '运行中',
    }
    const en = {
      title: 'Plugin inclusion',
      description: 'Checked plugins keep their tools directly visible in new sessions; unchecked tools stay in the toolbox. Matching uses word roots from the plugin and tool names, and the choice is saved to this profile.',
      search: 'Search plugins',
      selected: '{count} plugins selected',
      roots: 'Name roots',
      loading: 'Reading the plugin inventory…',
      empty: 'No matching plugins',
      unavailable: 'This deployment does not expose an editable plugin configuration.',
      readOnly: 'This deployment stores settings read-only.',
      saveFailed: 'The deployment did not accept this change. Try again.',
      reset: 'Clear selection',
      noSelection: 'No plugins selected; every tool stays in the toolbox.',
      active: 'active',
    }

    const STOP_WORDS = new Set([
      'dsh', 'cordis', 'plugin', 'client', 'host', 'api', 'core', 'base', 'shared', 'common',
      'tool', 'tools', 'server', 'app', 'bundle', 'provider', 'service', 'ui',
    ])

    function shortName(moduleName) {
      const name = String(moduleName)
      const slash = name.lastIndexOf('/')
      return (slash >= 0 ? name.slice(slash + 1) : name)
        .replace(/^dsh-(?:client-ui-|client-|host-|api-|tool-|plugin-)?/, '')
    }

    function rootsOf(moduleName) {
      let name = String(moduleName).toLowerCase()
      const slash = name.lastIndexOf('/')
      if (slash >= 0) name = name.slice(slash + 1)
      name = name.replace(/^(?:dsh|cordis)-(?:client-ui-|client-|host-|api-|tool-|plugin-)?/, '')
      return name.split(/[^a-z0-9]+/).filter(root => root.length >= 2 && !STOP_WORDS.has(root))
    }

    function displayTitle(entry, resolveText) {
      const title = entry?.meta?.title
      if (typeof title === 'string' && title.length > 0) return title
      if (title !== undefined && title !== null && typeof title === 'object') {
        const text = resolveText(title)
        if (text) return text
      }
      return shortName(entry?.moduleName ?? entry?.entryId ?? 'unknown')
    }

    function rowStyle() {
      return {
        display: 'flex',
        alignItems: 'flex-start',
        gap: '10px',
        padding: '9px 10px',
        borderBottom: '1px solid rgba(127,127,127,.18)',
      }
    }

    function LazyToolsSection(props) {
      const t = typeof props.t === 'function' ? props.t : key => key
      const { load, resolveText } = props
      const [state, setState] = useState({ status: 'loading' })
      const [formState, setFormState] = useState(null)
      const [query, setQuery] = useState('')
      const [busy, setBusy] = useState(false)
      const [writeError, setWriteError] = useState(false)
      const form = useRef(null)
      const dispose = useRef(null)

      useEffect(() => {
        let live = true
        Promise.resolve(load()).then((loaded) => {
          if (!live) return
          setState({ status: 'ready', snapshot: loaded.snapshot })
          const form = loaded.form
          // A deployment that never composed the owner serves no namespace for this
          // entry; the page still explains that instead of throwing on undefined.
          if (form === undefined || form === null || typeof form.subscribe !== 'function') {
            setFormState({ status: 'unavailable' })
            return
          }
          form.current = form
          const sync = () => {
            if (live) setFormState(form.getSnapshot())
          }
          sync()
          dispose.current = form.subscribe(sync)
        }).catch((error) => {
          if (live) setState({ status: 'error', error })
        })
        return () => {
          live = false
          dispose.current?.()
          dispose.current = undefined
          form.current = null
        }
      }, [load])

      const selected = Array.isArray(formState?.value?.includePlugins)
        ? formState.value.includePlugins
        : []
      const writable = formState?.writable === true

      const write = async (next) => {
        if (form.current === null || busy || !writable) return
        setBusy(true)
        setWriteError(false)
        try {
          const accepted = await form.current.set('includePlugins', next)
          if (!accepted) setWriteError(true)
        } catch {
          setWriteError(true)
        } finally {
          setBusy(false)
        }
      }

      const toggle = (entryId) => {
        if (busy || !writable) return
        const next = selected.includes(entryId)
          ? selected.filter(id => id !== entryId)
          : [...selected, entryId]
        void write(next)
      }

      if (state.status === 'loading') {
        return React.createElement('p', { style: { opacity: 0.7 } }, t('loading'))
      }
      if (state.status === 'error') {
        return React.createElement('p', { role: 'alert', style: { color: 'var(--dsw-color-danger, #c33)' } }, t('unavailable'))
      }

      const entries = state.snapshot.entries
        .filter(entry => entry.enabled && entry.fiberPhase === 'active')
        .filter(entry => entry.moduleName !== '@chsw/dsh-lazy-tools')
        .map(entry => ({
          entry,
          title: displayTitle(entry, resolveText),
          roots: rootsOf(entry.moduleName ?? ''),
          haystack: [entry.entryId, entry.moduleName, displayTitle(entry, resolveText)].join(' ').toLowerCase(),
        }))
        .filter(row => row.haystack.includes(query.trim().toLowerCase()))
        .sort((a, b) => a.title.localeCompare(b.title))

      const unavailable = formState?.status === 'unavailable'
      const readOnly = formState !== null && !writable

      return React.createElement(
        'section',
        { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
        React.createElement('h2', { style: { margin: 0, fontSize: '18px' } }, t('title')),
        React.createElement('p', { style: { margin: 0, opacity: 0.75, lineHeight: 1.55 } }, t('description')),
        React.createElement('div', { style: { display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' } },
          React.createElement('input', {
            type: 'search',
            value: query,
            placeholder: t('search'),
            'aria-label': t('search'),
            onChange: event => { setQuery(event.target.value) },
            style: { flex: '1 1 220px', padding: '7px 9px', borderRadius: '6px', border: '1px solid rgba(127,127,127,.35)', background: 'transparent', color: 'inherit' },
          }),
          React.createElement('span', { style: { opacity: 0.7, fontSize: '13px' } }, t('selected', { count: selected.length })),
          React.createElement('button', {
            type: 'button',
            disabled: busy || !writable || selected.length === 0,
            onClick: () => { void write([]) },
            style: { padding: '7px 11px', borderRadius: '6px', border: '1px solid rgba(127,127,127,.35)', background: 'transparent', color: 'inherit', cursor: busy || !writable ? 'not-allowed' : 'pointer' },
          }, t('reset')),
        ),
        unavailable && React.createElement('p', { style: { margin: 0 } }, t('unavailable')),
        readOnly && !unavailable && React.createElement('p', { style: { margin: 0, opacity: 0.7 } }, t('readOnly')),
        writeError && React.createElement('p', { role: 'alert', style: { margin: 0, color: 'var(--dsw-color-danger, #c33)' } }, t('saveFailed')),
        selected.length === 0 && React.createElement('p', { style: { margin: 0, opacity: 0.7 } }, t('noSelection')),
        React.createElement('div', {
          style: { maxHeight: '360px', overflowY: 'auto', border: '1px solid rgba(127,127,127,.22)', borderRadius: '8px' },
        },
          entries.length === 0
            ? React.createElement('p', { style: { padding: '12px', margin: 0, opacity: 0.7 } }, t('empty'))
            : entries.map(({ entry, title, roots }) => React.createElement(
              'label',
              { key: entry.entryId, style: rowStyle() },
              React.createElement('input', {
                type: 'checkbox',
                checked: selected.includes(entry.entryId),
                disabled: busy || !writable,
                onChange: () => { toggle(entry.entryId) },
                style: { marginTop: '2px' },
              }),
              React.createElement('span', { style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 } },
                React.createElement('span', { style: { fontWeight: 600 } }, title),
                React.createElement('span', { style: { fontSize: '12px', opacity: 0.65, overflowWrap: 'anywhere' } }, entry.moduleName),
                roots.length > 0 && React.createElement('span', { style: { fontSize: '12px', opacity: 0.6 } }, t('roots') + ': ' + roots.join(' · ')),
              ),
            )),
        ),
      )
    }

    const inject = ['slots', 'locale', 'configForms', 'remote.pluginInventory']

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'lazy-tools: settings dictionaries')
      const t = ctx.locale.bind(NS)

      // The settings namespace of a loader entry is its entry id, which may be the
      // bundle package name or a patch id depending on how the profile composed it.
      // Probe the candidates and keep the first form the Host actually serves: a
      // name it does not serve answers status 'unavailable' forever.
      const NAMESPACE_CANDIDATES = ['@chsw/dsh-lazy-tools', 'dsh-lazy-tools']

      const servedForm = () => {
        let fallback
        for (const ns of NAMESPACE_CANDIDATES) {
          const form = ctx.configForms.get(ns)
          if (form === undefined || form === null) continue
          if (typeof form.getSnapshot !== 'function') continue
          if (fallback === undefined) fallback = form
          if (form.getSnapshot().status !== 'unavailable') return form
        }
        return fallback
      }

      const load = async () => {
        const answer = await ctx.remote.pluginInventory.list()
        if (!answer.ok) {
          throw new Error('plugin inventory failed: ' + answer.error.code + ': ' + answer.error.message)
        }
        return { snapshot: answer.value, form: servedForm() }
      }

      // A plugin's own configuration belongs on the Plugins page, not in Settings:
      // `plugins.bundle.config` is keyed by the bundle package and is declared by
      // that page, so injecting the slot waits until the page exists.
      const register = () => {
        const form = servedForm()
        return ctx.slots.register({
          name: 'plugins.bundle.config',
          key: '@chsw/dsh-lazy-tools',
          locale: NS,
          inject: () => ({
            load,
            settings: form,
            resolveText: text => ctx.locale.resolveText(text),
          }),
        }, LazyToolsSection)
      }

      ctx.effect(() => ctx.slots.inject('plugins.bundle.config', register), 'lazy-tools: bundle config page')
    }

    const module = { exports: {} }
    const exports = module.exports
    exports.NS = NS
    exports.apply = apply
    exports.inject = inject
    return exports
  },
})
