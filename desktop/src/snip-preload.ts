import { contextBridge, ipcRenderer } from 'electron'

// 截图时盖满整块屏的框选窗口只能做三件事：收到截好的整屏画面、交回框好标好的图（发到聊天 / 完成 / 保存 / 钉在桌面）、取消。
contextBridge.exposeInMainWorld('snip', {
  // 先到：语言、窗口位置、画面多大（这时画面还在截）
  onInit: (callback: (data: unknown) => void) => ipcRenderer.on('snip:init', (_event, data: unknown) => callback(data)),
  onImage: (callback: (data: unknown) => void) => {
    ipcRenderer.on('snip:image', (_event, data: unknown) => callback(data))
    ipcRenderer.send('snip:ready')
  },
  // rect：「钉在桌面」时选区在屏幕上的位置（CSS 像素），钉好的图摆回原处
  finish: (action: string, png: Uint8Array, rect?: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.send('snip:finish', action, png, rect ? { x: Number(rect.x), y: Number(rect.y), width: Number(rect.width), height: Number(rect.height) } : null),
  cancel: () => ipcRenderer.send('snip:cancel'),
  // 窗口里面的各块（比整个窗口晚到，约 0.5–1 秒）
  onWindows: (callback: (list: unknown) => void) => ipcRenderer.on('snip:windows', (_event, list: unknown) => callback(list)),
})
