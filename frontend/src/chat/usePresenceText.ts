import type { TFunction } from 'i18next'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAllLastSeen, useLastSeen, usePresence, type PresenceStatus } from '../api/conversations'
import { lastSeenLabel, presenceLabel, useStatusOf } from './presence'

/** 自己设的、状态本身要写出来的：人可能正在用，也可能不在 */
const chosen = (status: PresenceStatus | undefined) => status === 'busy' || status === 'dnd' || status === 'brb'

/** 除了在线，都写最后在线时间（用户 2026-12-30 定的，统一）：离开、离线只写时间，忙碌这些写「忙碌 · 最后在线：5 分钟前」 */
const withLastSeen = (status: PresenceStatus, at: string, t: TFunction, now: Date) =>
  chosen(status) ? `${presenceLabel(status, t)} · ${lastSeenLabel(at, t, now)}` : lastSeenLabel(at, t, now)

/** 现在的时间，running 时每分钟更新一次 */
export function useMinuteClock(running: boolean) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(timer)
  }, [running])
  return now
}

/**
 * 一个同事的状态文字：不是在线时带「最后在线：5 分钟前」，每分钟更新；没记过才只写状态。
 * 私聊顶部（手机上资料页也是这一句）、详情面板、资料卡用。enabled 是 false（停用的账号、不是私聊、自己）时不去查时间
 */
export function usePresenceText(userId: string | undefined, status: PresenceStatus, enabled = true) {
  const { t } = useTranslation()
  // 在线名单还没拉到时谁都像离线：等拉到了再查，免得在线的人闪一下「最后在线」
  const known = usePresence().isSuccess
  const wanted = enabled && known && status !== 'online' && userId !== undefined
  const lastSeen = useLastSeen(userId ?? '', wanted, chosen(status)).data
  const now = useMinuteClock(wanted && !!lastSeen)
  return wanted && lastSeen ? withLastSeen(status, lastSeen, t, now) : presenceLabel(status, t)
}

/** 成员名单用：不是在线的人「最后在线：5 分钟前」，每分钟更新；在线的、没记过的是 null。enabled 是 false（名单没打开）时不去查 */
export function useLastSeenTexts(enabled = true) {
  const { t } = useTranslation()
  const statusOf = useStatusOf()
  const presence = usePresence()
  const wanted = presence.isSuccess && enabled
  const all = useAllLastSeen(wanted, Object.values(presence.data ?? {}).some(chosen)).data
  const now = useMinuteClock(wanted && !!all)
  return (userId: string): string | null => {
    const status = statusOf(userId)
    const at = wanted && status !== 'online' ? all?.[userId] : undefined
    return at ? withLastSeen(status, at, t, now) : null
  }
}
