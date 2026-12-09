import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { desktop } from '../desktop/bridge'
import { DesktopDownloadHint } from '../desktop/DesktopSettings'
import { appVersion } from '../lib/version'
import { native } from '../native/bridge'

/** 打包时间按界面语言显示，比如 2026/12/9 11:55 */
function builtAt(iso: string, lang: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(lang, { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/**
 * 「设置 → 关于」（/settings/about）：现在用的是哪个版本，和下载 Windows 桌面版。
 * 网页版本人人都有；桌面版、安卓 App 里再加上外壳自己的版本
 */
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
    <div className="settings-section">
      <p className="settings-group-title settings-group-first">
        {t('settings.versionGroup')}
      </p>
      <dl className="settings-card">
        <div className="settings-row">
          <dt className="settings-row-label">{t('settings.webVersion')}</dt>
          <dd className="settings-row-value settings-version">{appVersion.commit}</dd>
        </div>
        {when && (
          <div className="settings-row">
            <dt className="settings-row-label">{t('settings.builtAt')}</dt>
            <dd className="settings-row-value">{when}</dd>
          </div>
        )}
        {shell && (
          <div className="settings-row">
            <dt className="settings-row-label">
              {t(shell.kind === 'desktop' ? 'settings.desktopVersion' : 'settings.androidVersion')}
            </dt>
            <dd className="settings-row-value settings-version">{shell.version}</dd>
          </div>
        )}
      </dl>
      <p className="settings-foot">{t('settings.versionHint')}</p>
      {/* 网页版在 Windows 上才有；桌面版、App 里不显示 */}
      <DesktopDownloadHint title={t('settings.downloadGroup')} />
    </div>
  )
}
