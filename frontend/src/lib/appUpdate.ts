// 新版本上线后，开着的页面也要换上新版本，尤其是一直开着、从不刷新的桌面版窗口。
// service worker 只在刷新页面时才去问有没有新版本，所以这里定时问；新版本接管页面后，旧页面里的代码还是旧的，要刷新一次。
import { create } from 'zustand'
import { useCallStore } from '../calls/callStore'
import { useAttachmentDrafts } from '../chat/attachmentDrafts'
import { useMessageStore } from '../chat/messageStore'
import { hasTextDrafts } from '../chat/textDrafts'
import { VoiceRecorder } from '../chat/voice'
import { hasActiveUploads } from '../files/drive/uploads'

/** 多久问一次服务器有没有新版本 */
export const CHECK_EVERY_MS = 30 * 60_000
/** 窗口回到前台时，离上次问过了这么久就再问一次 */
export const CHECK_ON_RETURN_AFTER_MS = 5 * 60_000

/** 窗口切走这么久才自己刷新：手机上选照片、拍照也会让页面「切走」一下，马上刷新会丢掉刚选的 */
export const RELOAD_AFTER_HIDDEN_MS = 60_000

/** ready：新版本已经接管了页面，等刷新 */
export const useAppUpdate = create<{ ready: boolean }>(() => ({ ready: false }))

/** 还没发出去的消息、正在传或还没发的文件、点了发送在等上传的消息 */
export function hasUnsent(): boolean {
  const pending = Object.values(useMessageStore.getState().pending).some((list) => list.length > 0)
  const { byConversation, queued } = useAttachmentDrafts.getState()
  const files = [...Object.values(byConversation), ...Object.values(queued)].some((list) => list.length > 0)
  return pending || files
}

/** 刷新会丢掉的东西：上面那些，加上打了一半的字 */
export const hasUnsavedWork = () => hasUnsent() || hasTextDrafts()

/** 正在做、一刷新就断的事：通话（或正在响铃）、录音、往网盘传文件、开着弹窗（可能填了一半）、在编辑文件 */
export function isBusy(): boolean {
  const { current, incoming, accepting } = useCallStore.getState()
  return !!(current || incoming || accepting) || VoiceRecorder.recording || hasActiveUploads() || !!document.querySelector('dialog[open], .file-pane-editor')
}

/** 桌面版想自己重启装新版本时来问。只打了一半的字不算忙：存在本机，重启后还在；算进来的话留着草稿的人永远装不上 */
export const isBusyForRestart = () => isBusy() || hasUnsent()

/**
 * 新版本接管了页面：提示一下（电脑上是头像旁边的 UpdateCard，手机上是顶部的 UpdateBanner），人不点的话，等切到别的窗口或最小化满一分钟、
 * 没有会丢的东西、也没在通话这些时悄悄刷新；有就过一分钟再看，不会在人用着的时候突然刷新。
 */
export function onNewVersion(reload: () => void = () => window.location.reload()) {
  useAppUpdate.setState({ ready: true })
  let timer: ReturnType<typeof setInterval> | undefined
  const stop = () => {
    clearInterval(timer)
    timer = undefined
  }
  const onVisibility = () => {
    if (document.visibilityState !== 'hidden') return stop()
    timer ??= setInterval(() => {
      if (hasUnsavedWork() || isBusy()) return
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
      reload()
    }, RELOAD_AFTER_HIDDEN_MS)
  }
  document.addEventListener('visibilitychange', onVisibility)
  onVisibility()
}

/** 定时问一次有没有新版本；窗口回到前台、离上次问过了一阵子，也问一次 */
export function watchForUpdates(check: () => void, now: () => number = Date.now) {
  let last = now()
  const run = () => {
    last = now()
    check()
  }
  const timer = setInterval(run, CHECK_EVERY_MS)
  const onVisibility = () => {
    if (document.visibilityState === 'visible' && now() - last >= CHECK_ON_RETURN_AFTER_MS) run()
  }
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}

/** 「检查更新」的结果：updating 发现新版本、马上刷新；latest 已经是最新；failed 连不上服务器 */
export type CheckResult = 'updating' | 'latest' | 'failed'

/** 新的 service worker 最多等这么久接管页面，等不到也照样换 */
export const TAKEOVER_WAIT_MS = 8_000

/** 页面要的脚本和样式：打包后文件名带内容指纹（/assets/index-xxxx.js），内容变了名字就不一样 */
const assetsOf = (doc: ParentNode) =>
  [...doc.querySelectorAll('script[type="module"][src], link[rel="modulepreload"][href], link[rel="stylesheet"][href]')]
    .map((el) => el.getAttribute('src') ?? el.getAttribute('href') ?? '')

/**
 * 这个地址给的页面，和手上的是不是同一份代码。只改了后端、文档的部署，页面文件一个都不变。
 * 手上的页面可能多出用到时才下载的几个，所以只看它要的是不是手上都有。问不到抛错
 */
async function samePage(url: string): Promise<boolean> {
  const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const live = assetsOf(new DOMParser().parseFromString(await res.text(), 'text/html'))
  if (live.length === 0) throw new Error('no assets')
  const mine = new Set(assetsOf(document))
  return live.every((asset) => mine.has(asset))
}

/**
 * service worker 换了新的：页面代码真的变了才提示、刷新；问不到就当变了。
 * /index.html 由刚接管的 service worker 从它预先下好的新版本里给，不走网络：
 * 部署时新旧两个网页服务同时在，去问服务器可能问到旧的那个，会误以为没变
 */
export async function onTakeover(notify: () => void = onNewVersion) {
  if (await samePage('/index.html').catch(() => false)) return
  notify()
}

/**
 * 关于页的「检查更新」：问服务器现在上线的页面，和手上的比一比，不一样就换上新版本、刷新。
 * 专门给 iPhone 这类把旧版本一直留在缓存里的情况：不用再去删网站数据。
 */
export async function checkForUpdateNow(reload: () => void = () => window.location.reload()): Promise<CheckResult> {
  try {
    // 带上随机参数，service worker 的缓存认不出来，一定走网络
    if (await samePage(`/?check=${Date.now()}`)) return 'latest'
  } catch {
    return 'failed'
  }
  await takeNewVersion()
  reload()
  return 'updating'
}

/**
 * 让新的 service worker 下载新版本、接管页面；等不到（比如旧的卡住了），就把旧版本的预缓存删掉，
 * 刷新时页面直接从网络拿。不注销 service worker：注销了浏览器推送的订阅也跟着没了。表情图片的缓存留着。
 */
async function takeNewVersion() {
  const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null
  const registration = await sw?.getRegistration().catch(() => undefined)
  if (sw && registration) {
    const tookOver = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), TAKEOVER_WAIT_MS)
      sw.addEventListener(
        'controllerchange',
        () => {
          clearTimeout(timer)
          resolve(true)
        },
        { once: true },
      )
    })
    await registration.update().catch(() => undefined)
    if (await tookOver) return
  }
  if (typeof caches === 'undefined') return
  const names = await caches.keys().catch(() => [] as string[])
  await Promise.all(names.filter((name) => name.includes('precache')).map((name) => caches.delete(name).catch(() => false)))
}
