import { contextBridge, ipcRenderer } from 'electron'

// 截图时盖满整块屏的框选窗口只能做三件事：收到截好的整屏画面、交回框好标好的图（发到聊天 / 完成 / 保存）、取消。
contextBridge.exposeInMainWorld('snip', {
  onImage: (callback: (data: unknown) => void) => {
    ipcRenderer.on('snip:image', (_event, data: unknown) => callback(data))
    ipcRenderer.send('snip:ready')
  },
  finish: (action: string, png: Uint8Array) => ipcRenderer.send('snip:finish', action, png),
  cancel: () => ipcRenderer.send('snip:cancel'),
})
