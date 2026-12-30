import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLastSeen, usePresence, type PresenceStatus } from '../api/conversations'
import { lastSeenLabel, presenceLabel } from './presence'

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
