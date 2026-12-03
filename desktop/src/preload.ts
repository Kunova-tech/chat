import { contextBridge, ipcRenderer } from 'electron'

// 网页只能通过这几个接口和桌面外壳交流（ADR-013）。不要在这里暴露 ipcRenderer 本身。
contextBridge.exposeInMainWorld('chatDesktop', {
  setUnreadCount: (count: number) => ipcRenderer.send('unread:set', count),
  notify: (title: string, body: string, mention: boolean) => ipcRenderer.send('notify', { title, body, mention }),
  getAutostart: (): Promise<boolean> => ipcRenderer.invoke('autostart:get'),
  setAutostart: (enabled: boolean): Promise<boolean> => ipcRenderer.invoke('autostart:set', enabled),
})
