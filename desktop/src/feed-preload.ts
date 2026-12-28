import { contextBridge, ipcRenderer } from 'electron'

// 截图用的取屏窗口（看不见）：外壳要截图时告诉它是哪块屏，它现开画面、交回一帧、马上关掉。
contextBridge.exposeInMainWorld('feed', {
  onGrab: (callback: (request: unknown) => void) => ipcRenderer.on('feed:grab', (_event, request: unknown) => callback(request)),
  ready: () => ipcRenderer.send('feed:ready'),
  frame: (request: number, width: number, height: number, data: Uint8Array) =>
    ipcRenderer.send('feed:frame', Number(request), Number(width), Number(height), data instanceof Uint8Array ? data : null),
})
