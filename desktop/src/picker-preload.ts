import { contextBridge, ipcRenderer } from 'electron'

// 「选择要共享的内容」小窗口只能做三件事：收到列表、选一个、取消。
contextBridge.exposeInMainWorld('picker', {
  onSources: (callback: (data: unknown) => void) => {
    ipcRenderer.once('picker:sources', (_event, data: unknown) => callback(data))
    ipcRenderer.send('picker:ready')
  },
  pick: (id: string) => ipcRenderer.send('picker:pick', id),
  cancel: () => ipcRenderer.send('picker:pick', null),
})
