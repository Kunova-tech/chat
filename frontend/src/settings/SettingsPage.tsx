import { useTranslation } from 'react-i18next'
import { Navigate, useLocation } from 'react-router'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { NotificationSettings, QuietHoursSettings } from '../notifications/NotificationSettings'
import { SoundSettings } from '../notifications/SoundSettings'
import { ProfileSettings } from '../profile/ProfilePage'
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

/**
 * 「设置」（/settings/<哪一页>）：个人资料、通知、外观、关于。电脑上左边一栏是设置的目录（还有管理后台、退出登录），
 * 点竖栏最下面的「设置」或顶栏右上角的头像进来；手机上是从「更多」点进来的子页面，顶部栏写着标题、返回回「更多」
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
        <SoundSettings />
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
  // 电脑上：左边是设置的中间一栏（settings/SettingsSidebar.tsx，在外框里），这里是标题和内容。
  // 标题大小、离卡片边的距离和「文件」页一样（2026-12 统一），不再是一个大标题加挤在中间的一条
  return (
    <div className="page page-narrow settings-page is-desk">
      <h1 className="page-title settings-title">{t(TITLE[part])}</h1>
      {body}
    </div>
  )
}

/** 老的 /profile（个人资料）跳到设置里；/profile#notifications 是更早的通知地址 */
export function OldProfileRedirect() {
  const { hash } = useLocation()
  return <Navigate to={hash === '#notifications' ? '/settings/notifications' : '/settings/profile'} replace />
}
