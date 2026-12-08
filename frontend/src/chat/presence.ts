import type { TFunction } from 'i18next'
import type { PresenceStatus } from '../api/conversations'

/** 状态的文字：在线 / 离开 / 离线（读屏软件也读这个，不只靠点的颜色） */
export const presenceLabel = (status: PresenceStatus, t: TFunction) =>
  status === 'online' ? t('chat.online') : status === 'away' ? t('chat.away') : t('chat.offline')

/**
 * 离线的人「最后在线」多久以前：一分钟内「刚刚」，一小时内「N 分钟前」，一天内「N 小时前」，再早「N 天前」（都往下取整）。
 * 时间在未来（两边时钟不准）也当「刚刚」。now 只给测试用
 */
export function lastSeenLabel(iso: string, t: TFunction, now = new Date()) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return t('chat.offline')
  const minutes = Math.floor((now.getTime() - d.getTime()) / 60_000)
  const when =
    minutes < 1
      ? t('chat.lastSeenJustNow')
      : minutes < 60
        ? t('chat.lastSeenMinutes', { count: minutes })
        : minutes < 24 * 60
          ? t('chat.lastSeenHours', { count: Math.floor(minutes / 60) })
          : t('chat.lastSeenDays', { count: Math.floor(minutes / (24 * 60)) })
  return t('chat.lastSeen', { when })
}

/** 头像角上的小圆点：绿 is-online，黄 is-away，灰什么都不加 */
export const presenceDotClass = (status: PresenceStatus) => `presence-dot${status === 'offline' ? '' : ` is-${status}`}`
