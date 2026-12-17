import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { AndroidIcon, DownloadIcon } from '../ui/icons'
import { isComputer, useAndroidDownload } from './androidDownload'

/**
 * 「下载安卓 App」：登录页上是和「下载 Windows 版」并排的小牌子（安卓机器人 + 「安卓 App」，下面一行版本），
 * 「更多」页里是列表里的一行（自己带 <li>，没有安装包时连 <li> 也没有）。
 * 登录页在电脑上也有：下载到电脑再传到手机。安装包不在应用商店里，第一次装要允许浏览器「安装未知应用」，写在「更多」那行的小字里。
 */
export function DownloadAppLink({ variant = 'badge', className }: { variant?: 'badge' | 'row'; className?: string }) {
  const { t } = useTranslation()
  const download = useAndroidDownload(variant === 'row' ? 'phone' : 'anywhere')
  if (!download) return null
  if (variant === 'row') {
    const meta = t(isComputer(navigator.userAgent) ? 'androidApp.metaComputer' : 'androidApp.meta', { version: download.version })
    return (
      <li>
        <a className="me-row" href={download.url} download>
          <DownloadIcon />
          <span className="me-row-text">
            {t('androidApp.download')}
            <small>{meta}</small>
          </span>
        </a>
      </li>
    )
  }
  return <AndroidBadge url={download.url} version={download.version} className={className} />
}

/** 安卓的下载牌（样式在 controls.css 的 .download-badge，和桌面版那块一样） */
function AndroidBadge({ url, version, className }: { url: string; version: string; className?: string }) {
  const { t } = useTranslation()
  const metaId = useId()
  return (
    <div className={className ? `download-badge-cell ${className}` : 'download-badge-cell'}>
      <a className="download-badge" href={url} download aria-label={t('androidApp.download')} aria-describedby={metaId}>
        <AndroidIcon className="download-badge-logo" />
        <span className="download-badge-text">
          <span className="download-badge-name">{t('androidApp.badgeName')}</span>
          <span className="download-badge-meta" id={metaId}>
            {t('androidApp.badgeMeta', { version })}
          </span>
        </span>
      </a>
    </div>
  )
}

/**
 * 「设置 → 关于」里的安卓 App（电脑上的网页版、桌面版，和安卓手机的浏览器）：说明、下载按钮，
 * 再写出完整的下载地址，电脑上可以复制发到手机上打开
 */
export function AndroidDownloadCard() {
  const { t } = useTranslation()
  const download = useAndroidDownload('anywhere')
  if (!download) return null
  const full = `${window.location.origin}${download.url}`
  return (
    <div className="settings-card settings-download">
      <p className="settings-download-title">{t('androidApp.title')}</p>
      <p className="field-hint">{t('androidApp.hint')}</p>
      <AndroidBadge url={download.url} version={download.version} className="settings-download-cta" />
      <p className="field-hint">{t('androidApp.firstInstall')}</p>
      <p className="field-hint settings-download-link">
        {t('androidApp.linkLabel')} <span className="settings-version">{full}</span>
      </p>
    </div>
  )
}
