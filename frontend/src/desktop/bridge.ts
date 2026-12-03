// 桌面版外壳提供的接口（desktop/src/preload.ts）。在浏览器里打开时为 undefined，调用前先判断。

export interface ChatDesktopBridge {
  setUnreadCount(count: number): void
  notify(title: string, body: string, mention: boolean): void
  getAutostart(): Promise<boolean>
  setAutostart(enabled: boolean): Promise<boolean>
}

declare global {
  interface Window {
    chatDesktop?: ChatDesktopBridge
  }
}

export const desktop: ChatDesktopBridge | undefined = typeof window !== 'undefined' ? window.chatDesktop : undefined
export const isDesktopApp = desktop !== undefined
