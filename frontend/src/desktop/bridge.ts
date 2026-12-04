// 桌面版外壳提供的接口（desktop/src/preload.ts，两边一起改）。在浏览器里打开时为 undefined，调用前先判断。

export interface DesktopNotice {
  title: string
  body: string
  /** 点通知后跳去的站内路径 */
  url?: string
  /** @我 的消息：任务栏图标会闪 */
  mention?: boolean
}

export interface ChatDesktopBridge {
  /** 任务栏角标和托盘提示里的未读数 */
  setUnreadCount(count: number): void
  notify(notice: DesktopNotice): void
  /** 点了系统通知时外壳让网页跳转。返回取消监听的函数 */
  onNavigate(callback: (url: string) => void): () => void
  getAutostart(): Promise<boolean>
  setAutostart(enabled: boolean): Promise<boolean>
  getInfo(): Promise<{ version: string; packaged: boolean } | null>
}

declare global {
  interface Window {
    chatDesktop?: ChatDesktopBridge
  }
}

export const desktop: ChatDesktopBridge | undefined = typeof window !== 'undefined' ? window.chatDesktop : undefined
export const isDesktopApp = desktop !== undefined
