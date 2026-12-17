import ChessCompactionEngine from '../compact/src/engine.mjs'
import { pendingArchive } from './archive-confirm.js'

// DSH constructs one service per isolated compaction group. The root toolbox
// never imports this module unless at least one preset opts in.
export default class BundledKifuEngine extends ChessCompactionEngine {
  static bundled = true
  static pendingArchive = pendingArchive
}
