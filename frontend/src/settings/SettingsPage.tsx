import { useTranslation } from 'react-i18next'
import { Link, Navigate, useLocation } from 'react-router'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { NotificationSettings, QuietHoursSettings } from '../notifications/NotificationSettings'
import { ProfileSettings } from '../profile/ProfilePage'
import { PageBack } from '../ui/PageBack'
import { AboutSettings } from './AboutSettings'
import { AppearanceSettings } from './AppearanceSettings'

const SETTINGS_PARTS = ['profile', 'appearance', 'notifications', 'about'] as const
type SettingsPart = (typeof SETTINGS_PARTS)[number]

/** 分页的名字，也是手机上顶部栏的标题 */
const TITLE: Record<SettingsPart, string> = {
  profile: 'profile.title',
  appearance: 'appearance.title',
  notifications: 'settings.notifications',
  about: 'settings.about',
}

/**
 * 「设置」（/settings/<哪一页>）：点左边栏的头像直接进来，四个分页「个人资料｜外观｜通知｜关于」。
 * 免打扰在「通知」里，深浅色、语言、退出登录在「个人资料」里。
 * 电脑上左上角返回，旁边就是分页；手机上是从「更多」点进来的子页面，顶部栏写着标题、返回回「更多」
 */
export function SettingsPage({ part }: { part: SettingsPart }) {
  const { t } = useTranslation()
  const mobile = useMobileShell()
  const body =
    part === 'profile' ? (
      <ProfileSettings />
    ) : part === 'appearance' ? (
      <AppearanceSettings />
    ) : part === 'about' ? (
      <AboutSettings />
    ) : (
      <>
        <NotificationSettings />
        <QuietHoursSettings />
      </>
    )
  if (mobile) {
    return (
      <div className="page page-narrow settings-page">
        <h1 className="page-title">{t(TITLE[part])}</h1>
        {body}
      </div>
    )
  }
  return (
    <div className="page page-narrow settings-page">
      <h1 className="visually-hidden">{t('settings.title')}</h1>
      {/* 分页切换用 replace，返回直接回到打开设置之前的那一页 */}
      <div className="settings-head">
        <PageBack />
        <div className="settings-tabs" role="tablist" aria-label={t('settings.tabs')}>
          {SETTINGS_PARTS.map((x) => (
            <Link
              key={x}
              to={`/settings/${x}`}
              role="tab"
              id={`settings-tab-${x}`}
              aria-selected={part === x}
              aria-controls="settings-panel"
              replace
            >
              {t(TITLE[x])}
            </Link>
          ))}
        </div>
      </div>
      <div id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${part}`}>
        {body}
      </div>
    </div>
  )
}

/** 老的 /profile（个人资料）跳到设置里；/profile#notifications 是更早的通知地址 */
export function OldProfileRedirect() {
  const { hash } = useLocation()
  return <Navigate to={hash === '#notifications' ? '/settings/notifications' : '/settings/profile'} replace />
}
