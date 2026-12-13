// 打正式版安装包：npm run dist（在 mobile/ 里）。步骤见 docs/runbook.md「发布安卓新版本」。
//   1. 版本号读 package.json（versionCode 的算法和 android/app/build.gradle 一样）
//   2. cap sync 时用正式网站（不管 CHAT_APP_URL 设没设），再 gradlew assembleProdRelease，用环境变量里的 keystore 签名
//   3. 拷到 release/Chat-<版本>.apk，写 release/latest.json（App 自己检查更新、网页的「下载安卓 App」都读它）
// 最低版本：--min <版本号>（比如 --min 0.2.0）让更旧的版本必须更新；不写就沿用 release/latest.json 里上次的
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PUBLIC_SITE = 'https://chat.kunzzgroup.com'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const releaseDir = join(root, 'release')

function fail(message) {
  console.error(`\n打包没做：${message}\n`)
  process.exit(1)
}

/** 0.2.1 → 201，和 build.gradle 一样 */
function versionCode(version) {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  if (!parts) return null
  const [major, minor, patch] = parts.slice(1).map(Number)
  if (minor > 99 || patch > 99) return null
  return major * 10000 + minor * 100 + patch
}

function minVersionCode(args, latest) {
  const i = args.indexOf('--min')
  if (i >= 0) {
    const code = versionCode(args[i + 1] ?? '')
    if (code === null) fail(`--min 后面要写版本号，比如 --min 0.2.0（现在是 ${args[i + 1] ?? '空'}）`)
    if (code > latest) fail('--min 不能比这次的版本还高')
    return code
  }
  const previous = join(releaseDir, 'latest.json')
  if (existsSync(previous)) {
    const min = JSON.parse(readFileSync(previous, 'utf8')).minVersionCode
    if (Number.isInteger(min) && min <= latest) return min
  }
  return 0
}

/**
 * 没有 google-services.json 时 gradle 不报错、悄悄打出没有谷歌推送的包（0.3.0–0.6.0 就是这样发出去的）。
 * 它不提交，每个新的工作区都要自己放一份：正式版缺了就不打
 */
function checkFirebaseConfig() {
  const file = join(root, 'android/app/google-services.json')
  const how = '见 docs/runbook.md「安卓 App 的推送」，从 Firebase 控制台下载（要带 app.chat.mobile 的那份）'
  if (!existsSync(file)) fail(`没有 android/app/google-services.json，打出来的包收不到谷歌推送。${how}`)
  let packages
  try {
    const clients = JSON.parse(readFileSync(file, 'utf8')).client ?? []
    packages = clients.map((c) => c.client_info?.android_client_info?.package_name)
  } catch {
    fail(`android/app/google-services.json 读不出来。${how}`)
  }
  if (!packages.includes('app.chat.mobile')) {
    fail(`android/app/google-services.json 里没有正式版的包名 app.chat.mobile。${how}`)
  }
}

function main() {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const code = versionCode(version)
  if (code === null) fail(`package.json 的版本号要像 0.2.0（每段不超过 99），现在是 ${version}`)

  const keystore = process.env.CHAT_KEYSTORE
  if (!keystore || !process.env.CHAT_KEYSTORE_PASSWORD) {
    fail('先设环境变量 CHAT_KEYSTORE（keystore 文件的路径）和 CHAT_KEYSTORE_PASSWORD（密码），见 docs/runbook.md「安卓签名密钥」')
  }
  if (!existsSync(keystore)) fail(`找不到 keystore：${keystore}`)
  checkFirebaseConfig()
  const min = minVersionCode(process.argv.slice(2), code)

  // 正式版一定打开正式网站：开发时 cap sync 可能写进了局域网地址
  const env = { ...process.env }
  delete env.CHAT_APP_URL
  console.log(`打包 Chat ${version}（versionCode ${code}，最低能用 ${min || '不限'}）`)
  execSync('npx cap sync android', { cwd: root, env, stdio: 'inherit' })
  const gradlew = join(root, 'android', process.platform === 'win32' ? 'gradlew.bat' : 'gradlew')
  execSync(`"${gradlew}" assembleProdRelease`, { cwd: join(root, 'android'), env, stdio: 'inherit' })

  const built = join(root, 'android/app/build/outputs/apk/prod/release/app-prod-release.apk')
  if (!existsSync(built)) fail(`没找到打出来的安装包：${built}（没签名时文件名是 app-prod-release-unsigned.apk）`)
  mkdirSync(releaseDir, { recursive: true })
  const name = `Chat-${version}.apk`
  copyFileSync(built, join(releaseDir, name))
  const sha256 = createHash('sha256').update(readFileSync(built)).digest('hex')
  const manifest = { version, versionCode: code, minVersionCode: min, url: `/android/${name}`, sha256 }
  writeFileSync(join(releaseDir, 'latest.json'), `${JSON.stringify(manifest, null, 2)}\n`)

  console.log(`\n好了：release/${name} 和 release/latest.json`)
  console.log(`把这两个文件拷到服务器的 /opt/chat/data/android/（先拷安装包，再拷 latest.json），${PUBLIC_SITE}/android/latest.json 就是新的。`)
  console.log('开发版要重新指向局域网时，再用 CHAT_APP_URL=… npx cap sync android 同步一次。')
}

main()
