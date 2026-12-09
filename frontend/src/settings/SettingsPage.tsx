import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { desktop } from '../desktop/bridge'
import { appVersion } from '../lib/version'
import { native } from '../native/bridge'
import { NotificationSettings, QuietHoursSettings } from '../notifications/NotificationSettings'
import { PageBack } from '../ui/PageBack'

const SETTINGS_PARTS = ['notifications', 'quiet', 'about'] as const
type SettingsPart = (typeof SETTINGS_PARTS)[number]

/**
 * 「设置」：通知、免打扰、关于（版本）各是一页，地址 /settings/<哪一页>，不在个人资料里。
 * 电脑上顶部一排分页切换；手机上是从「更多」点进来的子页面，顶部栏写着标题、返回回「更多」
 */
export function SettingsPage({ part }: { part: SettingsPart }) {
  const { t } = useTranslation()
  const mobile = useMobileShell()
  const body = part === 'quiet' ? <QuietHoursSettings /> : part === 'about' ? <AboutSettings /> : <NotificationSettings />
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

/** 打包时间按界面语言显示，比如 2026/12/9 11:55 */
function builtAt(iso: string, lang: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(lang, { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** 「关于」：现在用的是哪个版本。网页版本人人都有；桌面版、安卓 App 里再加上外壳自己的版本 */
export function AboutSettings() {
  const { t, i18n } = useTranslation()
  const [shell, setShell] = useState<{ kind: 'desktop' | 'android'; version: string } | null>(null)

  useEffect(() => {
    let live = true
    if (desktop) {
      void desktop
        .getInfo()
        .then((info) => live && info && setShell({ kind: 'desktop', version: info.version }))
        .catch(() => undefined)
    } else if (native) {
      void native
        .getInfo()
        .then((info) => live && setShell({ kind: 'android', version: info.version }))
        .catch(() => undefined)
    }
    return () => {
      live = false
    }
  }, [])

  const when = builtAt(appVersion.builtAt, i18n.language)
  return (
    <section className="profile-section" id="about" aria-labelledby="about-title">
      <h2 className="profile-section-title" id="about-title">
        {t('settings.about')}
      </h2>
      <dl className="profile-facts">
        <dt>{t('settings.webVersion')}</dt>
        <dd className="settings-version">{appVersion.commit}</dd>
        {when && (
          <>
            <dt>{t('settings.builtAt')}</dt>
            <dd>{when}</dd>
          </>
        )}
        {shell && (
          <>
            <dt>{t(shell.kind === 'desktop' ? 'settings.desktopVersion' : 'settings.androidVersion')}</dt>
            <dd className="settings-version">{shell.version}</dd>
          </>
        )}
      </dl>
      <p className="field-hint">{t('settings.versionHint')}</p>
    </section>
  )
}
