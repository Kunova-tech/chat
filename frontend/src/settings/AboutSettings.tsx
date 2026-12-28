import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useReleases } from '../api/releases'
import { desktop } from '../desktop/bridge'
import { DesktopDownloadHint } from '../desktop/DesktopSettings'
import { useDesktopDownload } from '../desktop/download'
import { useAndroidDownload } from '../native/androidDownload'
import { checkForUpdateNow, type CheckResult } from '../lib/appUpdate'
import { appVersion } from '../lib/version'
import { native } from '../native/bridge'
import { AndroidDownloadCard } from '../native/DownloadAppLink'
import { Button } from '../ui/Button'

/** 打包时间按界面语言显示，比如 2026/12/9 11:55 */
function builtAt(iso: string, lang: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(lang, { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/**
 * 「设置 → 关于」（/settings/about）：现在用的是哪个版本，和下载桌面版（Windows 或 Mac）。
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

  // 版本号是最近发布的那一版更新内容；点了看更新内容
  const version = useReleases().data?.[0]?.version

  // 「下载」标题只在下面至少有一个安装包时显示
  const desktopDownload = useDesktopDownload()
  const androidDownload = useAndroidDownload('anywhere')
  const downloads = !!desktopDownload || !!androidDownload

  const [check, setCheck] = useState<CheckResult | 'checking' | null>(null)
  const when = builtAt(appVersion.builtAt, i18n.language)
  return (
    <div className="settings-section">
      <p className="settings-group-title settings-group-first">
        {t('settings.versionGroup')}
      </p>
      <dl className="settings-card">
        {version && (
          <div className="settings-row">
            <dt className="settings-row-label">{t('settings.version')}</dt>
            <dd className="settings-row-value">
              <Link to="/activity/updates">{t('settings.versionNotes', { version })}</Link>
            </dd>
          </div>
        )}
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
      {/* 手动检查网页更新：iPhone 上旧版本会一直留在缓存里，点这个就能换上，不用删网站数据 */}
      <div className="settings-update">
        <Button
          variant="quiet"
          size="small"
          busy={check === 'checking' || check === 'updating'}
          onClick={() => {
            setCheck('checking')
            void checkForUpdateNow().then(setCheck)
          }}
        >
          {t('settings.checkUpdate')}
        </Button>
        {check && check !== 'checking' && (
          <span role="status" className="settings-update-result">
            {t(`settings.update.${check}`)}
          </span>
        )}
      </div>
      {/* Windows 版只在 Windows 的网页版上有，Mac 版只在 Mac 的网页版上有；安卓 App 在电脑（网页版、桌面版）和安卓手机的浏览器里有。App 里都不显示 */}
      {downloads && <p className="settings-group-title">{t('settings.downloadGroup')}</p>}
      <DesktopDownloadHint />
      <AndroidDownloadCard />
    </div>
  )
}
