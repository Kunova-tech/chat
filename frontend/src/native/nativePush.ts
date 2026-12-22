// 安卓 App 的原生推送：把这台手机的 token 登记到后端，退出登录前删掉（docs/events.md「原生推送（安卓）」）
import { post } from '../api/client'
import { native } from './bridge'

export type NativePushState = { provider: 'fcm' | 'hms' } | { provider: 'none'; reason: 'no-services' | 'denied' | 'not-configured' }

/** 登记过的 token，退出登录时删它。也存在这台手机上：断网时退出删不掉，关掉 App 再开还能接着删 */
const KEY = 'chat:native-push-token'
let registered: string | null = null

function remember(token: string | null) {
  registered = token
  try {
    if (token) localStorage.setItem(KEY, token)
    else localStorage.removeItem(KEY)
  } catch {
    // 存不了就只在内存里记
  }
}

function remembered() {
  try {
    return registered ?? localStorage.getItem(KEY)
  } catch {
    return registered
  }
}

/** 要 token 并登记。浏览器里、旧外壳里返回 null */
export async function registerNativePush(): Promise<NativePushState | null> {
  if (!native?.getPushToken) return null
  const result = await native.getPushToken()
  if (result.provider === 'none') return { provider: 'none', reason: result.reason }
  await saveToken(result.provider, result.token)
  return { provider: result.provider }
}

export async function saveToken(provider: 'fcm' | 'hms', token: string) {
  const info = await native?.getInfo().catch(() => null)
  await post<void>('/api/notifications/devices', { provider, token, appVersion: info?.version })
  remember(token)
}

/** 退出登录前：删掉这台手机，下一个在这台手机上登录的人不会收到你的通知。删失败也继续退出，token 留着，还没退成的话再退时接着删 */
export async function unregisterNativePush() {
  const token = remembered()
  if (!token) return
  try {
    await post<void>('/api/notifications/devices/remove', { token })
  } catch {
    return
  }
  // 等的时候又登记了新的：留着新的
  if (remembered() === token) remember(null)
}
