import { contextBridge, ipcRenderer } from 'electron'

// 「提取文字」的窗口：收到图片和识别结果，能复制文字、关掉窗口，别的都不能做。
contextBridge.exposeInMainWorld('ocr', {
  onState: (callback: (state: unknown) => void) => {
    ipcRenderer.on('ocr:state', (_event, state: unknown) => callback(state))
  },
  copy: (text: string) => ipcRenderer.send('ocr:copy', String(text)),
  close: () => ipcRenderer.send('ocr:close'),
})
