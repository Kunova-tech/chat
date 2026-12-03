import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, shell, Tray } from 'electron'
import { autoUpdater } from 'electron-updater'
import fs from 'node:fs'
import path from 'node:path'
import { inviteUrlFromDeepLink, isAppUrl, isSafeExternalUrl, sanitizeCount } from './links'

// 正式版加载线上网页版；开发时加载本机 Vite（npm run dev）。可用 CHAT_APP_URL 覆盖。
// TODO: 买好域名后把 chat.example.com 换成正式域名（package.json 的 publish.url 也要改）。
const APP_URL = process.env.CHAT_APP_URL ?? (app.isPackaged ? 'https://chat.example.com' : 'http://localhost:5173')
const HIDDEN_FLAG = '--hidden' // 开机自启时带上，启动后直接待在托盘
const ASSETS = path.join(__dirname, '..', 'assets')

let win: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false

// 只允许开一个：再次打开时唤出已有窗口
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    handleDeepLink(argv.find((a) => a.startsWith('chatapp://')))
    showWindow()
  })
  app.whenReady().then(start)
}

function start() {
  app.setAppUserModelId('app.chat.desktop') // Windows 通知需要
  app.setAsDefaultProtocolClient('chatapp')
  enableAutostartOnFirstRun()
  createWindow()
  createTray()
  registerIpc()
  handleDeepLink(process.argv.find((a) => a.startsWith('chatapp://')))
  if (app.isPackaged) void autoUpdater.checkForUpdatesAndNotify()
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    show: false,
    icon: path.join(ASSETS, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // 隐藏到托盘时也保持 WebSocket 连接和定时器
    },
  })

  // 只允许在窗口里打开自己的网页；外部链接交给系统浏览器
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url, APP_URL)) {
      event.preventDefault()
      if (isSafeExternalUrl(url)) void shell.openExternal(url)
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  // 断网或服务器挂了：显示本地离线页，30 秒后重试
  win.webContents.on('did-fail-load', (_event, _code, _desc, url, isMainFrame) => {
    if (!isMainFrame || !isAppUrl(url, APP_URL)) return
    void win?.loadFile(path.join(ASSETS, 'offline.html'))
    setTimeout(() => void win?.loadURL(APP_URL), 30_000)
  })

  // 点关闭只是隐藏到托盘；真正退出要从托盘菜单选「退出」
  win.on('close', (event) => {
    if (!quitting) {
      event.preventDefault()
      win?.hide()
    }
  })

  win.once('ready-to-show', () => {
    if (!process.argv.includes(HIDDEN_FLAG)) win?.show()
  })

  void win.loadURL(APP_URL)
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(ASSETS, 'tray.png')))
  tray.setToolTip('Chat')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开 Chat', click: showWindow },
      { type: 'separator' },
      { label: '退出', click: () => { quitting = true; app.quit() } },
    ]),
  )
  tray.on('click', showWindow)
}

function showWindow() {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function handleDeepLink(link: string | undefined) {
  if (!link || !win) return
  const target = inviteUrlFromDeepLink(link, APP_URL)
  if (target) void win.loadURL(target)
}

// 第一次运行时默认开启开机自启（只在安装版里，开发时不往系统里写启动项）
function enableAutostartOnFirstRun() {
  if (!app.isPackaged) return
  const marker = path.join(app.getPath('userData'), '.autostart-initialized')
  if (fs.existsSync(marker)) return
  setAutostart(true)
  fs.writeFileSync(marker, new Date().toISOString())
}

function setAutostart(enabled: boolean) {
  app.setLoginItemSettings({ openAtLogin: enabled, args: [HIDDEN_FLAG] })
}

function registerIpc() {
  ipcMain.on('unread:set', (event, value: unknown) => {
    if (!isFromApp(event.senderFrame?.url)) return
    const count = sanitizeCount(value)
    tray?.setToolTip(count > 0 ? `Chat：${count} 条未读` : 'Chat')
    app.setBadgeCount(count)
  })

  ipcMain.on('notify', (event, payload: { title?: unknown; body?: unknown; mention?: unknown }) => {
    if (!isFromApp(event.senderFrame?.url) || !Notification.isSupported()) return
    const title = String(payload?.title ?? '').slice(0, 120)
    const body = String(payload?.body ?? '').slice(0, 300)
    const notification = new Notification({ title, body, icon: path.join(ASSETS, 'icon.png') })
    notification.on('click', showWindow)
    notification.show()
    if (payload?.mention === true && win && !win.isFocused()) win.flashFrame(true)
  })

  ipcMain.handle('autostart:get', (event) =>
    isFromApp(event.senderFrame?.url) ? app.getLoginItemSettings({ args: [HIDDEN_FLAG] }).openAtLogin : false,
  )
  ipcMain.handle('autostart:set', (event, enabled: unknown) => {
    if (!isFromApp(event.senderFrame?.url) || typeof enabled !== 'boolean') return false
    if (app.isPackaged) setAutostart(enabled)
    return enabled
  })
}

// 只接受来自自己网页的 IPC 消息
function isFromApp(url: string | undefined): boolean {
  return url !== undefined && isAppUrl(url, APP_URL)
}

app.on('before-quit', () => {
  quitting = true
})
