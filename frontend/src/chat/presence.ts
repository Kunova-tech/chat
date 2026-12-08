import type { TFunction } from 'i18next'
import type { PresenceStatus } from '../api/conversations'
import { formatListTime } from '../lib/format'

/** 状态的文字：在线 / 离开 / 离线（读屏软件也读这个，不只靠点的颜色） */
export const presenceLabel = (status: PresenceStatus, t: TFunction) =>
  status === 'online' ? t('chat.online') : status === 'away' ? t('chat.away') : t('chat.offline')

/**
 * 离线的人「最后在线」多久以前（像 Telegram）：一分钟内「刚刚」，一小时内「N 分钟前」，今天、昨天给时刻，更早只给日期。
 * 时间在未来（两边时钟不准）也当「刚刚」。now 只给测试用
 */
export function lastSeenLabel(iso: string, lang: string, t: TFunction, now = new Date()) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return t('chat.offline')
  const minutes = Math.floor((now.getTime() - d.getTime()) / 60_000)
  const time = () =>
    new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(now) - day(d)) / 86_400_000)
  const when =
    minutes < 1
      ? t('chat.lastSeenJustNow')
      : minutes < 60
        ? t('chat.lastSeenMinutes', { count: minutes })
        : days === 0
          ? t('chat.lastSeenToday', { time: time() })
          : days === 1
            ? t('chat.lastSeenYesterday', { time: time() })
            : formatListTime(iso, lang, '', now)
  return t('chat.lastSeen', { when })
}

/** 头像角上的小圆点：绿 is-online，黄 is-away，灰什么都不加 */
export const presenceDotClass = (status: PresenceStatus) => `presence-dot${status === 'offline' ? '' : ` is-${status}`}`
