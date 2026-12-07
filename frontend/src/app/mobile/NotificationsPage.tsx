import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router'
import { NotificationSettings } from '../../notifications/NotificationSettings'
import { useMobileShell } from './useMobileShell'

/**
 * 手机上的「通知和免打扰」子页面（/settings/notifications）：就是通知设置那一节，返回回「更多」。
 * 电脑上通知设置在个人资料里，这个地址跳过去
 */
export function NotificationsPage() {
  const { t } = useTranslation()
  const mobile = useMobileShell()
  if (!mobile) return <Navigate to="/profile#notifications" replace />
  return (
    <div className="page page-narrow notifications-page">
      <h1 className="page-title">{t('mobile.me.notifications')}</h1>
      <NotificationSettings />
    </div>
  )
}
