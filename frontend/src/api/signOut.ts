// 退出登录要服务器确认才算数：浏览器里的登录 Cookie 页面删不掉，只有服务器能让它失效。
// 断网、服务器出错时先记下「还没退成」（localStorage，刷新、关掉再开都在），页面当成已经退出，
// 登录页上隔几秒再告诉服务器一次，直到成功。不然刷新一下又登录着，公用电脑上下一个人就看得到。
import { create } from 'zustand'
import { unregisterNativePush } from '../native/nativePush'
import { disablePush } from '../notifications/push'
import { ApiError, api } from './client'

const KEY = 'chat:sign-out-pending'
/** 告诉服务器最多等这么久，网络卡住时不让人一直等着 */
const TIMEOUT_MS = 10_000

function saved(): boolean | null {
  try {
    return localStorage.getItem(KEY) !== null
  } catch {
    return null
  }
}

/** 登录页看它显示提示。以 localStorage 里的为准（别的标签页可能已经重新登录了），用不了时才只看内存 */
export const useSignOutPending = create<{ pending: boolean }>()(() => ({ pending: saved() ?? false }))

export function signOutPending(): boolean {
  const pending = saved() ?? useSignOutPending.getState().pending
  if (pending !== useSignOutPending.getState().pending) useSignOutPending.setState({ pending })
  return pending
}

function setPending(pending: boolean) {
  try {
    if (pending) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    // 存不了就只在内存里记
  }
  useSignOutPending.setState({ pending })
}

let running: Promise<void> | null = null
/** 正在登录：这时不能再发退出，会把刚登录的也退掉 */
let signingIn = false

/** 退出前的收尾（挂断、取消推送）：出错或卡住都不能耽误告诉服务器退出 */
const CLEANUP_MS = 5_000
export const quietly = (work: () => Promise<unknown>) =>
  Promise.race([work().catch(() => undefined), new Promise((r) => setTimeout(r, CLEANUP_MS))])

async function tellServer() {
  // 先取消这台设备的通知（要还登录着才行），不然下一个用这台设备的人会收到你的消息推送。断网没取消成的，再退时一起再取消
  await Promise.all([quietly(disablePush), quietly(unregisterNativePush)])
  const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(TIMEOUT_MS) : undefined
  try {
    await api<void>('/api/auth/logout', { method: 'POST', signal })
  } catch (e) {
    // 401：服务器那边本来就没登录，也算退成了
    if (!(e instanceof ApiError && e.status === 401)) return
  }
  setPending(false)
}

/** 还没退成的话再告诉服务器一次。不会抛错；同时叫几次只发一个请求 */
export function finishSignOut(): Promise<void> {
  if (running) return running
  if (signingIn || !signOutPending()) return Promise.resolve()
  running = tellServer().finally(() => {
    running = null
  })
  return running
}

/** 退出登录：先记下来再告诉服务器，没成的由登录页接着试 */
export function signOut(): Promise<void> {
  setPending(true)
  return finishSignOut()
}

/** 登录：等正在发的退出先完；登录成功后浏览器里已经是新的登录，上一个不用再退 */
export async function signIn<T>(request: () => Promise<T>): Promise<T> {
  signingIn = true
  try {
    await running
    const result = await request()
    setPending(false)
    return result
  } finally {
    signingIn = false
  }
}
