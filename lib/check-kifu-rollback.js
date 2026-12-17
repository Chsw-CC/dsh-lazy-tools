import { checkV1Rollback } from '../compact/src/rooms/kifu-persist.mjs'

const [root, ...extra] = process.argv.slice(2)
if (!root?.trim() || extra.length) {
  console.error('用法  node lib/check-kifu-rollback.js "<棋谱根目录>"')
  process.exitCode = 2
} else {
  try {
    console.log(JSON.stringify(checkV1Rollback(root)))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
