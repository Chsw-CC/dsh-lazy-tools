import ChessCompactionEngine from '../compact/src/engine.mjs'
import { pendingArchive } from './archive-confirm.js'
import { acquireBackfill, bindKifuInstance } from './kifu.js'
import { dshHome } from './panel.js'

// DSH constructs one service per isolated compaction group. The root toolbox
// never imports this module unless at least one preset opts in.
export default class BundledKifuEngine extends ChessCompactionEngine {
  static bundled = true
  static pendingArchive = pendingArchive
  static historyHome = dshHome
  static acquireBackfill = acquireBackfill

  constructor(ctx, config) {
    super(ctx, config)
    bindKifuInstance(ctx, this)
    ctx.effect(() => () => {
      clearTimeout(this._autoBackfill?.first)
      clearInterval(this._autoBackfill?.timer)
      this._backfillPending = false
    }, 'lazy-tools: stop kifu backfill')
  }
}
