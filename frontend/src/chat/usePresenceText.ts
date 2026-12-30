import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAllLastSeen, useLastSeen, usePresence, type PresenceStatus } from '../api/conversations'
import { lastSeenLabel, presenceLabel, useStatusOf } from './presence'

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
 * 一个同事的状态文字：离线时写「最后在线：5 分钟前」（像 Teams、Telegram），每分钟更新；没记过才写「离线」。
 * 私聊顶部（手机上资料页也是这一句）、详情面板、资料卡用。enabled 是 false（停用的账号、不是私聊、自己）时不去查时间
 */
export function usePresenceText(userId: string | undefined, status: PresenceStatus, enabled = true) {
  const { t } = useTranslation()
  // 在线名单还没拉到时谁都像离线：等拉到了再查，免得在线的人闪一下「最后在线」
  const known = usePresence().isSuccess
  const wanted = enabled && known && status === 'offline' && userId !== undefined
  const lastSeen = useLastSeen(userId ?? '', wanted).data
  const now = useMinuteClock(wanted && !!lastSeen)
  return wanted && lastSeen ? lastSeenLabel(lastSeen, t, now) : presenceLabel(status, t)
}

/** 成员名单用：离线的人「最后在线：5 分钟前」，每分钟更新；在线的、没记过的是 null。enabled 是 false（名单没打开）时不去查 */
export function useLastSeenTexts(enabled = true) {
  const { t } = useTranslation()
  const statusOf = useStatusOf()
  const wanted = usePresence().isSuccess && enabled
  const all = useAllLastSeen(wanted).data
  const now = useMinuteClock(wanted && !!all)
  return (userId: string): string | null => {
    const at = wanted && statusOf(userId) === 'offline' ? all?.[userId] : undefined
    return at ? lastSeenLabel(at, t, now) : null
  }
}
