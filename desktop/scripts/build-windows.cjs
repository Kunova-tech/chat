// 把 native/windows.cs（截图时列出屏幕上窗口的位置）编成 dist/windows.exe。
// 用 Windows 自带的 .NET Framework 4 编译器，不用装别的。不是 Windows、找不到编译器时跳过：
// 截图照常能用，只是没有「鼠标停在窗口上自动框住窗口」。
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const out = path.join(root, 'dist', 'windows.exe')
const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')

if (process.platform !== 'win32' || !fs.existsSync(csc)) {
  console.warn('build-windows: 没有 csc.exe，跳过 windows.exe（截图不会自动框住窗口）')
  process.exit(0)
}
fs.mkdirSync(path.dirname(out), { recursive: true })
execFileSync(csc, ['-nologo', '-optimize', '-target:exe', `-out:${out}`, path.join(root, 'native', 'windows.cs')], { stdio: 'inherit' })
