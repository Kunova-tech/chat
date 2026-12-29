import { useTranslation } from 'react-i18next'
import { Link, useMatch, useNavigate } from 'react-router'
import { useLogout, useMe } from '../api/account'
import { useUnreadReleases } from '../api/releases'
import { RailPresence } from '../chat/PresencePicker'
import { Avatar } from '../ui/Avatar'
import { LogOutIcon, SidebarToggleIcon } from '../ui/icons'
import { toggleRail, useRailCollapsed } from './railCollapse'

/**
 * 电脑版左边栏最下面的头像：点了直接进「设置」（个人资料、通知、外观、关于在同一页）。
 * 退出登录是头像上面的小按钮；管理后台在左边栏上（管理员）
 */
export function RailMe() {
  const { t } = useTranslation()
  const me = useMe().data
  const current = useMatch('/settings/*') !== null
  if (!me) return null
  // 头像角上的状态是单独的按钮（点了选状态），盖在头像右下角，不在链接里面
  return (
    <div className="rail-me-box">
      <Link
        to="/settings"
        className={`rail-me${current ? ' is-current' : ''}`}
        data-tip={t('settings.title')}
        aria-label={t('settings.title')}
        aria-current={current ? 'page' : undefined}
      >
        <Avatar name={me.displayName} seed={me.id} size={36} src={me.avatarUrl} />
      </Link>
      <RailPresence />
    </div>
  )
}

/**
 * 收起 / 展开最左边竖栏的按钮（和 Teams 一样）。网页版在竖栏最上面，桌面版在标题栏左上角（替换标志）
 */
export function RailToggle({ className }: { className: string }) {
  const { t } = useTranslation()
  const collapsed = useRailCollapsed()
  // 收起来看不到铃铛：有没读的更新通知时按钮上一个小点
  const dot = useUnreadReleases() > 0 && collapsed
  const label = collapsed ? t('teams.expandSidebar') : t('teams.collapseSidebar')
  return (
    <button type="button" className={className} data-tip={label} aria-label={dot ? `${label}，${t('releases.hasNew')}` : label} aria-expanded={!collapsed} onClick={toggleRail}>
      <SidebarToggleIcon />
      {dot && <span className="rail-toggle-dot" aria-hidden="true" />}
    </button>
  )
}

/** 左边栏下面、搜索和头像之间的「退出登录」：一个小图标按钮，点了直接退出回登录页 */
export function RailSignOut() {
  const { t } = useTranslation()
  const logout = useLogout()
  const navigate = useNavigate()
  return (
    <button
      type="button"
      className="rail-tile rail-signout"
      data-tip={t('common.signOut')}
      aria-label={t('common.signOut')}
      disabled={logout.isPending}
      onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) })}
    >
      <LogOutIcon />
    </button>
  )
}
