// 手机 App 的原生推送：把这台手机的 token 登记到后端，退出登录前删掉（docs/events.md「原生推送（安卓）」「原生推送（iPhone）」）。
// iPhone 有两个 token：普通推送（apns）和来电用的 VoIP 推送（apns_voip），都登记
import { post } from '../api/client'
import { native, type NativePushKind } from './bridge'

export type NativePushState =
  | { provider: 'fcm' | 'hms' | 'apns' }
  | { provider: 'none'; reason: 'no-services' | 'denied' | 'not-configured' }

/** 这次打开 App 登记过的 token，退出登录时删它们 */
const registered = new Set<string>()

/** 要 token 并登记。浏览器里、旧外壳里返回 null */
export async function registerNativePush(): Promise<NativePushState | null> {
  if (!native?.getPushToken) return null
  const result = await native.getPushToken()
  if (result.provider === 'none') return { provider: 'none', reason: result.reason }
  if (result.provider === 'apns') {
    await saveToken('apns', result.token, result.sandbox)
    if (result.voipToken) await saveToken('apns_voip', result.voipToken, result.sandbox)
  } else {
    await saveToken(result.provider, result.token)
  }
  return { provider: result.provider }
}

/** sandbox 只有 iPhone 有：苹果的测试环境（Xcode 直接装的开发版） */
export async function saveToken(provider: NativePushKind, token: string, sandbox?: boolean) {
  const info = await native?.getInfo().catch(() => null)
  await post<void>('/api/notifications/devices', {
    provider,
    token,
    appVersion: info?.version,
    ...(sandbox === undefined ? {} : { sandbox }),
  })
  registered.add(token)
}

/** 退出登录前：删掉这台手机，下一个在这台手机上登录的人不会收到你的通知。删失败也继续退出 */
export async function unregisterNativePush() {
  const tokens = [...registered]
  registered.clear()
  await Promise.all(tokens.map((token) => post<void>('/api/notifications/devices/remove', { token }).catch(() => undefined)))
}
