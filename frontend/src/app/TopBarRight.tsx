import { useTranslation } from 'react-i18next'
import { Link, useMatch } from 'react-router'
import { useMe } from '../api/account'
import { useActivityUnread } from '../api/activity'
import { usePresenceOf } from '../api/conversations'
import { presenceLabel } from '../chat/presence'
import { Avatar } from '../ui/Avatar'
import { BellIcon } from '../ui/icons'

/**
 * 顶栏右边（2026-12 改版草图）：铃铛去「动态」（带未读数），自己的在线状态，头像进设置。
 * 网页的顶栏和桌面版的标题栏都放这一组
 */
export function TopBarRight() {
  const { t } = useTranslation()
  const me = useMe().data
  const unread = useActivityUnread()
  const status = usePresenceOf(me?.id)
  const inSettings = useMatch('/settings/*') !== null
  if (!me) return <span />
  return (
    <div className="titlebar-right">
      <Link
        to="/activity"
        className="titlebar-bell"
        title={t('activity.title')}
        aria-label={unread ? `${t('activity.title')}${t('chat.unreadSuffix')}` : t('activity.title')}
      >
        <BellIcon />
        {unread > 0 && <span className="titlebar-bell-count">{unread > 99 ? '99+' : unread}</span>}
      </Link>
      <span className={`titlebar-presence is-${status}`}>
        <span className="titlebar-presence-dot" aria-hidden="true" />
        {presenceLabel(status, t)}
      </span>
      <Link
        to="/settings/profile"
        className={`titlebar-me${inSettings ? ' is-current' : ''}`}
        title={t('settings.meLink')}
        aria-label={t('settings.meLink')}
      >
        <Avatar name={me.displayName} seed={me.id} size={30} src={me.avatarUrl} />
      </Link>
    </div>
  )
}
