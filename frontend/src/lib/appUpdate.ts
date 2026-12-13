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
