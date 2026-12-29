import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation } from 'react-router'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { NotificationSettings, QuietHoursSettings } from '../notifications/NotificationSettings'
import { SoundSettings } from '../notifications/SoundSettings'
import { ProfileSettings } from '../profile/ProfilePage'
import { BellIcon, InfoIcon, SunIcon, UserIcon } from '../ui/icons'
import { PageBack } from '../ui/PageBack'
import { AboutSettings } from './AboutSettings'
import { AppearanceSettings } from './AppearanceSettings'

type SettingsPart = 'profile' | 'appearance' | 'notifications' | 'about'

/** 分页的名字，也是手机上顶部栏的标题 */
const TITLE: Record<SettingsPart, string> = {
  profile: 'profile.title',
  appearance: 'appearance.title',
  notifications: 'settings.notifications',
  about: 'settings.about',
}

const ICON: Record<SettingsPart, ReactNode> = {
  profile: <UserIcon />,
  notifications: <BellIcon />,
  appearance: <SunIcon />,
  about: <InfoIcon />,
}

/** 四块的顺序：电脑上排成 2×2，第一行个人资料、通知，第二行外观、关于 */
const PARTS: SettingsPart[] = ['profile', 'notifications', 'appearance', 'about']

function PartBody({ part }: { part: SettingsPart }) {
  if (part === 'profile') return <ProfileSettings />
  if (part === 'appearance') return <AppearanceSettings />
  if (part === 'about') return <AboutSettings />
  return (
    <>
      <NotificationSettings />
      <SoundSettings />
      <QuietHoursSettings />
    </>
  )
}

/**
 * 「设置」。电脑上（2026-12 设计稿「二-1 · 2×2 四格等大」）：个人资料、通知、外观、关于四块放在同一页，
 * 排成两行两列，同一行一样高；不再有中间那一栏目录。/settings/<哪一块> 也打开这一页，并滚到那一块。
 * 手机上还是从「更多」点进来的子页面（/settings/<哪一页>），一页一块，顶部栏写着标题、返回回「更多」
 */
export function SettingsPage({ part }: { part?: SettingsPart }) {
  const mobile = useMobileShell()
  if (mobile) return part ? <SettingsPart part={part} /> : <Navigate to="/settings/profile" replace />
  return <SettingsOverview focus={part} />
}

function SettingsPart({ part }: { part: SettingsPart }) {
  const { t } = useTranslation()
  return (
    <div className="page page-narrow settings-page">
      <h1 className="page-title">{t(TITLE[part])}</h1>
      <PartBody part={part} />
    </div>
  )
}

function SettingsOverview({ focus }: { focus?: SettingsPart }) {
  const { t } = useTranslation()
  const page = useRef<HTMLDivElement>(null)

  // 从 /settings/notifications 这类地址进来（桌面版托盘「通知设置」、旧链接）：滚到那一块
  useEffect(() => {
    if (!focus || focus === 'profile') return
    page.current?.querySelector(`#settings-${focus}`)?.scrollIntoView?.({ block: 'start' })
  }, [focus])

  return (
    <div className="page settings-page settings-overview" ref={page}>
      <header className="settings-overview-head">
        <PageBack />
        <h1 className="page-title settings-title">{t('settings.title')}</h1>
      </header>
      <div className="settings-grid">
        {PARTS.map((part) => (
          <section key={part} className="settings-tile" id={`settings-${part}`} aria-labelledby={`settings-${part}-title`}>
            <h2 className="settings-tile-title" id={`settings-${part}-title`}>
              <span className="settings-tile-icon" aria-hidden="true">
                {ICON[part]}
              </span>
              {t(TITLE[part])}
            </h2>
            <PartBody part={part} />
          </section>
        ))}
      </div>
    </div>
  )
}

/** 老的 /profile（个人资料）跳到设置里；/profile#notifications 是更早的通知地址 */
export function OldProfileRedirect() {
  const { hash } = useLocation()
  return <Navigate to={hash === '#notifications' ? '/settings/notifications' : '/settings/profile'} replace />
}
