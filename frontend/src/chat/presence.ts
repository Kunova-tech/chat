import type { TFunction } from 'i18next'
import type { PresenceStatus } from '../api/conversations'

/** 状态的文字：在线 / 离开 / 离线（读屏软件也读这个，不只靠点的颜色） */
export const presenceLabel = (status: PresenceStatus, t: TFunction) =>
  status === 'online' ? t('chat.online') : status === 'away' ? t('chat.away') : t('chat.offline')

/** 头像角上的小圆点：绿 is-online，黄 is-away，灰什么都不加 */
export const presenceDotClass = (status: PresenceStatus) => `presence-dot${status === 'offline' ? '' : ` is-${status}`}`
