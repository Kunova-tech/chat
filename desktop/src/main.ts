import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  desktopCapturer,
  dialog,
  type DesktopCapturerSource,
  type DownloadItem,
  globalShortcut,
  type IpcMainEvent,
  ipcMain,
  Menu,
  nativeImage,
  net,
  Notification,
  powerMonitor,
  nativeTheme,
  screen,
  session,
  shell,
  systemPreferences,
  Tray,
  type MenuItemConstructorOptions,
} from 'electron'
import { autoUpdater } from 'electron-updater'
import { isGoodMoment, parseAttempt, windowAfterInstall, type InstallAttempt } from './autoInstall'
import { autostartArgs, HIDDEN_FLAG, wantsAutostart, wantsBackground } from './autostart'
import { clipboardShot } from './clipboardImage'
import { createLockTracker } from './idle'
import { randomUUID } from 'node:crypto'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { systemAllowsMedia } from './mediaAccess'
import { orderSources, pickedSource } from './picker'
import { AutoScroll } from './autoscroll'
import { ScreenFeed, type Shot } from './screenFeed'
import { WindowHelper } from './windowHelper'
import { Stitcher } from './stitch'
import {
  capturePixels,
  isPngBytes,
  MAX_SHOT_BYTES,
  parsePinRect,
  parseHexColor,
  parseSnipAction,
  parseWindowList,
  parseSnipShortcut,
  shortcutLabel,
  snipFileName,
  snipShortcuts,
  snipLang,
  sourceForDisplay,
  toAccelerator,
  windowsOnDisplay,
  type Rect,
  type SnipLang,
  type SnipShortcut,
} from './snip'
import {
  inviteUrlFromDeepLink,
  isAppUrl,
  isBadgeDataUrl,
  isFileWindowUrl,
  isNoticeIconDataUrl,
  isPermissionAllowed,
  isSafeExternalUrl,
  nextWindowBounds,
  resolveAppUrl,
  safeAppPath,
  sanitizeCount,
  titleBarColors,
  unreadLabel,
} from './links'
import { isNoticeKey, NoticeBook } from './notices'
import { PendingPaths, savePathFor } from './downloads'
import { DownloadBook, isOwner, sitePath } from './downloadBook'
import { CHROMIUM_SWITCHES, newPids, parseUnthrottled } from './power'
import { isNewerVersion, macDownloadUrl, macManifestUrl, parseMacManifest, type MacRelease } from './macUpdate'

// 网页版地址：打包时用 `npm run dist -- -c.extraMetadata.chatAppUrl=https://你的域名` 写进 package.json；
// 开发时加载本机 Vite。CHAT_APP_URL 环境变量可以临时覆盖（比如连 staging）。
const pkg = require('../package.json') as { chatAppUrl?: string }
const APP_URL = resolveAppUrl(process.env.CHAT_APP_URL, pkg.chatAppUrl, app.isPackaged)
// 每个会话现在挂在通知中心里的那条系统通知（notices.ts）
const notices = new NoticeBook<Notification>()
const ASSETS = path.join(__dirname, '..', 'assets')
const APP_ID = 'app.chat.desktop' // 和 package.json 的 build.appId 一样
const UPDATE_EVERY_MS = 4 * 60 * 60 * 1000
/**
 * Mac 版（ADR-0033）：没有苹果开发者账号，App 只有 ad-hoc 签名。和 Windows 不一样的地方：菜单栏图标代替托盘、Dock 上的数字角标、
 * 系统的应用菜单（复制粘贴的快捷键靠它）、关掉窗口留在 Dock 里（点 Dock 图标再打开）、不能自动更新（只提示去下载）。
 * 截图（ADR-0034）：Windows 靠 native/ 里的 windows.exe、ocr.exe，Mac 靠 native/mac/snap.swift 编的 chat-snap
 * （截屏、找窗口、浏览器网页那一块、提取文字），框选、标注的页面两边一样
 */
const IS_MAC = process.platform === 'darwin'
const SNIP_SUPPORTED = process.platform === 'win32' || IS_MAC
/** 找窗口（截图快捷键开着时一直开着）的小程序：Windows 是 windows.exe，Mac 是 chat-snap（也管截屏、提取文字） */
const SNAP_HELPER = IS_MAC ? 'chat-snap' : 'windows'
/** CHAT_DESKTOP_DEBUG=1 时在终端打印外壳收到的事件（只有类型和数字，不打印消息内容，ADR-0011） */
const debug = (...args: unknown[]) => {
  if (process.env.CHAT_DESKTOP_DEBUG === '1') console.log('[desktop]', ...args)
}

let win: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
let unread = 0
/** Windows 版：已经下载好、等重启的新版本号；没有是 null */
let readyVersion: string | null = null
/** 判断现在能不能自己装新版本（autoInstall.ts）：打开以后有没有人用过、窗口什么时候开始看不见的 */
const startedAt = Date.now()
let used = false
let hiddenSince: number | null = null
/** Mac 版：服务器上有更新的版本（菜单栏菜单里多一项「下载新版本」） */
let macRelease: MacRelease | null = null
let retryTimer: NodeJS.Timeout | undefined

/** 外壳自己的几句话：跟系统语言走（网页里的语言由网页自己管） */
const zh = () => app.getLocale().toLowerCase().startsWith('zh')
const text = {
  downloaded: () => (zh() ? '已保存到「下载」文件夹' : 'Saved to Downloads'),
  downloadedBody: (name: string) => (zh() ? `${name}，点这里打开文件夹` : `${name}. Click to show it in the folder.`),
  downloadFailed: () => (zh() ? '没能下载' : "Couldn't download"),
  open: () => (zh() ? '打开 Chat' : 'Open Chat'),
  autostart: () => (IS_MAC ? (zh() ? '登录时自动打开' : 'Open at login') : zh() ? '开机自动启动' : 'Start when Windows starts'),
  background: () => (zh() ? '开机时在后台运行' : 'Start in the background'),
  restart: () => (zh() ? '重启并更新' : 'Restart to update'),
  quit: () => (zh() ? '退出' : 'Quit'),
  updated: () => (zh() ? '新版本已下载' : 'Update downloaded'),
  updatedBody: () => (zh() ? '电脑空闲时会自动装好，也可以在托盘菜单里「重启并更新」。' : 'It installs by itself when the computer is idle, or choose “Restart to update” in the tray menu.'),
  macUpdate: (version: string) => (zh() ? `下载新版本 ${version}…` : `Download version ${version}…`),
  macUpdateTitle: () => (zh() ? 'Chat 有新版本' : 'A new version of Chat is available'),
  macUpdateBody: (version: string) =>
    zh()
      ? `点这里下载 ${version}，打开后把 Chat 拖进「应用程序」替换旧的。装好后截图可能要重新在「屏幕录制」里打开 Chat。`
      : `Click to download ${version}, then drag Chat into Applications to replace the old one. Afterwards you may need to turn Chat on again under Screen Recording for screenshots.`,
  moveTitle: () => (zh() ? '把 Chat 移到「应用程序」文件夹？' : 'Move Chat to the Applications folder?'),
  moveBody: () =>
    zh()
      ? '现在 Chat 是从下载的磁盘映像里打开的。移到「应用程序」里，以后从启动台、访达打开，登录时自动打开也才找得到它。'
      : 'Chat is running from the downloaded disk image. Move it to Applications so you can open it from Launchpad and Finder, and so it can open at login.',
  move: () => (zh() ? '移过去' : 'Move'),
  notNow: () => (zh() ? '先不' : 'Not now'),
  pickerTitle: () => (zh() ? '选择要共享的内容' : 'Choose what to share'),
  entireScreen: () => (zh() ? '整个屏幕' : 'Entire screen'),
  cancel: () => (zh() ? '取消' : 'Cancel'),
  share: () => (zh() ? '共享' : 'Share'),
  cut: () => (zh() ? '剪切' : 'Cut'),
  copy: () => (zh() ? '复制' : 'Copy'),
  paste: () => (zh() ? '粘贴' : 'Paste'),
  selectAll: () => (zh() ? '全选' : 'Select all'),
  copyLink: () => (zh() ? '复制链接' : 'Copy link'),
  copyImage: () => (zh() ? '复制图片' : 'Copy image'),
  snip: () => (zh() ? '截图' : 'Screenshot'),
  snipShortcutTaken: () => (zh() ? '截图快捷键被别的软件占用了' : 'Screenshot shortcut is taken'),
  screenTitle: () => (zh() ? '截图要先打开「屏幕录制」权限' : 'Screenshots need Screen Recording permission'),
  screenBody: () =>
    zh()
      ? '在「系统设置 → 隐私与安全性 → 屏幕录制」里打开 Chat，系统会让 Chat 退出并重新打开，之后再按截图快捷键。\n\n' +
        '列表里已经有 Chat 却还是不行（装了新版本以后常会这样）：选中它点「−」删掉，再点「+」把「应用程序」里的 Chat 加进来。'
      : 'Turn on Chat under System Settings → Privacy & Security → Screen Recording. macOS will quit and reopen Chat; then press the screenshot shortcut again.\n\n' +
        'If Chat is already in the list but it still doesn’t work (common after installing a new version), select it and click “−”, then click “+” and add Chat from Applications again.',
  openSettings: () => (zh() ? '打开系统设置' : 'Open System Settings'),
  snipShortcutTakenBody: (key: string) =>
    zh() ? `${key} 已经被别的程序用了。可以在 Chat 的「个人资料 → 通知」里换一个。` : `${key} is used by another app. Pick another one in Chat under Profile → Notifications.`,
  stillRunning: () => (zh() ? 'Chat 还在后台运行' : 'Chat is still running'),
  stillRunningBody: () =>
    zh()
      ? '关掉窗口也能收到消息通知。点这里的图标打开，右键选「退出」才会完全关掉。'
      : 'You still get message notifications. Click this icon to open Chat, or right-click and choose Quit to close it.',
}

// 开发版的数据放另一个文件夹：和安装版共用的话，安装版开着时开发版拿不到下面的「只开一个」锁，一启动就退出；
// 两边的登录、开机启动记录也会互相串
if (!app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'chat-desktop-dev'))

// 节能模式下也要收得到消息通知：Chromium 自己的后台降速关掉（要在 app ready 之前加），Windows 的降速在 start() 里关（power.ts）
for (const [name, value] of CHROMIUM_SWITCHES) app.commandLine.appendSwitch(name, value)

// Mac 上点 chatapp:// 链接不走命令行参数，走 open-url（可能在窗口建好之前就来，先记着）
let pendingDeepLink: string | undefined
app.on('open-url', (event, url) => {
  event.preventDefault()
  if (win) {
    handleDeepLink(url)
    showWindow()
  } else pendingDeepLink = url
})

// 只允许开一个：再次打开时唤出已有窗口
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    handleDeepLink(argv.find((a) => a.startsWith('chatapp://')))
    showWindow()
  })
  void app.whenReady().then(start)
}

function start() {
  // Windows 按这个 id 找开始菜单快捷方式，任务栏图标、右键菜单的名字、通知都用那个快捷方式的。安装版的快捷方式由安装程序建。
  // 开发时必须用另一个 id：Electron 发通知时会自己建一个指向 electron.exe 的快捷方式，用了正式 id 的话，
  // 装好的 Chat 在这台电脑上也会显示成 Electron
  if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? APP_ID : `${APP_ID}.dev`)
  if (IS_MAC) {
    // 点 Dock 图标：窗口关掉（藏起来）了就再打开
    app.on('activate', showWindow)
    offerMoveToApplications()
  }
  // 开发时不注册：那样注册的是 electron.exe，装了正式版以后会抢走链接
  if (app.isPackaged) app.setAsDefaultProtocolClient('chatapp')
  lockDownPermissions()
  saveDownloadsDirectly()
  syncAutostart()
  wakeClipboardNotices()
  createWindow()
  createTray()
  registerIpc()
  registerDownloads()
  if (SNIP_SUPPORTED) registerSnip()
  handleDeepLink(pendingDeepLink ?? process.argv.find((a) => a.startsWith('chatapp://')))
  startAutoUpdate()
  keepUnthrottled()
}

/**
 * 网页靠「剪贴板变了」（clipboardchange）知道刚截了图。Electron 要等外壳自己碰过一次剪贴板才开始发这个通知：
 * 不碰的话网页里接口在，但一次都不来（45.6 实测）。只问有没有图，不读内容，所以 Mac 也不会弹窗问能不能粘贴
 */
function wakeClipboardNotices() {
  void clipboard.has('image/png').catch(() => undefined)
}

/**
 * Mac：从下载的 dmg 里直接打开的（或者被系统「隔离」到临时位置运行的），问一次要不要移到「应用程序」。
 * 不移也能用，只是登录时自动打开会指向 dmg 里的路径，弹出 dmg 后就找不到了，所以不在应用程序里时不写登录项
 */
function offerMoveToApplications() {
  if (!app.isPackaged || app.isInApplicationsFolder()) return
  const choice = dialog.showMessageBoxSync({
    type: 'question',
    message: text.moveTitle(),
    detail: text.moveBody(),
    buttons: [text.move(), text.notNow()],
    defaultId: 0,
    cancelId: 1,
  })
  if (choice !== 0) return
  try {
    // 移好了会自己从新位置重新打开
    app.moveToApplicationsFolder()
  } catch (error) {
    debug('move to Applications failed', error instanceof Error ? error.message : 'unknown')
  }
}

/**
 * 告诉 Windows 别给 Chat 的进程降速（native/power.cs）：开着节能模式、窗口关到托盘时，Windows 会把后台程序放进效率模式，
 * 收消息的连接慢下来、断掉，消息通知就弹不出来。网页、网络服务这些进程可能重开，每分钟看一次有没有新的进程号。
 * 没有 power.exe（不是 Windows、编译失败）就什么都不做
 */
function keepUnthrottled() {
  if (process.platform !== 'win32') return
  const exe = helperExe('power')
  if (!fs.existsSync(exe)) return
  const done = new Set<number>()
  let running = false
  const run = () => {
    if (running) return
    const pids = newPids(app.getAppMetrics().map((m) => m.pid), done)
    if (pids.length === 0) return
    running = true
    execFile(exe, pids.map(String), { timeout: 5000, windowsHide: true }, (error, stdout) => {
      running = false
      // 设不成的（进程已经没了、老版本 Windows）也记着，不用一直重试
      for (const pid of pids) done.add(pid)
      debug('unthrottled', error ? 'error' : parseUnthrottled(String(stdout)).length, 'of', pids.length)
    })
  }
  // 网页刚开始加载时网络、GPU 进程可能还没起来，过一会儿再看一次
  run()
  setTimeout(run, 10_000)
  setInterval(run, 60_000)
  app.on('child-process-gone', () => setTimeout(run, 5_000))
  win?.webContents.on('render-process-gone', () => setTimeout(run, 5_000))
}

/**
 * 网页只能用剪贴板写入、全屏，还有通话要的麦克风、摄像头和共享屏幕，别的（定位之类）一律拒绝，而且只限自己的网页。
 * 通知由外壳自己发，不走网页的 Notification。
 * Mac 上麦克风、摄像头还要系统同意：先问系统，系统不给时网页也收到拒绝，才会显示去哪里打开（没问过的，系统这时弹框）
 */
function lockDownPermissions() {
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (!isPermissionAllowed(permission, contents.getURL(), APP_URL)) return callback(false)
    if (!IS_MAC || permission !== 'media') return callback(true)
    const { mediaTypes } = details as Electron.MediaAccessPermissionRequest
    void systemAllowsMedia(mediaTypes, (device) => systemPreferences.askForMediaAccess(device)).then(callback)
  })
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) => {
    return isPermissionAllowed(permission, origin, APP_URL)
  })
  // 共享屏幕：只给自己的网页。macOS 用系统自带的选择器；Windows 没有，用自己的小窗口（chooseDisplaySource）选屏幕或窗口，
  // 取消就拒绝
  session.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      if (!isFromApp(request.frame?.url)) return callback({})
      chooseDisplaySource()
        .then((source) => (source ? callback({ video: source }) : callback({})))
        .catch(() => callback({}))
    },
    { useSystemPicker: process.platform === 'darwin' },
  )
}

const downloadsFile = () => path.join(app.getPath('userData'), 'downloads.json')
let downloads = new DownloadBook()
/** 现在登录的是谁（网页说的）：下的东西记在这个人名下 */
let downloadOwner: string | null = null
/** 还能取消、接着下的 */
const liveDownloads = new Map<string, DownloadItem>()
/** 点了重试、等 will-download 的：完整地址 → 记录 id */
const retrying = new Map<string, string>()

function saveDownloads() {
  try {
    fs.writeFileSync(downloadsFile(), downloads.serialize())
  } catch {
    debug('downloads: save failed')
  }
}

/** 列表变了：告诉网页，任务栏按钮的进度跟着变 */
function tellDownloads() {
  if (quitting || !win || win.isDestroyed()) return
  win.setProgressBar(downloads.taskbarProgress())
  if (downloadOwner) win.webContents.send('downloads:changed', downloads.view(downloadOwner))
}

/** 下完的文件还在不在（可能被删掉、移走了） */
async function checkDownloads() {
  if (!downloadOwner) return
  await Promise.all(
    downloads.of(downloadOwner).filter((r) => r.state === 'done').map(async (r) => {
      const missing = await fs.promises.access(r.path).then(() => false, () => true)
      downloads.update(r.id, { missing })
    }),
  )
}

/**
 * 网页里的下载（消息右键「下载」「全部下载」、多选下载、看大图的下载按钮）不弹「另存为」，直接存进「下载」文件夹，
 * 任务栏按钮上显示进度，存好了发一条通知，点了在文件夹里选中它。不是自己网页发起的下载照 Electron 默认的问存哪。
 * 每一个都记进「下载」列表（downloadBook.ts），网页画出来，可以取消、重试
 */
function saveDownloadsDirectly() {
  try {
    downloads = new DownloadBook(fs.readFileSync(downloadsFile(), 'utf8'))
  } catch {
    // 还没下过东西
  }
  const pending = new PendingPaths()
  session.defaultSession.on('will-download', (_event, item, contents) => {
    if (!isFromApp(contents.getURL())) return
    const target = savePathFor(app.getPath('downloads'), item.getFilename(), (p) => pending.has(p) || fs.existsSync(p))
    pending.add(target)
    item.setSavePath(target)

    const from = item.getURLChain()[0] ?? item.getURL()
    const id = retrying.get(from) ?? randomUUID()
    retrying.delete(from)
    const name = path.basename(target)
    liveDownloads.set(id, item)
    downloads.start({
      id, owner: downloadOwner ?? 'unknown', url: sitePath(from, APP_URL), name, path: target, size: item.getTotalBytes(), at: Date.now(),
    })
    saveDownloads()
    tellDownloads()

    const notify = (ok: boolean) => {
      if (quitting || !Notification.isSupported()) return
      const notice = new Notification({
        title: ok ? text.downloaded() : text.downloadFailed(),
        body: ok ? text.downloadedBody(name) : name,
        icon: path.join(ASSETS, 'icon.png'),
      })
      if (ok) notice.on('click', () => shell.showItemInFolder(target))
      notice.show()
    }
    const fail = () => {
      if (downloads.get(id)?.state !== 'active') return
      downloads.update(id, { state: 'failed' })
      saveDownloads()
      notify(false)
    }
    item.on('updated', (_e, state) => {
      // 已经从这一条换成重新下的那个了
      if (liveDownloads.get(id) !== item) return
      if (state === 'interrupted') fail()
      else downloads.update(id, { state: 'active', received: item.getReceivedBytes(), size: item.getTotalBytes() })
      tellDownloads()
    })
    item.once('done', (_e, state) => {
      pending.delete(target)
      if (liveDownloads.get(id) !== item) return
      liveDownloads.delete(id)
      if (state === 'completed') {
        const received = item.getReceivedBytes()
        downloads.update(id, { state: 'done', received, size: received, missing: false })
        saveDownloads()
        notify(true)
      } else if (state === 'cancelled' && !quitting) {
        downloads.remove(id)
        saveDownloads()
      } else fail()
      tellDownloads()
    })
  })
}

/** 网页的「下载」列表：看、取消、重试、在文件夹里显示、清空记录 */
function registerDownloads() {
  const mine = (event: IpcMainEvent, id: unknown) => {
    const record = isFromApp(event.senderFrame?.url) && typeof id === 'string' ? downloads.get(id) : undefined
    return record && record.owner === downloadOwner ? record : undefined
  }
  ipcMain.handle('downloads:get', async (event, owner: unknown) => {
    if (!isFromApp(event.senderFrame?.url) || !isOwner(owner)) return []
    downloadOwner = owner
    await checkDownloads()
    return downloads.view(owner)
  })
  ipcMain.on('downloads:cancel', (event, id: unknown) => {
    const record = mine(event, id)
    if (record?.state === 'active') liveDownloads.get(record.id)?.cancel()
  })
  ipcMain.on('downloads:retry', (event, id: unknown) => {
    const record = mine(event, id)
    if (!record || !win || record.state === 'active') return
    const item = liveDownloads.get(record.id)
    if (item?.canResume()) {
      downloads.update(record.id, { state: 'active' })
      item.resume()
      tellDownloads()
      return
    }
    if (!record.url) return
    liveDownloads.delete(record.id)
    item?.cancel()
    const url = new URL(record.url, APP_URL).href
    if (!isFromApp(url)) return
    retrying.set(url, record.id)
    win.webContents.downloadURL(url)
  })
  ipcMain.on('downloads:show', (event, id: unknown) => {
    const record = mine(event, id)
    if (record?.state !== 'done') return
    if (fs.existsSync(record.path)) return shell.showItemInFolder(record.path)
    downloads.update(record.id, { missing: true })
    tellDownloads()
  })
  ipcMain.on('downloads:clear', (event) => {
    if (!isFromApp(event.senderFrame?.url) || !downloadOwner) return
    for (const { id } of downloads.clear(downloadOwner)) {
      const item = liveDownloads.get(id)
      liveDownloads.delete(id)
      item?.cancel()
    }
    saveDownloads()
    tellDownloads()
  })
  ipcMain.on('downloads:folder', (event) => {
    if (isFromApp(event.senderFrame?.url)) void shell.openPath(app.getPath('downloads'))
  })
}

let pickerOpen = false

/** 弹出「选择要共享的内容」小窗口，返回选中的屏幕或窗口；取消、关掉窗口、没有可选的都返回 null */
async function chooseDisplaySource(): Promise<DesktopCapturerSource | null> {
  if (pickerOpen || !win) return null
  const sources = orderSources(
    await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } }),
  )
  if (sources.length === 0) return null
  pickerOpen = true
  return new Promise((resolve) => {
    const picker = new BrowserWindow({
      parent: win!,
      modal: true,
      width: 760,
      height: 540,
      minWidth: 480,
      minHeight: 360,
      title: text.pickerTitle(),
      icon: path.join(ASSETS, 'icon.ico'),
      autoHideMenuBar: true,
      minimizable: false,
      webPreferences: {
        preload: path.join(__dirname, 'picker-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
      },
    })
    picker.removeMenu()
    let done = false
    const finish = (source: DesktopCapturerSource | null) => {
      if (done) return
      done = true
      pickerOpen = false
      ipcMain.removeListener('picker:ready', onReady)
      ipcMain.removeListener('picker:pick', onPick)
      resolve(source)
      if (!picker.isDestroyed()) picker.close()
    }
    const onReady = (event: IpcMainEvent) => {
      if (event.sender !== picker.webContents) return
      const labels = { lang: zh() ? 'zh-CN' : 'en', title: text.pickerTitle(), entireScreen: text.entireScreen(), cancel: text.cancel(), share: text.share() }
      picker.webContents.send('picker:sources', {
        labels,
        sources: sources.map((s) => ({
          id: s.id,
          name: s.name,
          isScreen: s.id.startsWith('screen:'),
          thumbnail: s.thumbnail.toDataURL(),
        })),
      })
    }
    const onPick = (event: IpcMainEvent, id: unknown) => {
      if (event.sender !== picker.webContents) return
      finish(pickedSource(id, sources))
    }
    ipcMain.on('picker:ready', onReady)
    ipcMain.on('picker:pick', onPick)
    picker.on('closed', () => finish(null))
    void picker.loadFile(path.join(ASSETS, 'picker.html'))
  })
}

function addContextMenu(view: BrowserWindow) {
  // 右键菜单：输入框里剪切、复制、粘贴，选中文字时复制，图片上复制图片，链接上复制链接
  view.webContents.on('context-menu', (_event, params) => {
    const items: MenuItemConstructorOptions[] = []
    if (params.isEditable) {
      items.push(
        { label: text.cut(), role: 'cut', enabled: params.editFlags.canCut },
        { label: text.copy(), role: 'copy', enabled: params.editFlags.canCopy },
        { label: text.paste(), role: 'paste', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { label: text.selectAll(), role: 'selectAll' },
      )
    } else if (params.selectionText.trim()) {
      items.push({ label: text.copy(), role: 'copy' })
    }
    // 图片上（看大图时、没有自己菜单的图）：复制屏幕上的这张（看大图时是屏幕版，最长边 2560）
    if (params.mediaType === 'image' && params.hasImageContents) {
      items.push({ label: text.copyImage(), click: () => view.webContents.copyImageAt(params.x, params.y) })
    }
    if (params.linkURL && isSafeExternalUrl(params.linkURL)) {
      items.push({ label: text.copyLink(), click: () => clipboard.writeText(params.linkURL) })
    }
    if (items.length > 0) Menu.buildFromTemplate(items).popup({ window: view })
  })
}

/**
 * 编辑器还有字没送到服务器时会拦住关窗口，外壳里不弹提示，看着像关不掉：等两秒让它送完再关，正在退出就接着退出。
 * 只管关窗口；刷新被拦住就不刷新
 */
function closeAfterSending(view: BrowserWindow, closing: () => boolean) {
  let waited = false
  view.webContents.on('will-prevent-unload', (event) => {
    if (!closing()) return
    // 等过了还没送完（网断了）：不再等。照常关，网页才来得及告诉文件列表要更新
    if (waited) return event.preventDefault()
    setTimeout(() => {
      waited = true
      if (quitting) app.quit()
      else if (!view.isDestroyed()) view.close()
    }, 2_000)
  })
}

/** 单独打开的文件：地址（不带打开到哪里、开哪一栏）→ 窗口 */
const fileWindows = new Map<string, BrowserWindow>()

/**
 * 文件开在自己的窗口里（ADR-0043）：网页里 /open/… 的链接。同一个文件再点一次，把开着的那个提到前面。
 * 用系统的标题栏（写着文件名），不给 preload：里面的网页和在浏览器里一样，未读数、通知、更新都归主窗口管。
 * 关掉就是真的关掉，不进托盘
 */
function openFileWindow(url: string) {
  const key = new URL(url).pathname
  const open = fileWindows.get(key)
  if (open) {
    if (open.isMinimized()) open.restore()
    open.show()
    open.focus()
    return
  }
  const from = BrowserWindow.getFocusedWindow() ?? win
  const view = new BrowserWindow({
    ...(from ? nextWindowBounds(from.getNormalBounds(), screen.getDisplayMatching(from.getBounds()).workArea) : { width: 1200, height: 800 }),
    minWidth: 480,
    minHeight: 360,
    title: 'Chat',
    icon: path.join(ASSETS, 'icon.ico'),
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0d1324' : '#f6f7fb',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  })
  fileWindows.set(key, view)
  view.on('closed', () => fileWindows.delete(key))
  view.webContents.on('will-navigate', (event, target) => {
    if (isAppUrl(target, APP_URL)) return
    event.preventDefault()
    if (isSafeExternalUrl(target)) void shell.openExternal(target)
  })
  view.webContents.setWindowOpenHandler(({ url: target }) => {
    if (isFileWindowUrl(target, APP_URL)) openFileWindow(target)
    else if (isSafeExternalUrl(target)) void shell.openExternal(target)
    return { action: 'deny' }
  })
  view.webContents.on('did-fail-load', (_event, code, _desc, target, isMainFrame) => {
    if (!isMainFrame || code === -3 || !isAppUrl(target, APP_URL)) return
    void view.loadFile(path.join(ASSETS, 'offline.html'), { query: { lang: zh() ? 'zh' : 'en', url } })
    // 这中间人自己点了重试、已经打开了的不动
    setTimeout(() => !view.isDestroyed() && view.webContents.getURL().startsWith('file:') && void view.loadURL(url), 30_000)
  })
  let closing = false
  view.on('close', () => {
    closing = true
  })
  closeAfterSending(view, () => closing)
  addContextMenu(view)
  void view.loadURL(url)
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: 'Chat',
    icon: path.join(ASSETS, 'icon.ico'), // 窗口左上角的图标。任务栏按钮用 exe 自己的图标：安装版是 Chat.exe，开发时是 electron.exe
    autoHideMenuBar: true,
    // 不用 Windows 的标题栏：网页自己画顶部那一条（和界面同色、带搜索框），右上角三个按钮还是 Windows 画，
    // 这样拖动、双击最大化、Windows 11 的贴靠布局都保留。颜色跟着网页的深浅色，见 titlebar:theme。
    // Mac 用系统的标题栏（左上角红黄绿三个按钮会盖住网页标题栏左边的按钮），网页就像在浏览器里一样画自己的顶栏
    ...(IS_MAC ? {} : { titleBarStyle: 'hidden' as const, titleBarOverlay: titleBarColors('dark') }),
    backgroundColor: '#0d1324',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false, // 隐藏到托盘时也保持 WebSocket 连接和定时器
    },
  })
  // Windows 不要菜单栏；Mac 一定要有应用菜单：复制、粘贴、全选、退出这些快捷键（⌘C、⌘V、⌘Q）都挂在菜单上，没有菜单就不灵
  Menu.setApplicationMenu(IS_MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]) : null)

  // 只允许在窗口里打开自己的网页；外部链接交给系统浏览器
  win.webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url, APP_URL) || url.startsWith('file:')) return
    event.preventDefault()
    if (isSafeExternalUrl(url)) void shell.openExternal(url)
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isFileWindowUrl(url, APP_URL)) openFileWindow(url)
    else if (isSafeExternalUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  // 断网或服务器挂了：显示本地离线页，30 秒后重试（离线页上也有「重试」按钮）
  win.webContents.on('did-fail-load', (_event, code, _desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !isAppUrl(url, APP_URL)) return // -3 是被新的跳转打断，不算失败
    void win?.loadFile(path.join(ASSETS, 'offline.html'), { query: { lang: zh() ? 'zh' : 'en', url: APP_URL } })
    clearTimeout(retryTimer)
    retryTimer = setTimeout(() => void win?.loadURL(APP_URL), 30_000)
  })

  addContextMenu(win)
  closeAfterSending(win, () => quitting)

  // 点关闭只是隐藏到托盘；真正退出要从托盘菜单选「退出」。Mac 上留在 Dock 里（Mac 的程序都这样），⌘Q 或 Dock 菜单「退出」才退出
  win.on('close', (event) => {
    if (!quitting) {
      event.preventDefault()
      // 全屏时直接藏起来会留下一块黑的全屏空间：先退出全屏再藏
      if (IS_MAC && win?.isFullScreen()) {
        win.once('leave-full-screen', () => win?.hide())
        win.setFullScreen(false)
      } else win?.hide()
      if (!IS_MAC) showTrayHintOnce()
    }
  })
  // 看到窗口了，任务栏就别再闪
  win.on('focus', () => {
    win?.flashFrame(false)
    // 可能刚在文件夹里删掉、移走了下载的文件
    if (downloadOwner) void checkDownloads().then(tellDownloads)
  })

  // 自己装完新版本重新打开的：窗口照装之前的样子，不弹到人面前
  const before = windowAfterInstall(readAttempt(), app.getVersion(), Date.now())
  win.once('ready-to-show', () => {
    if (before === 'tray' || process.argv.includes(HIDDEN_FLAG)) return
    if (before === 'minimized') win?.minimize()
    else if (before === 'shown') win?.showInactive()
    else win?.show()
  })
  // 点过、打过字才算有人在用；鼠标只是经过不算
  win.webContents.on('input-event', (_event, input) => {
    if (['mouseDown', 'mouseWheel', 'rawKeyDown', 'keyDown', 'touchStart'].includes(input.type)) used = true
  })

  void win.loadURL(APP_URL)
}

function createTray() {
  // Windows：.ico 里有 16 到 256 像素，系统按屏幕缩放挑。Mac 的菜单栏用黑白的模板图（trayTemplate.png 和 @2x），系统按深浅色配色
  tray = new Tray(IS_MAC ? path.join(ASSETS, 'trayTemplate.png') : path.join(ASSETS, 'icon.ico'))
  tray.setToolTip('Chat')
  tray.on('click', showWindow)
  refreshTrayMenu()
}

function refreshTrayMenu() {
  const items: MenuItemConstructorOptions[] = [{ label: text.open(), click: showWindow }]
  if (SNIP_SUPPORTED) {
    items.push({ label: snipShortcut === 'off' ? text.snip() : `${text.snip()}  (${shortcutLabel(snipShortcut, IS_MAC)})`, click: () => void startSnip() })
  }
  items.push(
    { type: 'separator' },
    {
      label: text.autostart(),
      type: 'checkbox',
      checked: autostartEnabled(),
      enabled: app.isPackaged,
      click: (item) => {
        setAutostart(item.checked)
        refreshTrayMenu()
      },
    },
  )
  // 「开机时在后台运行」只有 Windows 有：Mac 的登录项带不了参数，分不出是登录时打开的
  if (!IS_MAC) {
    items.push({
      label: text.background(),
      type: 'checkbox',
      checked: startInBackground(),
      enabled: app.isPackaged && autostartEnabled(),
      click: (item) => {
        setStartInBackground(item.checked)
        refreshTrayMenu()
      },
    })
  }
  if (macRelease) {
    const release = macRelease
    items.push({ type: 'separator' }, { label: text.macUpdate(release.version), click: () => openMacDownload(release) })
  }
  if (readyVersion) items.push({ label: text.restart(), click: installUpdate })
  items.push({ type: 'separator' }, { label: text.quit(), click: () => { quitting = true; app.quit() } })
  tray?.setContextMenu(Menu.buildFromTemplate(items))
}

function showWindow() {
  used = true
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

/** 用户想不想开机自启记在这里：写着 off 是用户关掉了，没有这个文件或者别的内容都算开着（autostart.ts） */
const autostartFile = () => path.join(app.getPath('userData'), '.autostart-initialized')
/** 0.2.0 起：开机时在后台运行（只在托盘，不打开窗口）记在这里，写着 on 才是；默认打开窗口，像 Teams */
const backgroundFile = () => path.join(app.getPath('userData'), '.autostart-background')

function readSaved(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null // 还没有这个文件
  }
}

function startInBackground(): boolean {
  return wantsBackground(readSaved(backgroundFile()))
}

/**
 * 只在安装版里（开发时不往系统里写启动项）：第一次运行默认开启开机自启。之后每次启动都对一下，用户想开着、
 * 但启动项没有指向现在这个 exe（换了安装位置、重装过，旧的启动项指向已经不存在的文件），或者参数不对，就重新写一次。
 * Electron 只认路径和参数都一样的启动项，旧的看不见，所以不能靠读启动项来判断，要靠上面这个文件记住用户的选择。
 * 0.2.0 以前的启动项都带 --hidden：升级后第一次运行这里会按新的默认（打开窗口）改写，同一个名字，不会多出一个
 */
function syncAutostart() {
  if (!app.isPackaged) return
  // Mac：不在「应用程序」里（还在 dmg 里、被系统临时挪了位置）不写登录项，不然登录时打开的是找不到的路径
  if (IS_MAC && !app.isInApplicationsFolder()) return
  if (wantsAutostart(readSaved(autostartFile())) && !autostartEnabled()) {
    setAutostart(true)
    debug('autostart registered', startInBackground() ? 'background' : 'window')
  }
}

// 第一次点关闭时在托盘弹一句「还在后台运行」，免得用户以为程序关了、或者找不到它。只弹一次
function showTrayHintOnce() {
  const marker = path.join(app.getPath('userData'), '.tray-hint-shown')
  if (!tray || fs.existsSync(marker)) return
  try {
    fs.writeFileSync(marker, new Date().toISOString())
  } catch {
    return // 写不了标记就不弹，免得每次关窗都弹
  }
  tray.displayBalloon({ title: text.stillRunning(), content: text.stillRunningBody(), iconType: 'info' })
  debug('tray hint shown')
}

function autostartEnabled(): boolean {
  return app.isPackaged && app.getLoginItemSettings({ args: autostartArgs(startInBackground()) }).openAtLogin
}

function setAutostart(enabled: boolean) {
  if (!app.isPackaged || (IS_MAC && !app.isInApplicationsFolder())) return
  // 名字固定是 APP_ID：重新写的时候覆盖同一个启动项，不会多出一个
  app.setLoginItemSettings({ openAtLogin: enabled, args: autostartArgs(startInBackground()), name: APP_ID })
  try {
    fs.writeFileSync(autostartFile(), enabled ? 'on' : 'off')
  } catch {
    // 写不了就算了，下次启动按默认（开着）处理
  }
}

/** 换「开机时在后台运行」：记下来；开机自启开着的话，马上按新的参数重写启动项 */
function setStartInBackground(background: boolean) {
  if (!app.isPackaged) return
  try {
    fs.writeFileSync(backgroundFile(), background ? 'on' : 'off')
  } catch {
    return // 记不住就不改启动项，免得和下次启动时读到的不一样
  }
  if (wantsAutostart(readSaved(autostartFile()))) setAutostart(true)
}

/** 后台下载新版本，下次启动生效；下载好了托盘菜单多一项「重启并更新」 */
function startAutoUpdate() {
  if (!app.isPackaged) return
  if (IS_MAC) return startMacUpdateCheck()
  autoUpdater.logger = null
  autoUpdater.on('checking-for-update', () => debug('update: checking'))
  autoUpdater.on('update-not-available', () => debug('update: none'))
  autoUpdater.on('update-available', (info) => debug('update: available', info.version))
  autoUpdater.on('update-downloaded', (info) => {
    debug('update: downloaded', info.version)
    const again = readyVersion === info.version
    readyVersion = info.version
    refreshTrayMenu()
    // 网页在头像旁边弹更新卡片（frontend/src/app/UpdateCard.tsx）
    win?.webContents.send('update:ready', { version: info.version })
    if (again) return
    // 刚开机、没人在用：直接装，不用通知
    void installWhenQuiet().then((installing) => {
      if (installing || !Notification.isSupported()) return
      new Notification({ title: text.updated(), body: text.updatedBody(), icon: path.join(ASSETS, 'icon.png') }).show()
    })
  })
  autoUpdater.on('error', (error) => {
    // 更新服务器连不上不影响使用，下次再试
    debug('update: error', error.message)
  })
  // 刚开机时网络可能还没连上：没查成隔一分钟再试，最多五次，之后等下一个 4 小时
  const check = (retries = 5) =>
    void autoUpdater.checkForUpdates().catch(() => {
      if (retries > 0) setTimeout(() => check(retries - 1), 60_000)
    })
  check()
  setInterval(() => check(), UPDATE_EVERY_MS)
  setInterval(() => void installWhenQuiet(), 5_000)
}

/** 重启并更新：静默安装，装完自动打开。托盘菜单和网页的更新卡片共用；还没下载好时什么都不做 */
function installUpdate() {
  if (readyVersion) autoUpdater.quitAndInstall(true, true)
}

const attemptFile = () => path.join(app.getPath('userData'), '.update-attempt')

function readAttempt(): InstallAttempt | null {
  try {
    return parseAttempt(fs.readFileSync(attemptFile(), 'utf8'))
  } catch {
    return null
  }
}

let asking = false

/**
 * 没人在用、网页也说不忙，就自己装上下载好的新版本。返回真的去装了没有。
 * 同一个版本只自己试一次：没装成的话（比如被杀毒软件拦了），下次打开还是旧版，再试就会一直打开又关掉；之后等人点卡片
 */
async function installWhenQuiet(): Promise<boolean> {
  const visible = !!win && win.isVisible() && !win.isMinimized()
  hiddenSince = visible ? null : (hiddenSince ?? Date.now())
  if (!win || !readyVersion || asking || quitting) return false
  const good = () =>
    isGoodMoment({
      sinceStartMs: Date.now() - startedAt,
      used,
      hiddenMs: hiddenSince === null ? null : Date.now() - hiddenSince,
      idleSeconds: powerMonitor.getSystemIdleTime(),
      shellBusy: snipping || pickerOpen || pins.size > 0 || ocrWindows.size > 0 || scrollShot !== null || downloads.active > 0 || fileWindows.size > 0,
    })
  if (!good() || readAttempt()?.version === readyVersion) return false
  asking = true
  const busy = await pageBusy()
  asking = false
  if (busy || !good() || quitting) return false
  const attempt: InstallAttempt = { version: readyVersion, window: !win.isVisible() ? 'tray' : win.isMinimized() ? 'minimized' : 'shown', at: Date.now() }
  try {
    // 记不下来就不自己装：不然没装成时会一直重试
    fs.writeFileSync(attemptFile(), JSON.stringify(attempt))
  } catch {
    return false
  }
  debug('update: installing', readyVersion, attempt.window)
  installUpdate()
  return true
}

/** 问网页忙不忙（通话、录音、上传、没发出去的东西）。没回话（还没加载好、网页是旧的）当成忙 */
function pageBusy(): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (busy: boolean) => {
      clearTimeout(timer)
      ipcMain.removeListener('update:busy', onReply)
      resolve(busy)
    }
    const onReply = (event: Electron.IpcMainEvent, busy: unknown) => {
      if (isFromApp(event.senderFrame?.url)) done(busy !== false)
    }
    const timer = setTimeout(() => done(true), 3_000)
    ipcMain.on('update:busy', onReply)
    win?.webContents.send('update:ask')
  })
}

/**
 * Mac 版的「更新」（ADR-0033）：每 4 小时读一次服务器上的 /desktop/mac/latest-mac.json，有更新的版本就弹一次通知
 * （同一个版本只弹一次），菜单栏菜单里多一项「下载新版本」。点了在浏览器里下载 dmg，用户自己拖进「应用程序」替换。
 * 没签名的 App 不能用 electron-updater 自己装（Squirrel.Mac 要正式签名）
 */
function startMacUpdateCheck() {
  let notified = ''
  const check = async () => {
    try {
      const res = await net.fetch(macManifestUrl(APP_URL), { cache: 'no-cache' })
      if (!res.ok) return debug('update: mac manifest', res.status)
      const release = parseMacManifest(await res.json())
      if (!release || !isNewerVersion(release.version, app.getVersion())) return debug('update: none')
      debug('update: available', release.version)
      macRelease = release
      refreshTrayMenu()
      if (notified === release.version || !Notification.isSupported()) return
      notified = release.version
      const notice = new Notification({ title: text.macUpdateTitle(), body: text.macUpdateBody(release.version), icon: path.join(ASSETS, 'icon.png') })
      notice.on('click', () => openMacDownload(release))
      notice.show()
    } catch (error) {
      // 服务器连不上不影响使用，下次再试
      debug('update: error', error instanceof Error ? error.message : 'unknown')
    }
  }
  void check()
  setInterval(() => void check(), UPDATE_EVERY_MS)
}

function openMacDownload(release: MacRelease) {
  void shell.openExternal(macDownloadUrl(APP_URL, release)).catch(() => undefined)
}

function registerIpc() {
  // 未读数：托盘提示 + 任务栏图标右下角的红色角标（Windows 没有 setBadgeCount，用叠加图标）
  ipcMain.on('unread:set', (event, value: { count?: unknown; badge?: unknown }) => {
    if (!isFromApp(event.senderFrame?.url)) return
    unread = sanitizeCount(value?.count)
    tray?.setToolTip(unreadLabel(unread, zh()))
    // Mac：Dock 图标上系统自己画的红色数字（不用网页画的图）
    if (IS_MAC) {
      app.dock?.setBadge(unread > 99 ? '99+' : unread > 0 ? String(unread) : '')
      return debug('unread', unread, 'dock')
    }
    const badge = unread > 0 && isBadgeDataUrl(value?.badge) ? nativeImage.createFromDataURL(value.badge) : null
    win?.setOverlayIcon(badge, unread > 0 ? unreadLabel(unread, zh()) : '')
    debug('unread', unread, badge ? 'badge' : 'no badge')
  })

  // 系统通知：网页在窗口不在前台时调用。点通知打开窗口并跳到那个会话；@我 的还让任务栏闪。
  // 0.1.17 起按会话记着（key 是会话 id）：同一个会话新的替换旧的，会话看过了网页叫 notify:clear 收掉（像 Teams，不在通知中心里堆）
  ipcMain.on('notify', (event, payload: { title?: unknown; body?: unknown; mention?: unknown; url?: unknown; icon?: unknown; key?: unknown; silent?: unknown }) => {
    if (!isFromApp(event.senderFrame?.url) || !Notification.isSupported()) return
    const title = String(payload?.title ?? '').slice(0, 120)
    const body = String(payload?.body ?? '').slice(0, 300)
    const target = safeAppPath(payload?.url)
    // 图标：发消息人的头像照片（网页传来的 JPEG data: 地址），不合格、解不出来就用应用图标
    const photo = isNoticeIconDataUrl(payload?.icon) ? nativeImage.createFromDataURL(payload.icon) : null
    const icon = photo && !photo.isEmpty() ? photo : path.join(ASSETS, 'icon.png')
    // silent：网页自己放提示音（或者用户把提示音关了），Windows 不再响一声
    const notification = new Notification({ title, body, icon, silent: payload?.silent === true })
    const key = isNoticeKey(payload?.key) ? payload.key : null
    notification.on('click', () => {
      showWindow()
      if (target) win?.webContents.send('navigate', target)
      if (key) notices.clear(key)
    })
    // 不在 close 时忘掉它：Windows 上弹窗自己消失（进了通知中心）也会发 close，之后还要靠 close() 把它从通知中心里拿掉
    if (key) notices.replace(key, notification)
    notification.on('show', () => debug('notification shown', { mention: payload?.mention === true, url: target !== null }))
    notification.show()
    if (payload?.mention === true && win && !win.isFocused()) win.flashFrame(true)
  })

  // 0.2.0 起：设置里「打开 Windows 通知设置」。地址写死，网页传不进别的地址
  ipcMain.on('notify:settings', (event) => {
    if (!isFromApp(event.senderFrame?.url)) return
    // Mac 打开「系统设置 → 通知」
    const settings = IS_MAC ? 'x-apple.systempreferences:com.apple.preference.notifications' : 'ms-settings:notifications'
    void shell.openExternal(settings).catch(() => undefined)
  })

  // 这个会话看过了（哪台设备上看的都算）：把它在通知中心里的通知收掉
  ipcMain.on('notify:clear', (event, key: unknown) => {
    if (!isFromApp(event.senderFrame?.url) || !isNoticeKey(key)) return
    notices.clear(key)
    debug('notification cleared')
  })

  // 来电：窗口不在前台时弹系统通知、任务栏闪；点通知把窗口提到前台。接听、拒绝、对方挂断后网页调 ringing:stop
  let ringNotice: Notification | null = null
  const stopRinging = () => {
    ringNotice?.close()
    ringNotice = null
    win?.flashFrame(false)
  }
  ipcMain.on('ringing:start', (event, info: { title?: unknown; body?: unknown }) => {
    if (!isFromApp(event.senderFrame?.url) || !win || win.isFocused() || !Notification.isSupported()) return
    stopRinging()
    const notice = new Notification({
      title: String(info?.title ?? '').slice(0, 120),
      body: String(info?.body ?? '').slice(0, 300),
      icon: path.join(ASSETS, 'icon.png'),
      // 铃声由网页放（按用户选的铃声，免打扰时不响），Windows 不再另外响
      silent: true,
    })
    notice.on('click', showWindow)
    ringNotice = notice
    notice.show()
    win.flashFrame(true)
    debug('ringing started')
  })
  ipcMain.on('ringing:stop', (event) => {
    if (isFromApp(event.senderFrame?.url)) stopRinging()
  })

  ipcMain.handle('autostart:get', (event) => (isFromApp(event.senderFrame?.url) ? autostartEnabled() : false))
  ipcMain.handle('autostart:set', (event, enabled: unknown) => {
    if (!isFromApp(event.senderFrame?.url) || typeof enabled !== 'boolean') return autostartEnabled()
    setAutostart(enabled)
    refreshTrayMenu()
    return autostartEnabled()
  })
  ipcMain.handle('autostart:background:get', (event) => (isFromApp(event.senderFrame?.url) ? startInBackground() : false))
  ipcMain.handle('autostart:background:set', (event, background: unknown) => {
    if (!isFromApp(event.senderFrame?.url) || typeof background !== 'boolean') return startInBackground()
    setStartInBackground(background)
    refreshTrayMenu()
    return startInBackground()
  })
  ipcMain.handle('app:info', (event) =>
    isFromApp(event.senderFrame?.url) ? { version: app.getVersion(), packaged: app.isPackaged } : null,
  )
  // 网页打开得比下载好晚（刷新过页面）时，自己来问
  ipcMain.handle('update:get', (event) => (isFromApp(event.senderFrame?.url) && readyVersion ? { version: readyVersion } : null))
  ipcMain.on('update:install', (event) => {
    if (isFromApp(event.senderFrame?.url)) installUpdate()
  })
  // 系统空闲秒数（整台电脑没动键盘鼠标）和是否锁屏 / 睡眠：网页用它判断「离开」
  const lockTracker = createLockTracker()
  powerMonitor.on('lock-screen', lockTracker.onLock)
  powerMonitor.on('unlock-screen', lockTracker.onUnlock)
  powerMonitor.on('suspend', lockTracker.onSuspend)
  powerMonitor.on('resume', lockTracker.onResume)
  ipcMain.handle('idle:get', (event) =>
    isFromApp(event.senderFrame?.url)
      ? { idleSeconds: powerMonitor.getSystemIdleTime(), locked: lockTracker.isLocked() }
      : null,
  )
  // 剪贴板里刚截的图：网页收到「剪贴板变了」时来问一次，画「刚截的图，要发吗？」。只给图片，带文字的不给（clipboardImage.ts）；
  // 窗口不在前台不给：人没在用聊天室时，剪贴板里有什么和它没关系
  ipcMain.handle('clipboard:image', async (event) => {
    if (!isFromApp(event.senderFrame?.url) || !win?.isFocused()) return null
    try {
      return await clipboardShot(await clipboard.read(), MAX_SHOT_BYTES)
    } catch {
      debug('clipboard: read failed')
      return null
    }
  })
  // 网页换了深浅色：右上角系统按钮跟着换颜色（只收 dark / light，颜色表在外壳里）
  ipcMain.on('titlebar:theme', (event, theme: unknown) => {
    // Mac 用系统的标题栏，没有这些按钮（网页在 Mac 上也不会调，preload.ts）
    if (!isFromApp(event.senderFrame?.url) || !win || IS_MAC) return
    win.setTitleBarOverlay(titleBarColors(theme))
  })
}

// 只接受来自自己网页的 IPC 消息
function isFromApp(url: string | undefined): boolean {
  return url !== undefined && isAppUrl(url, APP_URL)
}

app.on('before-quit', () => {
  quitting = true
})

app.on('will-quit', () => globalShortcut.unregisterAll())

/* ---- 截图：全局快捷键（默认 Alt+A）→ 先藏起 Chat → 截鼠标所在的那块屏 → 盖一个冻住画面的全屏窗口框选 ---- */

let snipShortcut: SnipShortcut = 'off'
let snipRegistered = false
let snipping = false
/** 上一个截图窗口关掉的时刻：之后马上再按，要等屏幕画面里没有它了（不然定格的是刚关掉的、已经压暗的那张，看起来闪一下） */
let snipClosedAt = 0
const snipFile = () => path.join(app.getPath('userData'), 'snip-shortcut')
/** 取屏窗口（screenFeed.ts）：按快捷键时现开画面拿一帧就关（约 0.12 秒），不用等 desktopCapturer（约 1 秒） */
let screenFeed: ScreenFeed | null = null
/** 一直开着的 windows.exe（windowHelper.ts）：按快捷键时约 20 毫秒拿到窗口位置，不用每次现启动 */
let windowHelper: WindowHelper | null = null

/** 注册（或换）全局快捷键。被别的程序占了返回 false */
function applySnipShortcut(next: SnipShortcut): boolean {
  if (snipRegistered && snipShortcut !== 'off') globalShortcut.unregister(toAccelerator(snipShortcut, IS_MAC))
  snipShortcut = next
  snipRegistered = next === 'off' ? false : globalShortcut.register(toAccelerator(next, IS_MAC), () => void startSnip())
  // 截图快捷键关掉了：取屏窗口也不留（托盘、剪刀截图还能用，只是慢一点）
  if (next === 'off') {
    screenFeed?.stop()
    windowHelper?.stop()
    dropWarmOverlay()
  } else {
    screenFeed ??= new ScreenFeed(ASSETS, debug)
    screenFeed.start()
    windowHelper ??= new WindowHelper(helperExe(SNAP_HELPER), debug)
    windowHelper.start()
    setTimeout(prepareOverlay, 1000)
  }
  refreshTrayMenu()
  debug('snip shortcut', next, snipRegistered ? 'registered' : 'not registered')
  return snipRegistered
}

function registerSnip() {
  registerPins()
  registerOcr()
  registerScrollShot()
  let saved: unknown
  try {
    saved = fs.readFileSync(snipFile(), 'utf8')
  } catch {
    // 第一次运行：用默认的 Alt+A
  }
  const shortcut = parseSnipShortcut(saved, IS_MAC)
  if (!applySnipShortcut(shortcut) && shortcut !== 'off' && Notification.isSupported()) {
    new Notification({ title: text.snipShortcutTaken(), body: text.snipShortcutTakenBody(shortcutLabel(shortcut, IS_MAC)), icon: path.join(ASSETS, 'icon.png') }).show()
  }

  ipcMain.handle('snip:shortcut:get', (event) =>
    isFromApp(event.senderFrame?.url) ? { shortcut: snipShortcut, registered: snipRegistered, options: [...snipShortcuts(IS_MAC)] } : null,
  )
  ipcMain.handle('snip:shortcut:set', (event, value: unknown) => {
    if (!isFromApp(event.senderFrame?.url)) return null
    const next = parseSnipShortcut(value, IS_MAC)
    applySnipShortcut(next)
    try {
      fs.writeFileSync(snipFile(), next)
    } catch {
      // 写不了就只管这一次
    }
    return { shortcut: snipShortcut, registered: snipRegistered, options: [...snipShortcuts(IS_MAC)] }
  })
  // 网页里点剪刀：不弹「选择要共享的内容」，直接走全屏框选
  ipcMain.on('snip:start', (event) => {
    if (isFromApp(event.senderFrame?.url)) void startSnip(true)
  })
  // Mac：设置里显示截图要的两个权限开了没有（屏幕录制必须；辅助功能用来框浏览器里的网页），点「打开」去系统设置
  ipcMain.handle('snip:permissions:get', (event) =>
    isFromApp(event.senderFrame?.url) && IS_MAC
      ? { screen: systemPreferences.getMediaAccessStatus('screen') === 'granted', accessibility: systemPreferences.isTrustedAccessibilityClient(false) }
      : null,
  )
  ipcMain.on('snip:permissions:open', (event, kind: unknown) => {
    if (!isFromApp(event.senderFrame?.url) || !IS_MAC) return
    if (kind === 'accessibility') {
      // 第一次会把 Chat 放进「辅助功能」的列表，系统弹自己的提示
      systemPreferences.isTrustedAccessibilityClient(true)
      openPrivacySettings('accessibility')
    } else if (kind === 'screen') {
      void windowHelper?.ask('request', 2000)
      openPrivacySettings('screen')
    }
  })
}

/** Mac：打开「系统设置 → 隐私与安全性」里的「屏幕录制」或「辅助功能」 */
function openPrivacySettings(kind: 'screen' | 'accessibility') {
  const pane = kind === 'screen' ? 'Privacy_ScreenCapture' : 'Privacy_Accessibility'
  void shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${pane}`).catch(() => undefined)
}

/** Mac：截图还没有「屏幕录制」权限 */
function screenAllowed(): boolean {
  return !IS_MAC || systemPreferences.getMediaAccessStatus('screen') === 'granted'
}

let screenRequested = false

/**
 * Mac：没有「屏幕录制」权限时按了截图。第一次请系统把 Chat 放进列表（系统弹自己的提示，带「打开系统设置」）；
 * 之后每次弹我们的说明：去哪里打开，装了新版本以后要删掉旧的再加（没签名的 App 每个版本系统都当成新的）
 */
async function askScreenPermission() {
  if (!screenRequested && windowHelper?.running) {
    screenRequested = true
    const answer = await windowHelper.ask('request', 2000)
    debug('snip: screen permission requested', answer?.trim())
    return
  }
  const { response } = await dialog.showMessageBox({
    type: 'info',
    message: text.screenTitle(),
    detail: text.screenBody(),
    buttons: [text.openSettings(), text.cancel()],
    defaultId: 0,
    cancelId: 1,
  })
  if (response === 0) openPrivacySettings('screen')
}

/**
 * Mac：chat-snap 用 ScreenCaptureKit 截一整块屏（约 0.05–0.1 秒），按真实像素写成 BGRA 临时文件，读完就删。
 * exclude：不要截进去的窗口（窗口号）。小程序不在、系统太旧（macOS 14 以前）、出错时是 null，外壳改用 desktopCapturer
 */
async function macShot(display: Electron.Display, pixels: Electron.Size, exclude: (string | null)[]): Promise<Shot | 'denied' | null> {
  if (!IS_MAC || !windowHelper?.running) return null
  const file = path.join(os.tmpdir(), `chat-snap-${process.pid}-${Date.now()}.bgra`)
  if (/\s/.test(file)) return null
  const ids = exclude.filter((id): id is string => id !== null)
  const reply = (await windowHelper.ask(['shot', display.id, pixels.width, pixels.height, file, ...ids].join(' '), 3000))?.trim()
  try {
    if (reply === 'denied') return 'denied'
    const m = /^ok (\d+) (\d+)$/.exec(reply ?? '')
    if (!m) {
      debug('snip: mac shot', reply ?? 'no answer')
      return null
    }
    const width = Number(m[1])
    const height = Number(m[2])
    const data = await fs.promises.readFile(file)
    return data.length === width * height * 4 ? { width, height, data, rgba: false } : null
  } catch {
    return null
  } finally {
    fs.rm(file, { force: true }, () => undefined)
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** 聊天室网页现在用的语言（<html lang>）；页面没开着、没回话就当拿不到 */
async function pageLang(): Promise<unknown> {
  if (!win || win.isDestroyed() || !isAppUrl(win.webContents.getURL(), APP_URL)) return null
  return Promise.race([
    win.webContents.executeJavaScript('document.documentElement.lang', false).catch(() => null),
    wait(300).then(() => null),
  ])
}

/** desktopCapturer 现截一整块屏（BGRA） */
async function captureScreen(display: Electron.Display, index: number, pixels: Electron.Size): Promise<Shot | null> {
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: pixels })
  const image = sourceForDisplay(sources, display, index)?.thumbnail
  if (!image || image.isEmpty()) return null
  const { width, height } = image.getSize()
  return { width, height, data: image.toBitmap(), rgba: false }
}

/** 上一次框选窗口用的语言：按快捷键时先用它，不等聊天室网页回话（Chat 在托盘里时网页回话慢） */
let lastSnipLang: SnipLang | null = null

/** fromChat：点的是输入框旁的剪刀，「完成」时图也放进那个输入框（和微信一样） */
/** 调试时看按快捷键后每一步花了多久（CHAT_DESKTOP_DEBUG=1） */
let snipStarted = 0
const snipMark = (step: string) => debug('snip time', step, Math.round(performance.now() - snipStarted), 'ms')

async function startSnip(fromChat = false) {
  if (snipping) return
  snipping = true
  cancelOverlayRenewal()
  snipStarted = performance.now()
  // 点的是输入框旁的剪刀：要截的是别的东西，先让 Chat 窗口看不见（透明，不藏到托盘，任务栏不闪），截完马上恢复。
  // 按全局快捷键、托盘菜单截的，Chat 窗口照常截进去（和微信一样，常常就是要截聊天窗口本身）
  const chatShown = fromChat && win !== null && win.isVisible() && !win.isMinimized()
  // Mac 不用变透明：截屏时直接告诉系统不要截 Chat 的窗口
  const hideChat = chatShown && !IS_MAC
  if (!screenAllowed()) {
    snipping = false
    return void askScreenPermission()
  }
  let overlay: SnipOverlay | null = null
  try {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const index = screen.getAllDisplays().findIndex((d) => d.id === display.id)
    const pixels = capturePixels(display)
    // 语言先用上次的（第一次看 Windows 的语言）；网页的回话一起问着，铺画面时再换上（多半一样）
    const freshLang = pageLang().then((value) => (lastSnipLang = snipLang(value, zh())))
    // 截屏本身要 0.5–1 秒（第一次更久）：框选窗口同时建好、加载好（先不显示），画面一到画上就显示，一下子出来（和微信一样，没有过渡）
    overlay = openSnipOverlay(display, lastSnipLang ?? snipLang(null, zh()), fromChat, pixels)
    snipMark('window created')
    if (hideChat) {
      win!.setOpacity(0)
      await wait(180)
    }
    // 截屏的同时列出窗口的位置（约 0.05 秒），鼠标停在窗口上时框住整个窗口；
    // 再读一份带「窗口里占大部分的那一块」的（浏览器地址栏下面的网页，约 0.2 秒），停在网页上框网页（和微信一样）
    const skip = [chatShown ? windowKey(win) : null, windowKey(overlay.window)]
    // Mac：先排上截屏（小程序一件件做，排在找窗口前面），找窗口在它后面
    const macShotting = IS_MAC ? macShot(display, pixels, chatShown ? [windowKey(win)] : []) : null
    if (windowHelper?.running) {
      // Mac 的窗口位置和 Electron 一样用点；Windows 是屏幕真实像素
      const at = IS_MAC ? screen.getCursorScreenPoint() : screen.dipToScreenPoint(screen.getCursorScreenPoint())
      const first = askWindows(display, skip, `under ${Math.round(at.x)} ${Math.round(at.y)}`)
      overlay.setWindows(first, first.then(() => askWindows(display, skip, 'parts')))
    } else overlay.setWindows(listWindows(display, skip), listWindows(display, skip, true))
    // 先用取屏窗口（约 0.12 秒），拿不到再用 desktopCapturer（约 1 秒）
    // 关掉窗口后屏幕上真的没有它要一帧（约 16 毫秒）：要这以后截的画面
    const fromMac = await macShotting
    if (fromMac === 'denied') {
      overlay.cancel()
      return void askScreenPermission()
    }
    const shot = fromMac ?? (await screenFeed?.grab(display, snipClosedAt + 20)) ?? (await captureScreen(display, index, pixels))
    snipMark('image')
    if (hideChat) win?.setOpacity(1)
    if (!shot) {
      debug('snip: no screen image')
      overlay.cancel()
      return
    }
    overlay.setImage(shot, await freshLang)
  } catch (error) {
    debug('snip: failed', error instanceof Error ? error.message : 'unknown')
    if (hideChat) win?.setOpacity(1)
    overlay?.cancel()
    snipping = false
  }
}

/**
 * 「完成」和「发到聊天」都放进剪贴板（和微信一样）：网页那边没收到也能 Ctrl+V 粘贴。
 * toChat：再交给网页放进当前会话的输入框（太大的发不了，只放剪贴板）
 */
function deliverShot(buffer: Buffer, toChat: boolean) {
  void clipboard
    .write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(buffer)], { type: 'image/png' }) })])
    .catch(() => debug('snip: clipboard write failed'))
  if (toChat && buffer.length <= MAX_SHOT_BYTES && win && isAppUrl(win.webContents.getURL(), APP_URL)) {
    showWindow()
    // annotated：已经在框选窗口里标注好了，网页直接放进输入框（旧网页不认这个参数，还是打开编辑器）
    win.webContents.send('snip:shot', new Uint8Array(buffer), { annotated: true })
  }
}

let colorToast: BrowserWindow | null = null

/** 屏幕中间弹一下「色值已复制」，一秒半后自己没有。不抢焦点、点得穿 */
function showColorCopied(display: Electron.Display, lang: SnipLang) {
  colorToast?.destroy()
  const width = 170
  const height = 124
  const area = display.workArea
  const toast = new BrowserWindow({
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    ...(IS_MAC ? { type: 'panel' as const } : {}),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, javascript: false },
  })
  colorToast = toast
  toast.setAlwaysOnTop(true, 'screen-saver')
  toast.setIgnoreMouseEvents(true)
  // 显示出来才开始算时间：第一次载入可能要一秒多。一直载入不好也不留着
  let timer = setTimeout(() => toast.destroy(), 10_000)
  toast.once('ready-to-show', () => {
    toast.showInactive()
    clearTimeout(timer)
    timer = setTimeout(() => toast.destroy(), 1500)
  })
  toast.once('closed', () => {
    clearTimeout(timer)
    if (colorToast === toast) colorToast = null
  })
  void toast.loadFile(path.join(ASSETS, 'toast.html'), { hash: lang }).catch(() => undefined)
}

/** dist 里截图用的小程序（windows.exe、ocr.exe）；打包后在 app.asar 外面才能运行 */
function helperExe(name: string): string {
  return path.join(__dirname, IS_MAC ? name : `${name}.exe`).replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`)
}

/** 窗口的句柄（和窗口列表小程序输出的一样，十进制） */
function handleOf(window: BrowserWindow | null): string | null {
  if (!window || window.isDestroyed()) return null
  const buffer = window.getNativeWindowHandle()
  return buffer.length >= 8 ? buffer.readBigUInt64LE(0).toString() : String(buffer.readUInt32LE(0))
}

/**
 * 截图时按它跳过窗口：Windows 是句柄（和 windows.exe 输出的一样），Mac 是窗口号（和 chat-snap 输出的一样，
 * Electron 只在 getMediaSourceId「window:窗口号:0」里给）
 */
function windowKey(window: BrowserWindow | null): string | null {
  if (!IS_MAC) return handleOf(window)
  if (!window || window.isDestroyed()) return null
  return /^window:(\d+):/.exec(window.getMediaSourceId())?.[1] ?? null
}

/**
 * 截图那块屏上看得见的窗口（从最上面到最下面），框选窗口里的坐标。
 * 用 dist/windows.exe（native/windows.cs 编的）读位置；没有这个程序、超时、出错就当没有窗口，只能手动框
 */
/** 问一直开着的 windows.exe；它不回话就现启动一个 */
async function askWindows(display: Electron.Display, skip: (string | null)[], command: string): Promise<Rect[]> {
  const text = await windowHelper?.ask(command)
  if (text == null) return listWindows(display, skip, command !== 'list')
  return windowRects(text, display, skip)
}

function windowRects(stdout: string, display: Electron.Display, skip: (string | null)[]): Rect[] {
  const rects = parseWindowList(stdout)
    .filter((w) => !skip.includes(w.handle))
    .map((w) => (IS_MAC ? w.rect : screen.screenToDipRect(null, w.rect)))
  return windowsOnDisplay(rects, display.bounds)
}

function listWindows(display: Electron.Display, skip: (string | null)[], parts = false): Promise<Rect[]> {
  const exe = helperExe(SNAP_HELPER)
  return new Promise((resolve) => {
    if (!SNIP_SUPPORTED || !fs.existsSync(exe)) return resolve([])
    // parts：连窗口里占大部分的那一块（小程序自己 0.9 秒到点就输出问到的）
    const args = parts ? ['parts'] : IS_MAC ? ['list'] : []
    execFile(exe, args, { timeout: 1500, windowsHide: true }, (error, stdout) => {
      if (error) {
        debug('snip: window list failed')
        return resolve([])
      }
      resolve(windowRects(stdout, display, skip))
    })
  })
}

const PIN_TEXT = {
  'zh-CN': { copy: '复制', save: '保存为图片…', close: '关闭' },
  en: { copy: 'Copy', save: 'Save as image…', close: 'Close' },
} as const

/** 钉在桌面的截图：webContents id → 窗口、图片、原始大小、拖动起点 */
const pins = new Map<number, { window: BrowserWindow; png: Buffer; lang: SnipLang; size: { width: number; height: number }; dragFrom: Rect | null }>()

/**
 * 「钉在桌面」：截好的图变成一个置顶的小窗口，摆在原来的位置、原来的大小（和微信一样）。
 * 拖动移动，滚轮缩放，双击或 Esc 关掉，右键菜单复制、保存、关闭。可以钉好几张
 */
function openPin(png: Buffer, at: Rect, lang: SnipLang) {
  const pin = new BrowserWindow({
    ...at,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    // 无边框窗口默认还带着看不见的 7 像素缩放边，位置会偏；钉的图不用拖边缩放（滚轮缩放）
    thickFrame: false,
    hasShadow: true,
    show: false,
    backgroundColor: '#ffffff',
    title: 'Chat',
    webPreferences: {
      preload: path.join(__dirname, 'pin-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })
  pin.removeMenu()
  pin.setAlwaysOnTop(true, 'floating')
  const id = pin.webContents.id
  pins.set(id, { window: pin, png, lang, size: { width: at.width, height: at.height }, dragFrom: null })
  pin.on('closed', () => pins.delete(id))
  pin.webContents.once('did-finish-load', () => {
    pin.webContents.send('pin:image', new Uint8Array(png))
    pin.setBounds(at)
    pin.show()
  })
  void pin.loadFile(path.join(ASSETS, 'pin.html'))
}

function registerPins() {
  const from = (event: IpcMainEvent) => pins.get(event.sender.id)
  ipcMain.on('pin:close', (event) => from(event)?.window.close())
  ipcMain.on('pin:drag-start', (event) => {
    const p = from(event)
    if (p) p.dragFrom = p.window.getBounds()
  })
  ipcMain.on('pin:drag', (event, dx: unknown, dy: unknown) => {
    const p = from(event)
    if (!p?.dragFrom || typeof dx !== 'number' || typeof dy !== 'number' || !Number.isFinite(dx) || !Number.isFinite(dy)) return
    p.window.setBounds({ ...p.dragFrom, x: Math.round(p.dragFrom.x + dx), y: Math.round(p.dragFrom.y + dy) })
  })
  // 滚轮缩放：按原始大小的 20% 到 400%，左上角不动
  ipcMain.on('pin:zoom', (event, scale: unknown) => {
    const p = from(event)
    if (!p || typeof scale !== 'number' || !Number.isFinite(scale)) return
    const s = Math.min(4, Math.max(0.2, scale))
    const b = p.window.getBounds()
    p.window.setBounds({ x: b.x, y: b.y, width: Math.max(20, Math.round(p.size.width * s)), height: Math.max(20, Math.round(p.size.height * s)) })
  })
  ipcMain.on('pin:menu', (event) => {
    const p = from(event)
    if (!p) return
    const t = PIN_TEXT[p.lang]
    Menu.buildFromTemplate([
      {
        label: t.copy,
        click: () =>
          void clipboard
            .write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(p.png)], { type: 'image/png' }) })])
            .catch(() => debug('pin: clipboard write failed')),
      },
      { label: t.save, click: () => void saveShot(p.png, p.lang) },
      { type: 'separator' },
      { label: t.close, click: () => p.window.close() },
    ]).popup({ window: p.window })
  })
}

// —— 提取文字 ——

const ocrWindows = new Set<number>()

/**
 * 「提取文字」：先开一个小窗口显示「正在识别」，图存成临时文件交给 ocr.exe（Windows 自带的文字识别，不联网），
 * 认出来的字放进窗口里的文本框，可以改、选、复制。临时文件用完就删
 */
function openOcr(png: Buffer, lang: SnipLang) {
  const cursor = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const width = Math.min(760, cursor.width - 40)
  const height = Math.min(520, cursor.height - 40)
  const view = new BrowserWindow({
    x: Math.round(cursor.x + (cursor.width - width) / 2),
    y: Math.round(cursor.y + (cursor.height - height) / 2),
    width,
    height,
    minWidth: 420,
    minHeight: 300,
    show: false,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    title: lang === 'zh-CN' ? '提取文字' : 'Extract text',
    icon: path.join(ASSETS, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'ocr-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })
  view.removeMenu()
  const id = view.webContents.id
  ocrWindows.add(id)
  view.on('closed', () => ocrWindows.delete(id))
  const send = (state: Record<string, unknown>) => {
    if (!view.isDestroyed()) view.webContents.send('ocr:state', { lang, ...state })
  }
  view.webContents.once('did-finish-load', () => {
    send({ state: 'busy', image: new Uint8Array(png) })
    view.show()
    const file = path.join(os.tmpdir(), `chat-ocr-${process.pid}-${Date.now()}.png`)
    try {
      fs.writeFileSync(file, png)
    } catch {
      return send({ state: 'failed' })
    }
    // Mac：chat-snap ocr 文件（苹果自带的 Vision）；Windows：ocr.exe 文件
    const [exe, args] = IS_MAC ? [helperExe('chat-snap'), ['ocr', file]] : [helperExe('ocr'), [file]]
    execFile(exe, args, { timeout: 20_000, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      fs.rm(file, { force: true }, () => undefined)
      if (error) {
        debug('ocr: failed', typeof error.code === 'number' ? error.code : 'error')
        return send({ state: error.code === 2 ? 'nolang' : 'failed' })
      }
      const text = stdout.replace(/\s+$/, '')
      send({ state: text ? 'done' : 'empty', text })
    })
  })
  void view.loadFile(path.join(ASSETS, 'ocr.html'))
}

function registerOcr() {
  ipcMain.on('ocr:copy', (event, text: unknown) => {
    if (ocrWindows.has(event.sender.id) && typeof text === 'string') clipboard.writeText(text.slice(0, 1_000_000))
  })
  ipcMain.on('ocr:close', (event) => {
    if (ocrWindows.has(event.sender.id)) BrowserWindow.fromWebContents(event.sender)?.close()
  })
}

// —— 长截图 ——

let scrollShot: {
  webContentsId: number
  finish: (action: unknown) => void
  cancel: () => void
  panel: (over: unknown) => void
  auto: (on: unknown) => void
} | null = null

/**
 * 长截图：框选窗口关掉，选区周围画一圈框，旁边一个小面板（预览、完成、发到聊天、保存、取消）。
 * 这个窗口点不到（鼠标、滚轮都穿过去，只有面板能点），用户照常滚下面的网页、文档；
 * 外壳每隔一会儿截一次选区，和上一张比，把新露出来的部分接到长图下面（stitch.ts）。Esc 取消。
 * 自动滚（autoscroll.ts）：每拼好一张给选区中间下面的窗口发一下滚轮（windows.exe wheel，不动真的鼠标），面板上可以暂停、继续
 */
async function startScrollShot(display: Electron.Display, at: Rect, lang: SnipLang, fromChat: boolean) {
  if (scrollShot) return
  const sf = display.scaleFactor
  const full = capturePixels(display)
  const crop = {
    x: Math.max(0, Math.round((at.x - display.bounds.x) * sf)),
    y: Math.max(0, Math.round((at.y - display.bounds.y) * sf)),
    width: 0,
    height: 0,
  }
  crop.width = Math.min(full.width - crop.x, Math.round(at.width * sf))
  crop.height = Math.min(full.height - crop.y, Math.round(at.height * sf))
  if (crop.width < 8 || crop.height < 40) return
  const index = screen.getAllDisplays().findIndex((d) => d.id === display.id)
  const stitcher = new Stitcher(crop.width)
  const view = new BrowserWindow({
    ...display.bounds,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    thickFrame: false,
    focusable: false, // 不抢焦点：键盘、滚轮照常给下面的程序
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'scroll-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })
  view.removeMenu()
  view.setAlwaysOnTop(true, 'screen-saver')
  view.setContentProtection(true) // 自己不出现在截图里
  view.setIgnoreMouseEvents(true, { forward: true })
  // 发滚轮的小程序一直开着（每次现开一个要 0.05 秒）；没有就只能用户自己滚
  let wheel: ChildProcess | null = null
  const exe = helperExe('windows')
  if (process.platform === 'win32' && fs.existsSync(exe)) {
    try {
      wheel = spawn(exe, ['wheel'], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
      wheel.on('error', () => (wheel = null))
      wheel.on('exit', () => (wheel = null))
    } catch {
      wheel = null
    }
  }
  const auto = new AutoScroll(at.height, wheel !== null)
  // 滚轮发到选区中间（屏幕真实像素），跳过长截图自己的窗口
  const center = screen.dipToScreenPoint({ x: at.x + at.width / 2, y: at.y + at.height / 2 })
  const skip = handleOf(view)
  const scroll = (delta: number) => {
    if (!delta || !wheel?.stdin?.writable) return
    wheel.stdin.write(`${Math.round(center.x)} ${Math.round(center.y)} ${delta} ${skip ?? ''}\n`)
  }
  let active = true
  let lastPreview = 0
  const stop = () => {
    if (!active) return
    active = false
    scrollShot = null
    globalShortcut.unregister('Escape')
    wheel?.stdin?.end()
    wheel?.kill()
    wheel = null
    if (!view.isDestroyed()) view.close()
  }
  const send = (status: string) => {
    if (view.isDestroyed()) return
    const update: Record<string, unknown> = { status, height: stitcher.height, auto: auto.on, canAuto: wheel !== null, note: auto.note }
    if (Date.now() - lastPreview > 400 && stitcher.height > 0) {
      lastPreview = Date.now()
      const p = stitcher.preview(150, 2400)
      update.preview = nativeImage.createFromBitmap(Buffer.from(p.data), { width: p.width, height: p.height }).toDataURL()
    }
    view.webContents.send('scroll:update', update)
  }
  const loop = async () => {
    const started = Date.now()
    while (active && Date.now() - started < 10 * 60 * 1000) {
      const t = Date.now()
      try {
        // Mac：用 chat-snap 截（不截长截图自己的框），比 desktopCapturer 快
        const fromMac = IS_MAC ? await macShot(display, full, [windowKey(view)]) : null
        const image =
          fromMac && fromMac !== 'denied'
            ? nativeImage.createFromBitmap(Buffer.from(fromMac.data.buffer, fromMac.data.byteOffset, fromMac.data.length), {
                width: fromMac.width,
                height: fromMac.height,
              })
            : sourceForDisplay(await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: full }), display, index)?.thumbnail
        if (image && !image.isEmpty() && active) {
          const part = image.crop(crop)
          const bitmap = part.toBitmap()
          const size = part.getSize()
          if (size.width === crop.width) {
            const result = stitcher.add({ width: size.width, height: size.height, data: new Uint8Array(bitmap.buffer, bitmap.byteOffset, bitmap.length) })
            scroll(auto.next(result))
            send(result)
          }
        }
      } catch {
        debug('scroll shot: capture failed')
      }
      await wait(Math.max(30, 160 - (Date.now() - t)))
    }
    if (active) stop()
  }
  const finish = (action: unknown) => {
    if (!active || stitcher.height === 0) return
    const what = action === 'save' ? 'save' : action === 'chat' ? 'chat' : 'copy'
    const pixels = stitcher.pixels()
    const width = stitcher.width
    const height = stitcher.height
    stop()
    const png = nativeImage.createFromBitmap(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.length), { width, height }).toPNG()
    debug('scroll shot:', what, width, 'x', height)
    if (what === 'save') void saveShot(png, lang)
    else deliverShot(png, what === 'chat' || fromChat)
  }
  scrollShot = {
    webContentsId: view.webContents.id,
    finish,
    cancel: stop,
    panel: (over) => {
      // 鼠标在面板上时让面板能点，离开了又穿透
      if (!view.isDestroyed()) view.setIgnoreMouseEvents(over !== true, { forward: true })
    },
    auto: (on) => {
      if (on === true && wheel) auto.resume()
      else auto.pause()
    },
  }
  globalShortcut.register('Escape', stop)
  view.on('closed', stop)
  view.webContents.once('did-finish-load', () => {
    view.webContents.send('scroll:init', {
      lang,
      fromChat,
      rect: { x: at.x - display.bounds.x, y: at.y - display.bounds.y, width: at.width, height: at.height },
    })
    view.setBounds(display.bounds)
    view.showInactive()
    // 等框选窗口消失再开始截
    setTimeout(() => void loop(), 150)
  })
  void view.loadFile(path.join(ASSETS, 'scroll.html'))
}

function registerScrollShot() {
  const mine = (event: IpcMainEvent) => scrollShot !== null && event.sender.id === scrollShot.webContentsId
  ipcMain.on('scroll:finish', (event, action: unknown) => {
    if (mine(event)) scrollShot?.finish(action)
  })
  ipcMain.on('scroll:cancel', (event) => {
    if (mine(event)) scrollShot?.cancel()
  })
  ipcMain.on('scroll:panel', (event, over: unknown) => {
    if (mine(event)) scrollShot?.panel(over)
  })
  ipcMain.on('scroll:auto', (event, on: unknown) => {
    if (mine(event)) scrollShot?.auto(on)
  })
}

/** 「保存」：问存到哪（默认「图片」文件夹），框选窗口已经关了，对话框正常弹在最前面 */
async function saveShot(buffer: Buffer, lang: SnipLang) {
  const result = await dialog.showSaveDialog({
    defaultPath: path.join(app.getPath('pictures'), snipFileName(lang, new Date())),
    filters: [{ name: 'PNG', extensions: ['png'] }],
  })
  if (result.canceled || !result.filePath) return
  try {
    await fs.promises.writeFile(result.filePath, buffer)
  } catch (error) {
    debug('snip: save failed', error instanceof Error ? error.message : 'unknown')
  }
}

interface SnipOverlay {
  window: BrowserWindow
  /** 窗口的位置；parts 连窗口里占大部分的那一块，慢一些 */
  setWindows: (list: Promise<Rect[]>, parts: Promise<Rect[]>) => void
  /** 截好的整屏画面，和网页回话后的语言 */
  setImage: (shot: Shot, lang: SnipLang) => void
  cancel: () => void
}

/**
 * 框选窗口：一按快捷键就建好、加载页面（不显示），和截屏同时进行。页面加载好 + 窗口位置 + 画面都到了 →
 * snip:init、snip:image；页面画好了回 snip:drawn 才显示，一出来就是定格的画面（不会先黑一下、先透明一下）
 */
/** 页面已经加载好（发过 snip:ready）的框选窗口；每次重新加载页面前去掉 */
const readyOverlays = new WeakSet<Electron.WebContents>()
ipcMain.on('snip:ready', (event) => readyOverlays.add(event.sender))

/**
 * 框选窗口只有一个，一直留着（截图快捷键开着时）：按 Alt+A 显示，Esc、完成后藏起来，不每次新建、关掉。
 * 快速来回按也只是同一个窗口在显示、隐藏，不会有新建、加载、关闭挤在一起。藏起来以后重新加载页面，下一次是干净的。
 */
let overlayWindow: BrowserWindow | null = null
let overlayKeyNow = ''
const overlayKey = (d: Electron.Display) => `${d.id} ${d.bounds.x} ${d.bounds.y} ${d.bounds.width} ${d.bounds.height} ${d.scaleFactor}`

/**
 * 窗口比屏幕矮 1 像素：和屏幕一样大的不透明窗口会被 Windows 当成全屏程序（实测「免打扰」状态变成全屏、任务栏藏起来），
 * 显示、关掉时 Windows 切换显示方式，有的屏幕会闪一下。底下那 1 像素看不出来；页面照屏幕的高度画，图不会被压扁
 */
const overlayBounds = (d: Electron.Display): Electron.Rectangle => (IS_MAC ? d.bounds : { ...d.bounds, height: d.bounds.height - 1 })

/**
 * 显示时 99% 不透明，不是 100%：Chrome、Edge、Electron 程序只有被「完全不透明」的窗口整个盖住才当自己被挡住、停下不画，
 * 截图关掉时要马上重画，会白一下、黑一下。盖在上面的是一模一样的定格画面，差 1% 看不出来
 */
const OVERLAY_OPACITY = 0.99
const REVEAL_AFTER_PAINT_MS = 60

function prepareOverlay() {
  if (snipShortcut === 'off') return
  ensureOverlay(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()))
}

/** 截完闲这么久就把框选窗口换成新的、清一次缓存 */
const RENEW_OVERLAY_AFTER_MS = 12_000
let renewOverlayTimer: NodeJS.Timeout | null = null

/**
 * 每截一次，框选页面那几张整屏大小的 canvas 会在显卡进程里留下几十 MB，重新加载页面也不还，连截 9 次实测多占 300 MB。
 * 关掉那个窗口（连它的进程）再建新的，然后告诉 Chromium「内存紧张」，它才把显卡进程里的缓存也放掉。
 * 比取屏窗口换新的（截完 10 秒）晚一点，一次清干净。只在 Windows 上做：Mac 上没试过
 */
function renewOverlayLater() {
  cancelOverlayRenewal()
  if (process.platform !== 'win32') return
  renewOverlayTimer = setTimeout(() => {
    renewOverlayTimer = null
    if (snipping) return
    dropWarmOverlay()
    prepareOverlay()
    const fresh = overlayWindow
    fresh?.webContents.once('did-finish-load', () => void releaseCaches(fresh))
  }, RENEW_OVERLAY_AFTER_MS)
}

function cancelOverlayRenewal() {
  if (renewOverlayTimer) clearTimeout(renewOverlayTimer)
  renewOverlayTimer = null
}

/** Electron 没有清显卡缓存的接口，借调试协议发一次「内存紧张」。管整个程序，从哪个窗口发都一样；失败了只是没省下来 */
async function releaseCaches(window: BrowserWindow) {
  if (window.isDestroyed()) return
  const tools = window.webContents.debugger
  try {
    tools.attach('1.3')
    await tools.sendCommand('Memory.simulatePressureNotification', { level: 'critical' })
    debug('snip: caches released')
  } catch {
    debug('snip: release caches failed')
  } finally {
    if (!window.isDestroyed() && tools.isAttached()) tools.detach()
  }
}

function dropWarmOverlay() {
  if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.destroy()
  overlayWindow = null
}

/** 这块屏用的框选窗口：没有就建；换了屏（位置、缩放变了）就挪过去、重新加载页面 */
function ensureOverlay(display: Electron.Display): BrowserWindow {
  const key = overlayKey(display)
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    if (overlayKeyNow !== key) {
      overlayKeyNow = key
      overlayWindow.setBounds(overlayBounds(display))
      reloadOverlay(overlayWindow)
    }
    return overlayWindow
  }
  overlayKeyNow = key
  overlayWindow = createOverlayWindow(overlayBounds(display))
  const created = overlayWindow
  created.on('closed', () => {
    if (overlayWindow === created) overlayWindow = null
  })
  return created
}

function reloadOverlay(overlay: BrowserWindow) {
  readyOverlays.delete(overlay.webContents)
  void overlay.loadFile(path.join(ASSETS, 'snip.html'))
}

function createOverlayWindow(bounds: Electron.Rectangle): BrowserWindow {
  const overlay = new BrowserWindow({
    ...bounds,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    enableLargerThanScreen: true,
    show: false,
    backgroundColor: '#000000',
    // 先完全透明：全屏窗口刚显示的头一两帧 Windows 画的是黑底（屏幕会黑一下、像闪了一下），显示后再变不透明
    opacity: 0,
    // 无边框窗口默认带着缩放边（WS_THICKFRAME），Windows 11 显示时会播打开的动画；截图要一下子出来
    thickFrame: false,
    // Mac：不抢焦点的浮动面板（NSPanel），显示时不把 Chat 叫到前台，关掉后键盘回到原来的程序；也能盖在全屏的程序上
    ...(IS_MAC ? { type: 'panel' as const } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'snip-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })
  overlay.removeMenu()
  overlay.setAlwaysOnTop(true, 'screen-saver')
  // Mac：每个桌面（空间）、全屏的程序上都能盖；skipTransformProcessType 不然 Electron 会把 Dock 图标藏掉
  if (IS_MAC) overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  // 缩放比不同的几块屏之间，创建时给的位置可能被系统挪一下：显示前再按那块屏的范围摆一次
  overlay.setBounds(bounds)
  void overlay.loadFile(path.join(ASSETS, 'snip.html'))
  return overlay
}

function openSnipOverlay(display: Electron.Display, initialLang: SnipLang, fromChat: boolean, pixels: Electron.Size): SnipOverlay {
  const bounds = display.bounds
  let lang = initialLang
  const overlay = ensureOverlay(display)
  let done = false
  const close = () => {
    if (done) return
    done = true
    snipping = false
    snipClosedAt = Date.now()
    ipcMain.removeListener('snip:ready', onReady)
    ipcMain.removeListener('snip:drawn', onDrawn)
    ipcMain.removeListener('snip:painted', onPainted)
    if (revealTimer) clearTimeout(revealTimer)
    ipcMain.removeListener('snip:finish', onFinish)
    ipcMain.removeListener('snip:cancel', onCancel)
    ipcMain.removeListener('snip:color', onColor)
    overlay.removeListener('closed', close)
    if (overlay.isDestroyed()) return
    // 先完全透明再藏：下次显示时不会先闪出这一次的画面。藏好以后重新加载页面，下一次是干净的
    overlay.setOpacity(0)
    overlay.hide()
    reloadOverlay(overlay)
    renewOverlayLater()
  }
  let pageReady = readyOverlays.has(overlay.webContents)
  let windows: Rect[] | null = null
  let parts: Rect[] | null = null
  let image: Shot | null = null
  let sent = false
  // 每一步到了就看看齐了没有
  const advance = () => {
    if (done || overlay.isDestroyed() || !pageReady || !windows || !image || sent) return
    sent = true
    // 全部窗口的大块已经到了就用它；没到，先用只有鼠标下那个窗口的大块的，到了再告诉页面（鼠标下的框不变，不会跳）
    if (parts && parts.length > 1) windows = parts
    snipMark('send to page')
    {
      // 框选窗口里的文字（两种语言）写在 snip.js 里，这里只告诉它用哪种
      overlay.webContents.send('snip:init', {
        lang,
        fromChat,
        windows,
        // 这台电脑能不能提取文字（ocr.exe 编出来了才有）
        ocr: fs.existsSync(helperExe(IS_MAC ? 'chat-snap' : 'ocr')),
        width: pixels.width,
        height: pixels.height,
        // 屏幕多高（CSS 像素）：窗口比屏幕矮 1 像素，页面照屏幕的高度画
        screenHeight: bounds.height,
        // 鼠标现在在哪（这块屏上的 CSS 像素）：第一帧就把鼠标下的窗口亮出来。不给的话页面要等鼠标动了才知道，
        // 先整屏压暗、下一帧那个窗口才亮，看起来闪一下
        cursor: ((c) => ({ x: c.x - bounds.x, y: c.y - bounds.y }))(screen.getCursorScreenPoint()),
      })
      const { width, height, data, rgba } = image
      overlay.webContents.send('snip:image', { lang, fromChat, width, height, bitmap: data, rgba })
    }
  }
  // 页面把画面画好了：这时才显示
  const onDrawn = (event: IpcMainEvent) => {
    if (event.sender !== overlay.webContents || done) return
    snipMark('drawn, show')
    overlay.setBounds(overlayBounds(display))
    overlay.show()
    overlay.focus()
    // 现在还完全透明：页面画到屏幕上了（snip:painted）才变看得见。藏过的窗口重新显示时头几帧可能是黑的、上一次的画面
    overlay.webContents.send('snip:shown')
    // 页面一直不回话（卡住了）也不能一直透明着
    revealTimer = setTimeout(reveal, 500)
  }
  let revealTimer: NodeJS.Timeout | null = null
  const reveal = () => {
    if (revealTimer) clearTimeout(revealTimer)
    revealTimer = null
    if (done || overlay.isDestroyed() || !overlay.isVisible()) return
    snipMark('visible')
    overlay.setOpacity(OVERLAY_OPACITY)
  }
  const onPainted = (event: IpcMainEvent) => {
    // 页面说画好了，屏幕上未必已经换上：藏过又显示的窗口，录屏实测再等 30 毫秒 60 次里还有 13 帧全黑，50 毫秒 0 帧，留点余量
    if (event.sender === overlay.webContents) setTimeout(reveal, REVEAL_AFTER_PAINT_MS)
  }
  const onReady = (event: IpcMainEvent) => {
    if (event.sender !== overlay.webContents) return
    snipMark('page ready')
    pageReady = true
    advance()
  }
  const onFinish = (event: IpcMainEvent, action: unknown, png: unknown, rect: unknown) => {
    if (event.sender !== overlay.webContents) return
    const what = parseSnipAction(action)
    close()
    if (what === 'scroll') {
      const at = parsePinRect(rect, bounds)
      if (at) void startScrollShot(display, at, lang, fromChat)
      return
    }
    if (!what || !isPngBytes(png)) return
    const buffer = Buffer.from(png)
    debug('snip:', what, buffer.length, 'bytes')
    if (what === 'save') return void saveShot(buffer, lang)
    if (what === 'pin') {
      const at = parsePinRect(rect, bounds)
      if (at) openPin(buffer, at, lang)
      return
    }
    if (what === 'ocr') return void openOcr(buffer, lang)
    deliverShot(buffer, what === 'chat' || fromChat)
  }
  const onCancel = (event: IpcMainEvent) => {
    if (event.sender === overlay.webContents) close()
  }
  const onColor = (event: IpcMainEvent, value: unknown) => {
    if (event.sender !== overlay.webContents) return
    close()
    const hex = parseHexColor(value)
    if (!hex) return
    clipboard.writeText(hex)
    showColorCopied(display, lang)
  }
  ipcMain.on('snip:ready', onReady)
  ipcMain.on('snip:drawn', onDrawn)
  ipcMain.on('snip:painted', onPainted)
  ipcMain.on('snip:finish', onFinish)
  ipcMain.on('snip:cancel', onCancel)
  ipcMain.on('snip:color', onColor)
  overlay.on('closed', close)
  return {
    window: overlay,
    setWindows: (pending, more) => {
      // 列窗口出错、超时会给空的：至少有整块屏
      void pending.then((list) => {
        windows = list.length ? list : [{ x: 0, y: 0, width: bounds.width, height: bounds.height }]
        snipMark('windows')
        advance()
      })
      void more.then((list) => {
        parts = list
        snipMark('parts')
        if (sent && list.length > 1 && !done && !overlay.isDestroyed()) overlay.webContents.send('snip:windows', list)
        advance()
      })
    },
    setImage: (shot, fresh) => {
      lang = fresh
      image = shot
      advance()
    },
    cancel: close,
  }
}



