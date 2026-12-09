import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { NotificationSettings, QuietHoursSettings } from '../notifications/NotificationSettings'
import { PageBack } from '../ui/PageBack'

const SETTINGS_PARTS = ['notifications', 'quiet'] as const
type SettingsPart = (typeof SETTINGS_PARTS)[number]

/**
 * 「设置」：通知、免打扰各是一页，地址 /settings/<哪一页>，不在个人资料里。版本在单独的「关于」（/about）。
 * 电脑上顶部一排分页切换；手机上是从「更多」点进来的子页面，顶部栏写着标题、返回回「更多」
 */
export function SettingsPage({ part }: { part: SettingsPart }) {
  const { t } = useTranslation()
  const mobile = useMobileShell()
  const body = part === 'quiet' ? <QuietHoursSettings /> : <NotificationSettings />
  if (mobile) {
    return (
      <div className="page page-narrow settings-page">
        <h1 className="page-title">{t(`settings.${part}`)}</h1>
        {body}
      </div>
    )
  }
  return (
    <div className="page page-narrow settings-page">
      {/* 分页切换用 replace，返回直接回到打开设置之前的那一页 */}
      <div className="page-title-row">
        <PageBack />
        <h1 className="page-title">{t('settings.title')}</h1>
      </div>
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
            {t(`settings.${x}`)}
          </Link>
        ))}
      </div>
      <div id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${part}`}>
        {body}
      </div>
    </div>
  )
}
