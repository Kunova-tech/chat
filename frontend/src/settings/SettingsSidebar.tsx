import { useTranslation } from 'react-i18next'
import { NavLink } from 'react-router'
import { useMe } from '../api/account'
import { SidebarHeading } from '../app/SidebarHeading'
import { departmentLabel } from '../profile/details'
import { Avatar } from '../ui/Avatar'
import { BellIcon, InfoIcon, SunIcon, UserIcon } from '../ui/icons'

/**
 * 「设置」的中间一栏（电脑上，2026-12 改版草图）：标题、自己的头像名字和部门，
 * 下面一列：个人资料、通知、外观、关于。退出登录只在竖栏最下面（不重复放两个）
 */
export function SettingsSidebar() {
  const { t, i18n } = useTranslation()
  const me = useMe().data
  if (!me) return null
  const admin = me.role === 'superadmin'
  const sub = [departmentLabel(me.department, i18n.language), admin ? t('settings.adminRole') : ''].filter(Boolean).join(' · ')
  const items = [
    { to: '/settings/profile', label: t('profile.title'), icon: <UserIcon /> },
    { to: '/settings/notifications', label: t('settings.notifications'), icon: <BellIcon /> },
    { to: '/settings/appearance', label: t('appearance.title'), icon: <SunIcon /> },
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
    </aside>
  )
}
