import { readFileSync } from 'node:fs'

let browserEntry
let panelCss

function loadBrowserEntry() {
  if (browserEntry !== undefined) return
  const slash = String.fromCharCode(92)
  const newline = String.fromCharCode(10)
  browserEntry = readFileSync(new URL('./client.js', import.meta.url), 'utf8').replaceAll('</script', '<' + slash + '/script')
  const marker = 'const panelCss = '
  const start = browserEntry.indexOf(marker)
  const open = browserEntry.indexOf(String.fromCharCode(96), start) + 1
  const close = browserEntry.indexOf(newline + '  ' + String.fromCharCode(96), open)
  panelCss = start >= 0 && open > start && close > open ? browserEntry.slice(open, close) : ''
}

/** Standalone shell for the same browser entry the DSH workspace loads. */
export function renderPanel(apiPath) {
  loadBrowserEntry()
  const newline = String.fromCharCode(10)
  const api = String(apiPath).replace(/[&"<>]/g, char => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[char]))
  const style = panelCss.replaceAll('</style', '<' + String.fromCharCode(92) + '/style')
  return '<!doctype html>' + newline + '<html lang="zh-CN"><head><meta charset="utf-8">'
    + newline + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + newline + '<title>工具放行</title><style>:root{color-scheme:light dark}html,body,#lazy-tools-root{height:100%}'
    + 'body{margin:0;background:Canvas;color:CanvasText;font:14px/1.5 system-ui,sans-serif}' + style + '</style></head>'
    + newline + '<body><div id="lazy-tools-root" data-lazy-tools-api="' + api + '"></div><script>'
    + newline + browserEntry + newline + '</script></body></html>'
}
