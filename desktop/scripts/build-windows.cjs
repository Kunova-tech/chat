// 把外壳用的几个小程序编进 dist/：
// - native/windows.cs → windows.exe：列出屏幕上窗口的位置（鼠标停在窗口上自动框住）
// - native/ocr.cs → ocr.exe：Windows 自带的文字识别（「提取文字」）
// - native/power.cs → power.exe：节能模式下不让 Windows 给 Chat 降速（收不到消息通知）
// 用 Windows 自带的 .NET Framework 4 编译器，不用装别的。不是 Windows、找不到编译器、编译失败时跳过那一个：
// 截图照常能用，只是少了那个功能（外壳找不到程序就不显示 / 不用）。
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const windir = process.env.WINDIR || 'C:\\Windows'
const framework = path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319')
const csc = path.join(framework, 'csc.exe')
const winmd = path.join(windir, 'System32', 'WinMetadata')

if (process.platform !== 'win32' || !fs.existsSync(csc)) {
  console.warn('build-windows: 没有 csc.exe，跳过截图的小程序（没有自动框住窗口、提取文字）')
  process.exit(0)
}
fs.mkdirSync(path.join(root, 'dist'), { recursive: true })

function compile(name, references) {
  const out = path.join(root, 'dist', `${name}.exe`)
  try {
    execFileSync(csc, ['-nologo', '-optimize', '-target:exe', `-out:${out}`, ...references.map((r) => `-r:${r}`), path.join(root, 'native', `${name}.cs`)], {
      stdio: 'inherit',
    })
  } catch {
    fs.rmSync(out, { force: true })
    console.warn(`build-windows: ${name}.exe 编译失败，跳过`)
  }
}

// 窗口里占大部分的那一块用界面自动化（UI Automation）找：.NET Framework 自带的 WPF 那几个程序集
compile(
  'windows',
  ['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase'].map((n) => path.join(framework, 'WPF', `${n}.dll`)),
)
// 文字识别是 WinRT 接口：引用系统自带的 .winmd（不用 Windows SDK）
compile('ocr', [
  ...['Foundation', 'Media', 'Graphics', 'Storage', 'Globalization'].map((n) => path.join(winmd, `Windows.${n}.winmd`)),
  path.join(framework, 'System.Runtime.dll'),
])
// 节能模式下让 Windows 别给 Chat 的进程降速（power.ts）：只用 kernel32，不用引用别的
compile('power', [])
