// 安卓 App 里：登录后登记推送 token，推送服务换 token 时重新登记，点了通知时跳到那个会话，系统来电界面点了接听时接通话
import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import { useCallStore } from '../calls/callStore'
import { native, type ChatNativeBridge, type ListenerHandle } from './bridge'
import { registerNativePush, saveToken } from './nativePush'
import { clearShared } from './sharedItems'

/** 外壳只给站内路径（/ 开头，不是 //），这里再看一遍 */
export const isSitePath = (url: string) => url.startsWith('/') && !url.startsWith('//') && !url.includes('\\')

// 「跳到哪」只监听一次、一直不取消：外壳把冷启动时（点通知打开 App）的地址只交给第一个监听者，
// 页面卸载再挂载（开发时 React 会挂两次）时如果跟着取消，那次跳转就丢了。没人接的地址先存着，页面挂上后再跳
let listeningOn: ChatNativeBridge | undefined
let pending: string | null = null
let go: ((url: string) => void) | null = null

function listenForNavigation(bridge: ChatNativeBridge) {
  if (listeningOn === bridge) return
  listeningOn = bridge
  pending = null
  void bridge.addListener('navigate', ({ url }) => {
    if (!isSitePath(url)) return
    // 又分享进来一次：忘掉上次没发的，分享页重新向外壳要
    if (url === '/share') clearShared()
    if (go) go(url)
    else pending = url
  })
}

// 系统来电界面上点的「接听」「拒绝」：和跳转一样只监听一次、一直不取消（冷启动点接听时外壳只交给第一个监听者）。
// 接听交给 callStore（同一个通话只 join 一次，call.ringing 先到后到都一样）；拒绝外壳已经告诉后端了，网页只停止响铃
let callsOn: ChatNativeBridge | undefined

function listenForCalls(bridge: ChatNativeBridge) {
  if (callsOn === bridge) return
  callsOn = bridge
  void bridge.addListener('call', ({ action, callId }) => {
    // 开发版的模拟来电：后端没有这个通话
    if (!callId || callId.startsWith('debug-')) return
    if (action === 'accept') void useCallStore.getState().accept(callId)
    else useCallStore.getState().stopRinging(callId)
  })
}

/** Capacitor 有时直接给 { remove }，有时给 Promise：都包成 Promise 再取消 */
const removeListener = (handle: Promise<ListenerHandle> | ListenerHandle) =>
  Promise.resolve(handle)
    .then((h) => h.remove())
    .catch(() => undefined)

export function useNativeIntegration() {
  const navigate = useNavigate()

  useEffect(() => {
    if (!native) return
    listenForNavigation(native)
    listenForCalls(native)
    go = (url) => navigate(url)
    if (pending) {
      navigate(pending)
      pending = null
    }
    return () => {
      go = null
    }
  }, [navigate])

  useEffect(() => {
    if (!native?.getPushToken) return
    // 第一次会弹通知权限；拒绝了也不影响用，通知设置里会写原因
    registerNativePush().catch(() => undefined)
    const handle = native.addListener('pushToken', ({ provider, token, sandbox }) =>
      saveToken(provider, token, sandbox).catch(() => undefined),
    )
    return () => void removeListener(handle)
  }, [])
}
