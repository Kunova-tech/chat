import { contextBridge, ipcRenderer } from 'electron'

// 截图时盖满整块屏的框选窗口只能做四件事：收到截好的整屏画面、交回框好标好的图（发到聊天 / 完成 / 保存 / 钉在桌面）、复制一个色值、取消。
contextBridge.exposeInMainWorld('snip', {
  // Mac 上工具条的提示写 ⌘Z、⌘S（Windows 是 Ctrl+Z、Ctrl+S）
  mac: process.platform === 'darwin',
  // 先到：语言、窗口位置、画面多大；紧接着是画面
  onInit: (callback: (data: unknown) => void) => ipcRenderer.on('snip:init', (_event, data: unknown) => callback(data)),
  onImage: (callback: (data: unknown) => void) => {
    ipcRenderer.on('snip:image', (_event, data: unknown) => callback(data))
    ipcRenderer.send('snip:ready')
  },
  // rect：「钉在桌面」时选区在屏幕上的位置（CSS 像素），钉好的图摆回原处
  finish: (action: string, png: Uint8Array, rect?: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.send('snip:finish', action, png, rect ? { x: Number(rect.x), y: Number(rect.y), width: Number(rect.width), height: Number(rect.height) } : null),
  cancel: () => ipcRenderer.send('snip:cancel'),
  // 还没框选时按 Ctrl+C：复制鼠标下的色值（#RRGGBB），截图退出
  copyColor: (hex: string) => ipcRenderer.send('snip:color', String(hex)),
  // 显示以后才到的、全部窗口的大块（浏览器网页那一块）
  onWindows: (callback: (list: unknown) => void) => ipcRenderer.on('snip:windows', (_event, list: unknown) => callback(list)),
  // 画面画好了：外壳这时才显示窗口
  drawn: () => ipcRenderer.send('snip:drawn'),
  // 窗口透明地显示了（外壳 → 页面）；页面画到屏幕上了（页面 → 外壳），外壳这时才让它看得见
  onShown: (callback: () => void) => ipcRenderer.on('snip:shown', () => callback()),
  painted: () => ipcRenderer.send('snip:painted'),
})
