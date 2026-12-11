/** Self-contained panel served by the plugin. */
const PANEL_DOCUMENT = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>工具放行</title>
<style>
:root{color-scheme:light dark}
html,body{height:100%}
body{margin:0;background:Canvas;color:CanvasText;font:14px/1.5 system-ui,sans-serif}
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
.dsh-lazy-tools h1{margin:0}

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
</style>
</head>
<body>
<main class="dsh-lazy-tools">
  <header>
    <h1 class="lazy-heading">工具放行</h1>
    <p class="lazy-hint">放行的工具可直接调用，收纳后可通过工具箱调用。设置用于新会话。</p>
  </header>
  <div class="lazy-toolbar">
    <span class="lazy-segment">
      <button type="button" id="tab-sources" aria-pressed="true">按插件管理</button>
      <button type="button" id="tab-groups" aria-pressed="false">工具分组</button>
    </span>
    <input class="lazy-search" id="q" type="search" placeholder="搜索插件、工具或介绍" aria-label="搜索插件、工具或介绍">
    <button type="button" class="lazy-button" id="all" hidden>全部收纳</button>
    <button type="button" class="lazy-button" id="reset">重置</button>
  </div>
  <p class="lazy-hint" id="hint">可按插件整批放行或收纳。受保护的工具保持可用。</p>
  <p class="lazy-message" id="msg" role="status">正在读取…</p>
  <div class="lazy-grid" id="list"></div>
</main>
<script>
const API = __API__;
const state = { rows: [], plugins: [], view: 'sources', expanded: Object.create(null), translations: Object.create(null), editing: '', saving: false };
const el = id => document.getElementById(id);

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}
function safeHref(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : '';
}
function originLabel(origin) {
  if (!origin || origin.kind === 'unknown') return '未知';
  if (origin.kind === 'local') return '本地开发';
  if (origin.kind === 'bundled') return '内置';
  return origin.label || origin.kind;
}
function stateLabel(mode) {
  return mode === 'eager' ? '已放行' : mode === 'partial' ? '部分放行' : '已收纳';
}
function ownerLabel(owner) {
  if (owner?.kind === 'plugin') return (owner.title || owner.module) + ' · ' + (owner.evidence === 'manual' ? '手动指定' : '源码推测');
  if (owner?.kind === 'mcp') return 'MCP · ' + owner.server;
  return owner?.kind === 'ambiguous' ? '来源有冲突，待确认' : '来源未识别';
}
function toolMatches(tool, query) {
  return [tool.name, tool.description, tool.owner?.title, tool.owner?.module, tool.owner?.server, state.translations['description:tool:' + tool.name]?.text].join(' ').toLowerCase().includes(query);
}

async function request(method = 'GET', body) {
  if (state.saving) return;
  const changesSelection = method !== 'GET';
  state.saving = true;
  const message = el('msg');
  message.className = 'lazy-message';
  message.textContent = changesSelection ? '正在保存…' : '正在读取…';
  try {
    const options = body ? { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { method };
    const response = await fetch(API, options);
    const out = await response.json();
    if (!out.ok) throw new Error(out.message || (changesSelection ? '保存失败' : '无法读取工具列表'));
    state.rows = Array.isArray(out.groups) ? out.groups : [];
    state.plugins = Array.isArray(out.plugins) ? out.plugins : [];
    message.textContent = method === 'DELETE' ? '已恢复部署配置。' : changesSelection ? '已保存，新会话使用此选择。' : '';
    render();
  } catch (error) {
    message.className = 'lazy-message lazy-error';
    message.textContent = String(error.message || error);
  } finally {
    state.saving = false;
  }
}
function send(body) { return request('POST', body); }

function accessButtons(label, mode, available, canDefer = true, bulk = false) {
  const button = (value, text, disabled) => '<button type="button" data-v="' + value + '" aria-pressed="' + (mode === value) + '"' + (disabled ? ' disabled' : '') + '>' + text + '</button>';
  return '<span class="lazy-segment" role="group" aria-label="收纳设置 · ' + esc(label) + '">' + button('eager', bulk ? '全部放行' : '放行', !available) + button('lazy', bulk ? '全部收纳' : '收纳', !available || !canDefer) + '</span>';
}
function sourcePicker(kind, name, label) {
  return '<select class="lazy-select" data-assign-' + kind + '="' + esc(name) + '" aria-label="' + esc(label) + '"><option selected disabled>选择插件</option><option value="">自动识别</option>' +
    state.plugins.map(plugin => '<option value="' + esc(plugin.module) + '">' + esc(plugin.title || plugin.module) + '</option>').join('') + '</select>';
}
const translationErrors = {
  translationUnavailable: '请先配置 DSH 默认模型',
  translationForbidden: '请从已登录的 DSH 页面翻译',
  translationBusy: '翻译任务较多，请稍后重试',
  translationFailed: '翻译失败，请重试',
  noDescription: '暂无可翻译的说明',
};
async function translateDescription(kind, name) {
  const key = 'description:' + kind + ':' + name;
  const result = state.translations[key];
  if (result?.loading) return;
  if (result?.text) {
    result.showOriginal = !result.showOriginal;
    render();
    return;
  }
  state.translations[key] = { loading: true };
  render();
  try {
    const response = await fetch(API + '/translate', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ [kind]: name }),
    });
    const out = await response.json();
    if (out.ok && typeof out.text === 'string') state.translations[key] = { text: out.text, truncated: out.truncated };
    else state.translations[key] = { error: Object.hasOwn(translationErrors, out.code) ? translationErrors[out.code] : translationErrors.translationFailed };
  } catch { state.translations[key] = { error: translationErrors.translationFailed }; }
  render();
}
function descriptionBlock(kind, name, primary, canTranslate, more = []) {
  const key = 'description:' + kind + ':' + name;
  const result = state.translations[key];
  const translated = Boolean(result?.text && !result.showOriginal);
  const shown = translated ? result.text : primary;
  const details = translated ? [] : more;
  const collapsible = shown.length > 72 || shown.includes('\n') || details.length > 0;
  const open = Boolean(state.expanded[key]);
  const preview = collapsible && !open ? ' lazy-description-preview' : '';
  const expander = collapsible ? '<button type="button" class="lazy-text-button" data-expand="' + esc(key) + '" data-expand-open="' + open + '" aria-expanded="' + open + '">' + (open ? '收起介绍' : '展开介绍') + '</button>' : '';
  const translate = canTranslate ? '<button type="button" class="lazy-text-button" data-translate-kind="' + kind + '" data-translate-name="' + esc(name) + '"' + (result?.loading ? ' disabled' : '') + '>' + (result?.loading ? '翻译中…' : translated ? '查看原文' : '中文机翻') + '</button>' : '';
  const label = translated ? '<span class="lazy-meta">' + (result.truncated ? '机器译文节选' : '机器译文') + '</span>' : '';
  const error = result?.error ? '<span class="lazy-meta lazy-error" role="status">' + esc(result.error) + '</span>' : '';
  return '<div class="lazy-intro"><p class="lazy-description' + preview + '">' + esc(shown) + '</p>' +
    (open ? details.map(paragraph => '<p class="lazy-description">' + esc(paragraph) + '</p>').join('') : '') +
    '<div class="lazy-description-actions">' + expander + translate + label + error + '</div></div>';
}
function toolCard(tool) {
  const source = state.editing === tool.name ? sourcePicker('tool', tool.name, '更正来源 · ' + tool.name)
    : '<button type="button" class="lazy-button" data-edit="' + esc(tool.name) + '">更正来源</button>';
  return '<article class="lazy-tool" data-tool="' + esc(tool.name) + '">' +
    '<div class="lazy-card-head"><h4 class="lazy-tool-title">' + esc(tool.name) + '</h4>' +
    (tool.protected ? '<span class="lazy-meta">受保护</span>' : '') + '</div>' +
    '<div class="lazy-source lazy-meta"><span>' + esc(ownerLabel(tool.owner)) + '</span>' + source + '</div>' +
    descriptionBlock('tool', tool.name, tool.description || '暂无工具说明', tool.canTranslate) +
    '<div class="lazy-footer"><span class="lazy-meta">' + stateLabel(tool.mode) + '</span>' + accessButtons(tool.name, tool.mode, true, !tool.protected) + '</div></article>';
}
function toolList(key, tools, openByDefault, before = '') {
  if (!tools.length) return '';
  const open = state.expanded[key] ?? openByDefault;
  return '<div class="lazy-tool-list"><button type="button" class="lazy-button" data-expand="' + esc(key) + '" data-expand-open="' + open + '" aria-expanded="' + open + '">' +
    (open ? '收起工具详情' : '展开工具详情') + ' · ' + tools.length + ' 个工具</button>' + (open ? before + '<div class="lazy-tool-rows">' + tools.map(toolCard).join('') + '</div>' : '') + '</div>';
}
function groupCard(row, query) {
  const tools = Array.isArray(row.tools) ? row.tools : [
    ...(row.eager || []).map(name => ({ name, mode: 'eager' })),
    ...(row.lazy || []).map(name => ({ name, mode: 'lazy' })),
  ];
  const byName = row.key.toLowerCase().includes(query);
  const visible = byName ? tools : tools.filter(tool => toolMatches(tool, query));
  if (!byName && !visible.length) return '';
  const owners = [...new Set(visible.map(tool => ownerLabel(tool.owner)))];
  const picker = '<label class="lazy-source lazy-meta">整组指定来源 ' + sourcePicker('group', row.key, '整组指定来源 · ' + row.key) + '</label>';
  return '<article class="lazy-card" data-key="' + esc(row.key) + '">' +
    '<div class="lazy-card-head"><h3 class="lazy-card-title">' + esc(row.key) + '</h3><span class="lazy-meta">' + esc(row.count) + ' 个工具 · ' + esc(row.tokens) + ' tok</span></div>' +
    '<p class="lazy-meta">' + esc(owners.slice(0, 4).join(' / ') + (owners.length > 4 ? ' …' : '')) + '</p>' +
    '<div class="lazy-footer"><span class="lazy-meta">' + stateLabel(row.mode) + '</span>' + accessButtons(row.key, row.mode, true, tools.some(tool => !tool.protected)) + '</div>' +
    toolList('group:' + row.key, visible, visible.length <= 4 || visible.length < tools.length, picker) + '</article>';
}
function pluginCard(plugin, query) {
  const tools = Array.isArray(plugin.tools) ? plugin.tools : [];
  const key = 'description:plugin:' + plugin.module;
  const descriptions = [...new Set([plugin.summary, plugin.description, plugin.introZh, plugin.intro].map(value => value?.trim()).filter(Boolean))];
  const matches = [plugin.module, plugin.title, plugin.author, ...descriptions, state.translations[key]?.text].join(' ').toLowerCase().includes(query);
  const visible = matches ? tools : tools.filter(tool => toolMatches(tool, query));
  if (!matches && !visible.length) return '';
  const title = plugin.title || plugin.module;
  const origin = plugin.origin;
  const href = [plugin.repository, origin?.href, plugin.homepage].map(safeHref).find(Boolean);
  const count = plugin.toolCount ?? tools.length;
  const adjustable = plugin.adjustableCount ?? tools.filter(tool => !tool.protected).length;
  const protectedCount = plugin.protectedCount ?? count - adjustable;
  const suggested = Array.isArray(plugin.suggestedTools) ? plugin.suggestedTools : [];
  const source = '来源 · ' + originLabel(origin);
  const originMarkup = origin?.kind === 'npm'
    ? '<a class="lazy-origin" href="https://www.npmjs.com/package/' + encodeURIComponent(plugin.module) + '" target="_blank" rel="noreferrer">' + esc(source) + '</a>'
    : '<span class="lazy-origin" title="' + esc(origin?.kind === 'local' ? origin.detail : '') + '">' + esc(source) + '</span>';
  const review = suggested.length ? '<details class="lazy-review lazy-meta"><summary>待核对的工具来源 · ' + suggested.length + '</summary><p>' +
    esc(suggested.join(', ')) + '</p><button type="button" class="lazy-text-button" data-accept="' + esc(plugin.module) + '">确认这些归属</button></details>' : '';
  return '<article class="lazy-card" data-plugin="' + esc(plugin.module) + '">' +
    '<div class="lazy-card-head"><h3 class="lazy-card-title">' + esc(title) + '</h3>' + (plugin.version ? '<span class="lazy-meta lazy-version">v' + esc(plugin.version) + '</span>' : '') + '</div>' +
    '<div class="lazy-source lazy-meta">' + originMarkup + (href ? '<a href="' + esc(href) + '" target="_blank" rel="noreferrer">项目主页</a>' : '') + '</div>' +
    descriptionBlock('plugin', plugin.module, descriptions[0] || '暂无插件介绍', plugin.canTranslate, descriptions.slice(1)) +
    '<div class="lazy-footer"><span class="lazy-meta">' + (count ? count + ' 个工具 · ' + stateLabel(plugin.mode) + (protectedCount ? ' · 受保护 ' + protectedCount : '') : '暂无可归属的工具') + '</span>' +
    accessButtons(title, plugin.mode, count > 0, adjustable > 0, true) + '</div>' +
    toolList('plugin:' + plugin.module, visible, Boolean(query && !matches), review) + '</article>';
}
function render() {
  const query = el('q').value.trim().toLowerCase();
  const byPlugin = state.view === 'sources';
  el('tab-groups').setAttribute('aria-pressed', String(!byPlugin));
  el('tab-sources').setAttribute('aria-pressed', String(byPlugin));
  el('hint').textContent = byPlugin ? '可按插件整批放行或收纳。受保护的工具保持可用。' : '核心、界面和图像工具受保护。';
  el('all').hidden = byPlugin;
  const hasTools = plugin => Boolean(plugin.toolCount ?? plugin.tools?.length);
  const html = byPlugin
    ? [...state.plugins].sort((a, b) => Number(hasTools(b)) - Number(hasTools(a)) || a.module.localeCompare(b.module)).map(plugin => pluginCard(plugin, query))
    : state.rows.map(group => groupCard(group, query));
  el('list').innerHTML = html.join('') || '<p class="lazy-hint">没有匹配的结果。</p>';
}

el('list').addEventListener('click', event => {
  const target = event.target;
  const expand = target.closest('button[data-expand]');
  if (expand) {
    state.expanded[expand.getAttribute('data-expand')] = expand.getAttribute('data-expand-open') !== 'true';
    render();
    return;
  }
  const translation = target.closest('button[data-translate-kind]');
  if (translation && !translation.disabled) {
    translateDescription(translation.getAttribute('data-translate-kind'), translation.getAttribute('data-translate-name'));
    return;
  }
  if (state.saving) return;
  const edit = target.closest('button[data-edit]');
  if (edit) { state.editing = edit.getAttribute('data-edit'); render(); return; }
  const accept = target.closest('button[data-accept]');
  if (accept) { send({ acceptPlugin: accept.getAttribute('data-accept') }); return; }
  const button = target.closest('button[data-v]');
  if (!button || button.disabled) return;
  const card = button.closest('[data-tool], [data-key], [data-plugin]');
  if (!card) return;
  const mode = button.getAttribute('data-v');
  if (card.hasAttribute('data-tool')) send({ tool: card.getAttribute('data-tool'), mode });
  else if (card.hasAttribute('data-key')) send({ group: card.getAttribute('data-key'), mode });
  else send({ plugin: card.getAttribute('data-plugin'), mode });
});
el('list').addEventListener('change', event => {
  if (state.saving) return;
  const target = event.target;
  const plugin = target.value || null;
  if (target.matches('select[data-assign-tool]')) {
    state.editing = '';
    send({ assignTool: target.getAttribute('data-assign-tool'), plugin });
  } else if (target.matches('select[data-assign-group]')) {
    send({ assignGroup: target.getAttribute('data-assign-group'), plugin });
  }
});
el('q').addEventListener('input', render);
el('tab-groups').addEventListener('click', () => { state.view = 'groups'; state.editing = ''; render(); });
el('tab-sources').addEventListener('click', () => { state.view = 'sources'; state.editing = ''; render(); });
el('all').addEventListener('click', () => send({ all: 'lazy' }));
el('reset').addEventListener('click', () => request('DELETE'));
request();
</script>
</body>
</html>
`

export function renderPanel(apiPath) {
  return PANEL_DOCUMENT.replace('__API__', () => JSON.stringify(apiPath).replace(/</g, '\\u003c'))
}
