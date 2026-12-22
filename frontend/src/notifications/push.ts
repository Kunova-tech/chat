// 这台设备的浏览器推送：订阅、取消、页面打开时补报给服务器
import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import { api, post } from '../api/client'

export type PushState = 'unsupported' | 'insecure' | 'denied' | 'on' | 'off'

/** 浏览器只在 https 或 localhost 下提供 service worker 和推送 */
function supported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const ready = navigator.serviceWorker.ready
  const timeout = new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('no service worker')), 10_000))
  return Promise.race([ready, timeout])
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!supported() || !window.isSecureContext) return null
  const reg = await navigator.serviceWorker.getRegistration()
  return (await reg?.pushManager.getSubscription()) ?? null
}

export async function pushState(): Promise<PushState> {
  if (!window.isSecureContext) return 'insecure'
  if (!supported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  if (Notification.permission !== 'granted') return 'off'
  return (await currentSubscription()) ? 'on' : 'off'
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array) {
  if (!a || a.byteLength !== b.length) return false
  const view = new Uint8Array(a)
  return view.every((x, i) => x === b[i])
}

const report = (sub: PushSubscription) => post<void>('/api/notifications/subscriptions', sub.toJSON())

/**
 * 在设置里自己关掉了推送的人（用户 id，存在这台设备上）：页面打开时不替他重新订阅。
 * 退出登录时的取消不算，下次登录照样接着收
 */
const OFF_KEY = 'chat:push-off'

function turnedOff(userId: string | undefined) {
  try {
    return userId !== undefined && localStorage.getItem(OFF_KEY) === userId
  } catch {
    return false
  }
}

/** 打开通知：要权限、订阅、告诉服务器。返回最后的状态 */
export async function enablePush(): Promise<PushState> {
  const state = await pushState()
  if (state === 'insecure' || state === 'unsupported' || state === 'denied') return state
  if ((await Notification.requestPermission()) !== 'granted') return 'denied'
  const reg = await registration()
  const { publicKey } = await api<{ publicKey: string }>('/api/notifications/push-key')
  const key = keyBytes(publicKey)
  let sub = await reg.pushManager.getSubscription()
  // 服务器换过密钥的话旧订阅不能用了，重新订阅
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe()
    sub = null
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  await report(sub)
  try {
    localStorage.removeItem(OFF_KEY)
  } catch {
    // 存不了的浏览器里也没记过
  }
  return 'on'
}

/** 在设置里自己关掉：记住，以后打开页面也不再订阅，直到他自己打开 */
export async function turnOffPush(userId: string | undefined): Promise<void> {
  try {
    if (userId) localStorage.setItem(OFF_KEY, userId)
  } catch {
    // 记不住：下次打开页面还会订阅，和以前一样
  }
  await disablePush()
}

/** 关掉这台设备的通知（退出登录时也调，免得下一个用这台电脑的人收到你的消息） */
export async function disablePush(): Promise<void> {
  const sub = await currentSubscription()
  if (!sub) return
  await post<void>('/api/notifications/subscriptions/remove', { endpoint: sub.endpoint }).catch(() => undefined)
  await sub.unsubscribe().catch(() => undefined)
}

export const sendTestPush = () => post<{ sent: number }>('/api/notifications/test')

/**
 * 页面打开时：已经订阅了就再报给服务器一次（服务器可能删过失效的订阅，或者这台电脑换了账号登录）；
 * 点了通知、页面已经开着时，service worker 发消息让页面跳到对应的会话。
 */
export function usePushSubscriptionRefresh(userId?: string) {
  const navigate = useNavigate()
  useEffect(() => {
    if (!supported() || !window.isSecureContext) return
    if (Notification.permission === 'granted') {
      // 允许过通知、订阅却没了（iPhone 的 Safari 会悄悄取消订阅）：重新订阅，不用用户再去设置里开一次
      void currentSubscription()
        .then(async (sub) => {
          // 自己关掉的（关的时候没退订成就再退一次）
          if (turnedOff(userId)) await disablePush()
          else if (sub) await report(sub)
          else await enablePush()
        })
        .catch(() => undefined)
    }
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: string; url?: string } | null
      if (data?.type === 'chat:navigate' && typeof data.url === 'string' && data.url.startsWith('/')) navigate(data.url)
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [navigate, userId])
}
