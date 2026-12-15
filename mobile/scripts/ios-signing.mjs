// 只在 GitHub 的 macOS 机器上打 TestFlight 包时用（.github/workflows/ios.yml）：
// 把 App 这个 target 的 Release 设成手动签名（发布证书 + 描述文件）、写上版本号。
// 不用命令行的 PROVISIONING_PROFILE_SPECIFIER：那会套到 Capacitor 的 Swift 包上，包不认描述文件，打包失败。
// 用法：node scripts/ios-signing.mjs <团队 ID> <描述文件名字> <版本号> <构建号>
import { readFileSync, writeFileSync } from 'node:fs'

const [team, profile, version, build] = process.argv.slice(2)
if (!/^[A-Z0-9]{10}$/.test(team ?? '') || !/^[\w .-]{1,100}$/.test(profile ?? '')) {
  console.error('用法：node scripts/ios-signing.mjs <团队 ID> <描述文件名字> <版本号> <构建号>')
  process.exit(1)
}
if (!/^\d+\.\d+\.\d+$/.test(version ?? '') || !/^\d+$/.test(build ?? '')) {
  console.error('版本号要像 0.12.0，构建号是整数')
  process.exit(1)
}

const file = new URL('../ios/App/App.xcodeproj/project.pbxproj', import.meta.url)
let text = readFileSync(file, 'utf8')

// App target 的 Release 配置：带 INFOPLIST_FILE 和 PRODUCT_BUNDLE_IDENTIFIER 的那一段里，名字是 Release 的
const blocks = [...text.matchAll(/(\t\t[0-9A-F]{24} \/\* Release \*\/ = \{\n\t\t\tisa = XCBuildConfiguration;\n\t\t\tbuildSettings = \{\n)([\s\S]*?)(\n\t\t\t\};)/g)]
const target = blocks.find((m) => m[2].includes('PRODUCT_BUNDLE_IDENTIFIER'))
if (!target) {
  console.error('找不到 App 的 Release 配置')
  process.exit(1)
}

const set = (settings, key, value) => {
  const line = `\t\t\t\t${key} = ${value};`
  const re = new RegExp('^\\t\\t\\t\\t' + key.replace(/[.*+?^${}()|[\]\\]/g, (c) => '\\' + c) + ' = .*;$', 'm')
  return re.test(settings) ? settings.replace(re, line) : `${settings}\n${line}`
}

let settings = target[2]
settings = set(settings, 'CODE_SIGN_STYLE', 'Manual')
settings = set(settings, 'DEVELOPMENT_TEAM', team)
settings = set(settings, '"CODE_SIGN_IDENTITY[sdk=iphoneos*]"', '"Apple Distribution"')
settings = set(settings, 'CODE_SIGN_IDENTITY', '"Apple Distribution"')
settings = set(settings, 'PROVISIONING_PROFILE_SPECIFIER', `"${profile}"`)
settings = set(settings, 'MARKETING_VERSION', version)
settings = set(settings, 'CURRENT_PROJECT_VERSION', build)

text = text.replace(target[0], target[1] + settings + target[3])
writeFileSync(file, text)
console.log(`App Release：手动签名，版本 ${version}（${build}）`)
