import { useTranslation } from 'react-i18next'
import { NavLink, useNavigate } from 'react-router'
import { useLogout, useMe } from '../api/account'
import { SidebarHeading } from '../app/SidebarHeading'
import { departmentLabel } from '../profile/details'
import { Avatar } from '../ui/Avatar'
import { BellIcon, BuildingIcon, InfoIcon, LogOutIcon, ShieldIcon, SunIcon, UserIcon } from '../ui/icons'

/**
 * 「设置」的中间一栏（电脑上，2026-12 改版草图）：标题、自己的头像名字和部门，
 * 下面一列：个人资料、通知、外观、管理后台（只有管理员）、关于；最下面「退出登录」
 */
export function SettingsSidebar() {
  const { t, i18n } = useTranslation()
  const me = useMe().data
  const logout = useLogout()
  const navigate = useNavigate()
  if (!me) return null
  const admin = me.role === 'superadmin'
  const sub = [departmentLabel(me.department, i18n.language), admin ? t('settings.adminRole') : ''].filter(Boolean).join(' · ')
  const items = [
    { to: '/settings/profile', label: t('profile.title'), icon: <UserIcon /> },
    { to: '/settings/notifications', label: t('settings.notifications'), icon: <BellIcon /> },
    { to: '/settings/appearance', label: t('appearance.title'), icon: <SunIcon /> },
    ...(admin ? [{ to: '/admin', label: t('admin.title'), icon: <ShieldIcon /> }] : []),
    // 超级管理员：「公司」（开新公司、停用公司），和竖栏上的一样
    ...(me.platformAdmin ? [{ to: '/platform', label: t('platform.title'), icon: <BuildingIcon /> }] : []),
    { to: '/settings/about', label: t('settings.about'), icon: <InfoIcon /> },
  ]
  return (
    <aside className="sidebar settings-sidebar" aria-label={t('settings.title')}>
      <SidebarHeading title={t('settings.title')} />
      <div className="settings-me">
        <Avatar name={me.displayName} seed={me.id} size={40} src={me.avatarUrl} />
        <span className="settings-me-text">
          <span className="name-clip">{me.displayName}</span>
          {sub && <span className="settings-me-sub">{sub}</span>}
        </span>
      </div>
      <nav aria-label={t('settings.tabs')}>
        <ul className="settings-nav">
          {items.map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} className="settings-nav-item" replace={item.to.startsWith('/settings')}>
                {item.icon}
                {item.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <button
        type="button"
        className="settings-nav-item settings-signout"
        disabled={logout.isPending}
        onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) })}
      >
        <LogOutIcon />
        {t('common.signOut')}
      </button>
    </aside>
  )
}
