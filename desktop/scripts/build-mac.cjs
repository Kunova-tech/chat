// 把 Mac 版截图用的小程序编进 dist/（ADR-0034）：native/mac/snap.swift → dist/chat-snap，
// Apple 芯片和 Intel 各编一份再合成一个（lipo），打包时 electron-builder 连 App 一起 ad-hoc 签名。
// 不是 Mac、没有 swiftc（没装 Xcode 命令行工具）时跳过：截图照样能用，只是慢一些（desktopCapturer），也没有自动框窗口、提取文字。
// GitHub 上打包时设 CHAT_REQUIRE_SNAP=1，编不出来就直接失败，免得悄悄打出一个没有截图小程序的包。
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const required = process.env.CHAT_REQUIRE_SNAP === '1'

function skip(reason) {
  if (required) {
    console.error(`build-mac: ${reason}`)
    process.exit(1)
  }
  if (process.platform === 'darwin') console.warn(`build-mac: ${reason}，跳过截图的小程序`)
  process.exit(0)
}

if (process.platform !== 'darwin') skip('不是 Mac')
try {
  execFileSync('xcrun', ['--find', 'swiftc'], { encoding: 'utf8' })
} catch {
  skip('没有 swiftc（xcode-select --install 装命令行工具）')
}

const dist = path.join(root, 'dist')
fs.mkdirSync(dist, { recursive: true })
const source = path.join(root, 'native', 'mac', 'snap.swift')
const out = path.join(dist, 'chat-snap')
const parts = []
try {
  // 12.3 起才有 ScreenCaptureKit；截屏本身要 14 起（小程序里判断），更旧的系统外壳改用 desktopCapturer
  for (const arch of ['arm64', 'x86_64']) {
    const part = path.join(dist, `chat-snap-${arch}`)
    // 经 xcrun --sdk macosx 调：直接跑 swiftc 不带 SDK，找不到标准库（GitHub 上第一次就是这样失败的）
    execFileSync('xcrun', ['--sdk', 'macosx', 'swiftc', '-O', '-target', `${arch}-apple-macos12.3`, '-o', part, source], { stdio: 'inherit' })
    parts.push(part)
  }
  execFileSync('lipo', ['-create', '-output', out, ...parts], { stdio: 'inherit' })
  console.log('build-mac: dist/chat-snap（arm64 + x86_64）')
} catch {
  fs.rmSync(out, { force: true })
  skip('chat-snap 编译失败')
} finally {
  for (const part of parts) fs.rmSync(part, { force: true })
}
