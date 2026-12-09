import { contextBridge, ipcRenderer } from 'electron'

// 钉在桌面的截图窗口：收到图片，能拖动、缩放、弹右键菜单、关掉，别的都不能做。
contextBridge.exposeInMainWorld('pin', {
  onImage: (callback: (png: Uint8Array) => void) => {
    ipcRenderer.on('pin:image', (_event, png: unknown) => {
      if (png instanceof Uint8Array) callback(png)
    })
  },
  dragStart: () => ipcRenderer.send('pin:drag-start'),
  drag: (dx: number, dy: number) => ipcRenderer.send('pin:drag', Number(dx), Number(dy)),
  zoom: (scale: number) => ipcRenderer.send('pin:zoom', Number(scale)),
  menu: () => ipcRenderer.send('pin:menu'),
  close: () => ipcRenderer.send('pin:close'),
})
