import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { desktop } from '../desktop/bridge'
import { DesktopDownloadHint } from '../desktop/DesktopSettings'
import { appVersion } from '../lib/version'
import { native } from '../native/bridge'
import { PageBack } from '../ui/PageBack'

/** 打包时间按界面语言显示，比如 2026/12/9 11:55 */
function builtAt(iso: string, lang: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(lang, { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/**
 * 「关于」（/about）：现在用的是哪个版本，和下载 Windows 桌面版。不属于「设置」，自己一页。
 * 网页版本人人都有；桌面版、安卓 App 里再加上外壳自己的版本。
 * 电脑上从头像菜单进来，左上角返回；手机上从「更多」进来，顶部栏写着标题、返回回「更多」
 */
export function AboutPage() {
  const { t, i18n } = useTranslation()
  const mobile = useMobileShell()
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
    <div className="page page-narrow about-page">
      <div className="page-title-row">
        {!mobile && <PageBack />}
        <h1 className="page-title">{t('settings.about')}</h1>
      </div>
      <dl className="profile-section profile-facts">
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
      {/* 网页版在 Windows 上才有；桌面版、App 里不显示 */}
      <DesktopDownloadHint />
    </div>
  )
}
