// 新版本上线后，开着的页面也要换上新版本，尤其是一直开着、从不刷新的桌面版窗口。
// service worker 只在刷新页面时才去问有没有新版本，所以这里定时问；新版本接管页面后，旧页面里的代码还是旧的，要刷新一次。
import { create } from 'zustand'
import { useAttachmentDrafts } from '../chat/attachmentDrafts'
import { useMessageStore } from '../chat/messageStore'
import { hasTextDrafts } from '../chat/textDrafts'

/** 多久问一次服务器有没有新版本 */
export const CHECK_EVERY_MS = 30 * 60_000
/** 窗口回到前台时，离上次问过了这么久就再问一次 */
export const CHECK_ON_RETURN_AFTER_MS = 5 * 60_000

/** ready：新版本已经接管了页面，等刷新 */
export const useAppUpdate = create<{ ready: boolean }>(() => ({ ready: false }))

/** 刷新会丢掉的东西：打了一半的字、还没发出去的消息、正在传或还没发的文件、点了发送在等上传的消息 */
export function hasUnsavedWork(): boolean {
  const pending = Object.values(useMessageStore.getState().pending).some((list) => list.length > 0)
  const { byConversation, queued } = useAttachmentDrafts.getState()
  const files = [...Object.values(byConversation), ...Object.values(queued)].some((list) => list.length > 0)
  return pending || files || hasTextDrafts()
}

/**
 * 新版本接管了页面：没人在看、也没有会丢的东西，就直接刷新；
 * 不然在顶部提示（UpdateBanner），等切到别的窗口或最小化以后再悄悄刷新，不会在人打字时突然刷新。
 */
export function onNewVersion(reload: () => void = () => window.location.reload()) {
  useAppUpdate.setState({ ready: true })
  const tryReload = () => {
    if (document.visibilityState !== 'hidden' || hasUnsavedWork()) return false
    reload()
    return true
  }
  if (tryReload()) return
  const onVisibility = () => {
    if (tryReload()) document.removeEventListener('visibilitychange', onVisibility)
  }
  document.addEventListener('visibilitychange', onVisibility)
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

/** 页面入口脚本的地址：打包后是带内容指纹的 /assets/index-xxxx.js，换了版本就不一样 */
function entryScript(doc: ParentNode): string | null {
  return doc.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null
}

/**
 * 关于页的「检查更新」：问服务器现在上线的页面，和手上的比一比，不一样就换上新版本、刷新。
 * 专门给 iPhone 这类把旧版本一直留在缓存里的情况：不用再去删网站数据。
 * 页面地址带上随机参数，service worker 的缓存认不出来，一定走网络。
 */
export async function checkForUpdateNow(reload: () => void = () => window.location.reload()): Promise<CheckResult> {
  let live: string | null
  try {
    const res = await fetch(`/?check=${Date.now()}`, { cache: 'no-store', credentials: 'same-origin' })
    if (!res.ok) return 'failed'
    live = entryScript(new DOMParser().parseFromString(await res.text(), 'text/html'))
  } catch {
    return 'failed'
  }
  if (!live) return 'failed'
  if (live === entryScript(document)) return 'latest'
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
