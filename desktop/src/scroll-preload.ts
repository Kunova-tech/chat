import { contextBridge, ipcRenderer } from 'electron'

// 长截图时选区旁边的面板：收到选区位置和拼接进度，能完成（复制 / 发到聊天 / 保存）、取消，
// 告诉外壳鼠标是不是在面板上（在上面时面板能点，不在时鼠标、滚轮穿过去给下面的程序）。
contextBridge.exposeInMainWorld('scrollShot', {
  onInit: (callback: (data: unknown) => void) => {
    ipcRenderer.on('scroll:init', (_event, data: unknown) => callback(data))
  },
  onUpdate: (callback: (data: unknown) => void) => {
    ipcRenderer.on('scroll:update', (_event, data: unknown) => callback(data))
  },
  panel: (over: boolean) => ipcRenderer.send('scroll:panel', over === true),
  finish: (action: string) => ipcRenderer.send('scroll:finish', String(action)),
  cancel: () => ipcRenderer.send('scroll:cancel'),
  // 自动滚：暂停 / 继续
  auto: (on: boolean) => ipcRenderer.send('scroll:auto', on === true),
})
