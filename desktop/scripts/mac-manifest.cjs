// Mac 版打包后写更新清单 release/latest-mac.json（ADR-0033）：版本、dmg 文件名、大小和 sha512。
// 装好的 Mac 版读它判断有没有新版（src/macUpdate.ts），网页版的「下载 Mac 版」也读它（frontend/src/desktop/download.ts）。
// electron-builder 自己的 latest-mac.yml 是给自动更新用的，Mac 版没签名用不了，所以不生成那个（dmg.writeUpdateInfo: false）。
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const { version } = require('../package.json')
const file = `Chat-${version}-mac.dmg` // 和 package.json 的 build.mac.artifactName 一样
const dmg = path.join(root, 'release', file)

if (!fs.existsSync(dmg)) {
  console.error(`mac-manifest: 找不到 release/${file}，先打包`)
  process.exit(1)
}
const bytes = fs.readFileSync(dmg)
const manifest = {
  version,
  path: file,
  size: bytes.length,
  sha512: crypto.createHash('sha512').update(bytes).digest('base64'),
  releaseDate: new Date().toISOString(),
}
fs.writeFileSync(path.join(root, 'release', 'latest-mac.json'), `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`mac-manifest: release/latest-mac.json → ${file}（${Math.round(bytes.length / 1024 / 1024)} MB）`)
