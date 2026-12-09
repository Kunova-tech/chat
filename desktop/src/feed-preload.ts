import { contextBridge, ipcRenderer } from 'electron'

// 截图用的屏幕画面窗口（看不见）：外壳告诉它开哪几块屏的画面，要截图时把最新一帧交回去。
contextBridge.exposeInMainWorld('feed', {
  onOpen: (callback: (streams: unknown) => void) => ipcRenderer.on('feed:open', (_event, streams: unknown) => callback(streams)),
  onGrab: (callback: (request: unknown) => void) => ipcRenderer.on('feed:grab', (_event, request: unknown) => callback(request)),
  live: (key: number, ok: boolean) => ipcRenderer.send('feed:live', Number(key), ok === true),
  frame: (request: number, width: number, height: number, data: Uint8Array) =>
    ipcRenderer.send('feed:frame', Number(request), Number(width), Number(height), data instanceof Uint8Array ? data : null),
})
