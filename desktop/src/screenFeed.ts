// 截图快速出画面：Electron 的 desktopCapturer.getSources 每次现截一整块屏要约 1 秒（刚启动后第一次 3 秒多），
// 按 Alt+A 要等它，比微信慢。这里留一个看不见的窗口，按快捷键时用 getUserMedia 现开那块屏的画面，拿到第一帧就关掉（约 0.12 秒）。
// 0.6.0 及更早是一直开着画面、按键时取最新一帧（约 0.05 秒），可是一直开着要多占约 100 MB 内存（降到每秒 1 帧也一样），2026-12-28 改掉。
// 画面只在内存里，不存、不发到任何地方；截图快捷键关掉时窗口也关掉。拿不到（还没准备好、出错）就还用 desktopCapturer。
import { BrowserWindow, desktopCapturer, ipcMain, screen, type IpcMainEvent } from 'electron'
import path from 'node:path'
import { capturePixels, sourceForDisplay } from './snip'

/** 一张整屏画面：rgba 为 true 时是 RGBA（取屏窗口），否则是 Windows 的 BGRA（desktopCapturer） */
export interface Shot {
  width: number
  height: number
  data: Uint8Array
  rgba: boolean
}

/** 截完闲这么久就换一个新的取屏窗口：每张整屏约 16 MB，网页自己不一定什么时候才还，连截几张会多占近 100 MB */
const RENEW_AFTER_MS = 10_000
/** 窗口正在换新的时候按了截图：最多等它这么久（一般 0.2 秒左右），再不行用 desktopCapturer */
const READY_WAIT_MS = 600

export class ScreenFeed {
  private win: BrowserWindow | null = null
  private pageReady = false
  private onReady: (() => void)[] = []
  private renewTimer: NodeJS.Timeout | null = null
  /** 每块屏（display.id）在 getUserMedia 里叫什么。问一次要一会儿，所以先问好记着 */
  private sources = new Map<number, string>()
  private waiting = new Map<number, (shot: Shot | null) => void>()
  private nextRequest = 1
  private refreshTimer: NodeJS.Timeout | null = null
  private listening = false

  constructor(
    private readonly assets: string,
    private readonly debug: (...args: unknown[]) => void,
  ) {}

  start() {
    if (this.win || process.platform !== 'win32') return
    this.listen()
    this.open()
    void this.refreshSources()
  }

  private open() {
    const win = new BrowserWindow({
      show: false,
      width: 100,
      height: 100,
      skipTaskbar: true,
      webPreferences: {
        preload: path.join(__dirname, 'feed-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        // 藏着也要马上干活
        backgroundThrottling: false,
        // 单独的会话：聊天室网页那边的权限规则（不给网页摄像头、屏幕）不管它，它也碰不到网页的 Cookie
        partition: 'chat-screen-feed',
      },
    })
    this.win = win
    this.pageReady = false
    win.on('closed', () => {
      if (this.win === win) this.win = null
    })
    // 页面崩了：关掉重开，不然之后每次都要等到超时
    win.webContents.on('render-process-gone', () => {
      if (this.win !== win) return
      this.debug('screen feed: page gone')
      this.close()
      this.open()
    })
    void win.loadFile(path.join(this.assets, 'feed.html'))
  }

  stop() {
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    this.refreshTimer = null
    this.sources.clear()
    this.close()
  }

  private close() {
    if (this.renewTimer) clearTimeout(this.renewTimer)
    this.renewTimer = null
    const win = this.win
    this.win = null
    this.pageReady = false
    for (const wake of this.onReady.splice(0)) wake()
    for (const resolve of this.waiting.values()) resolve(null)
    this.waiting.clear()
    if (win && !win.isDestroyed()) win.destroy()
  }

  /**
   * 现在截这块屏；还没准备好、超时就是 null（用 desktopCapturer）。
   * after（Date.now() 的毫秒）：这个时刻以后才开始截（刚关掉的截图窗口可能还在屏幕上）
   */
  async grab(display: Electron.Display, after = 0, timeout = 1000): Promise<Shot | null> {
    const early = after - Date.now()
    if (early > 0) await new Promise((resolve) => setTimeout(resolve, early))
    if (this.win && !this.pageReady) await this.ready()
    const win = this.win
    const source = this.sources.get(display.id)
    if (!win || win.isDestroyed() || !this.pageReady || !source) return null
    this.scheduleRenew()
    const request = this.nextRequest++
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(request)
        this.debug('screen feed: timeout')
        resolve(null)
      }, timeout)
      this.waiting.set(request, (shot) => {
        clearTimeout(timer)
        resolve(shot)
      })
      win.webContents.send('feed:grab', { request, source, ...capturePixels(display) })
    })
  }

  private ready(): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, READY_WAIT_MS)
      this.onReady.push(() => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  private scheduleRenew() {
    if (this.renewTimer) clearTimeout(this.renewTimer)
    this.renewTimer = setTimeout(() => {
      this.close()
      this.open()
    }, RENEW_AFTER_MS)
  }

  private mine(event: IpcMainEvent): boolean {
    return this.win !== null && !this.win.isDestroyed() && event.sender === this.win.webContents
  }

  private listen() {
    if (this.listening) return
    this.listening = true
    ipcMain.on('feed:ready', (event) => {
      if (!this.mine(event)) return
      this.pageReady = true
      for (const wake of this.onReady.splice(0)) wake()
    })
    ipcMain.on('feed:frame', (event, request: unknown, width: unknown, height: unknown, data: unknown) => {
      if (!this.mine(event) || typeof request !== 'number') return
      const resolve = this.waiting.get(request)
      if (!resolve) return
      this.waiting.delete(request)
      const ok =
        typeof width === 'number' && typeof height === 'number' && width > 0 && data instanceof Uint8Array && data.length === width * height * 4
      if (!ok) this.debug('screen feed: no frame')
      resolve(ok ? { width, height, data, rgba: true } : null)
    })
    // 屏幕换了（接上、拔掉、改分辨率或缩放）：名字可能变了，重新问
    const refresh = () => this.scheduleRefresh(500)
    screen.on('display-added', refresh)
    screen.on('display-removed', refresh)
    screen.on('display-metrics-changed', refresh)
  }

  private scheduleRefresh(delay: number) {
    if (!this.win || this.refreshTimer) return
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null
      void this.refreshSources()
    }, delay)
  }

  private async refreshSources() {
    this.sources.clear()
    try {
      // 只要每块屏的名字，缩略图要最小的
      const found = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
      if (!this.win) return
      screen.getAllDisplays().forEach((display, index) => {
        const source = sourceForDisplay(found, display, index)
        if (source) this.sources.set(display.id, source.id)
      })
    } catch {
      this.debug('screen feed: no sources')
      this.scheduleRefresh(3000)
    }
  }
}
