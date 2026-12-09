// 截图快速出画面：Electron 的 desktopCapturer.getSources 每次现截一整块屏要 0.5–1 秒（刚启动后第一次 3 秒多），
// 按 Alt+A 要等它，比微信慢。这里在一个看不见的窗口里一直开着每块屏的画面（getUserMedia，最多每秒 5 帧，
// 屏幕不变时 Windows 也不送新帧，空闲时几乎不占 CPU），按快捷键时直接取最新的一帧（约 30 毫秒）。
// 画面只在内存里，不存、不发到任何地方；截图快捷键关掉时整个停掉。拿不到（还没开好、出错）就还用 desktopCapturer。
import { BrowserWindow, desktopCapturer, ipcMain, powerMonitor, screen, type IpcMainEvent } from 'electron'
import path from 'node:path'
import { capturePixels, sourceForDisplay } from './snip'

/** 一张整屏画面：rgba 为 true 时是 RGBA（取自 canvas），否则是 Windows 的 BGRA（desktopCapturer） */
export interface Shot {
  width: number
  height: number
  data: Uint8Array
  rgba: boolean
}

export class ScreenFeed {
  private win: BrowserWindow | null = null
  /** 已经在出画面的屏（display.id） */
  private live = new Set<number>()
  private waiting = new Map<number, (shot: Shot | null) => void>()
  private nextRequest = 1
  private restartTimer: NodeJS.Timeout | null = null
  private listening = false

  constructor(
    private readonly assets: string,
    private readonly debug: (...args: unknown[]) => void,
  ) {}

  get running(): boolean {
    return this.win !== null
  }

  start() {
    if (this.win || process.platform !== 'win32') return
    this.listen()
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
        // 藏着也要一直出画面
        backgroundThrottling: false,
        // 单独的会话：聊天室网页那边的权限规则（不给网页摄像头、屏幕）不管它，它也碰不到网页的 Cookie
        partition: 'chat-screen-feed',
      },
    })
    this.win = win
    win.on('closed', () => {
      if (this.win === win) this.win = null
      this.live.clear()
    })
    win.webContents.once('did-finish-load', () => void this.openStreams())
    void win.loadFile(path.join(this.assets, 'feed.html'))
  }

  stop() {
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = null
    const win = this.win
    this.win = null
    this.live.clear()
    for (const resolve of this.waiting.values()) resolve(null)
    this.waiting.clear()
    if (win && !win.isDestroyed()) win.destroy()
  }

  /**
   * 这块屏现在的画面；还没开好、超时就是 null（用 desktopCapturer）。
   * after（Date.now() 的毫秒）：要这个时刻以后才来的一帧（刚关掉的截图窗口还在之前的画面里）
   */
  grab(display: Electron.Display, after = 0, timeout = 500): Promise<Shot | null> {
    const win = this.win
    if (!win || win.isDestroyed() || !this.live.has(display.id)) return Promise.resolve(null)
    const request = this.nextRequest++
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(request)
        resolve(null)
      }, timeout)
      this.waiting.set(request, (shot) => {
        clearTimeout(timer)
        resolve(shot)
      })
      win.webContents.send('feed:grab', { request, key: display.id, after })
    })
  }

  private mine(event: IpcMainEvent): boolean {
    return this.win !== null && !this.win.isDestroyed() && event.sender === this.win.webContents
  }

  private listen() {
    if (this.listening) return
    this.listening = true
    ipcMain.on('feed:live', (event, key: unknown, ok: unknown) => {
      if (!this.mine(event) || typeof key !== 'number') return
      if (ok === true) this.live.add(key)
      else {
        this.live.delete(key)
        this.debug('screen feed: stream stopped', key)
        // 锁屏、休眠、换显卡驱动时画面会断：过一会儿重开
        this.scheduleRestart()
      }
    })
    ipcMain.on('feed:frame', (event, request: unknown, width: unknown, height: unknown, data: unknown) => {
      if (!this.mine(event) || typeof request !== 'number') return
      const resolve = this.waiting.get(request)
      if (!resolve) return
      this.waiting.delete(request)
      const ok = typeof width === 'number' && typeof height === 'number' && data instanceof Uint8Array && data.length === width * height * 4
      resolve(ok ? { width: width as number, height: height as number, data: data as Uint8Array, rgba: true } : null)
    })
    // 屏幕换了（接上、拔掉、改分辨率或缩放）、从休眠回来、解锁：重开
    const restart = () => this.scheduleRestart(500)
    screen.on('display-added', restart)
    screen.on('display-removed', restart)
    screen.on('display-metrics-changed', restart)
    powerMonitor.on('resume', restart)
    powerMonitor.on('unlock-screen', restart)
  }

  private scheduleRestart(delay = 3000) {
    if (!this.win || this.restartTimer) return
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      void this.openStreams()
    }, delay)
  }

  private async openStreams() {
    const win = this.win
    if (!win || win.isDestroyed()) return
    this.live.clear()
    try {
      // 只要每块屏的 id，缩略图要最小的
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
      const displays = screen.getAllDisplays()
      const streams = displays.flatMap((display, index) => {
        const source = sourceForDisplay(sources, display, index)
        return source ? [{ key: display.id, id: source.id, ...capturePixels(display) }] : []
      })
      if (!win.isDestroyed()) win.webContents.send('feed:open', streams)
    } catch {
      this.debug('screen feed: no sources')
      this.scheduleRestart()
    }
  }
}
