import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { DownloadIcon } from '../ui/icons'
import { isComputer, useAndroidDownload } from './androidDownload'
import { useIphoneInstall } from './iphoneInstall'

/**
 * 「下载安卓 App」：登录页上是和「下载 Windows 版」一样的按钮（下面一行版本），
 * 「更多」页里是列表里的一行（自己带 <li>，没有安装包时连 <li> 也没有）。
 * 登录页在电脑上也有：下载到电脑再传到手机，小字里说怎么在手机上直接下。
 * 安装包不在应用商店里，第一次装手机会问要不要允许浏览器「安装未知应用」，说明写在小字里。
 */
export function DownloadAppLink({ variant = 'button', className }: { variant?: 'button' | 'row'; className?: string }) {
  const { t } = useTranslation()
  const metaId = useId()
  const download = useAndroidDownload(variant === 'button' ? 'anywhere' : 'phone')
  // iPhone 的浏览器里：换成「安装 iPhone App」（TestFlight）
  const iphone = useIphoneInstall()
  if (iphone) {
    const iphoneMeta = t('iphoneApp.meta', { version: iphone.version })
    if (variant === 'row') {
      return (
        <li>
          <a className="me-row" href={iphone.url} target="_blank" rel="noopener noreferrer">
            <DownloadIcon />
            <span className="me-row-text">
              {t('iphoneApp.install')}
              <small>{iphoneMeta}</small>
            </span>
          </a>
        </li>
      )
    }
    return (
      <div className={className ? `download-cta ${className}` : 'download-cta'}>
        <a className="download-btn" href={iphone.url} target="_blank" rel="noopener noreferrer" aria-describedby={metaId}>
          <DownloadIcon className="download-btn-logo" />
          {t('iphoneApp.install')}
        </a>
        <p className="download-meta" id={metaId}>
          {iphoneMeta}
        </p>
      </div>
    )
  }
  if (!download) return null
  const meta = t(isComputer(navigator.userAgent) ? 'androidApp.metaComputer' : 'androidApp.meta', { version: download.version })
  if (variant === 'row') {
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
  return (
    <div className={className ? `download-cta ${className}` : 'download-cta'}>
      <a className="download-btn" href={download.url} download aria-describedby={metaId}>
        <DownloadIcon className="download-btn-logo" />
        {t('androidApp.download')}
      </a>
      <p className="download-meta" id={metaId}>
        {meta}
      </p>
    </div>
  )
}

/**
 * 「设置 → 关于」里的安卓 App（电脑上的网页版、桌面版，和安卓手机的浏览器）：说明、下载按钮，
 * 再写出完整的下载地址，电脑上可以复制发到手机上打开
 */
export function AndroidDownloadCard() {
  const { t } = useTranslation()
  const metaId = useId()
  const download = useAndroidDownload('anywhere')
  if (!download) return null
  const full = `${window.location.origin}${download.url}`
  return (
    <div className="settings-card settings-download">
      <p className="settings-download-title">{t('androidApp.title')}</p>
      <p className="field-hint">{t('androidApp.hint')}</p>
      <div className="download-cta settings-download-cta">
        <a className="download-btn" href={download.url} download aria-describedby={metaId}>
          <DownloadIcon className="download-btn-logo" />
          {t('androidApp.download')}
        </a>
        <p className="download-meta" id={metaId}>
          {t('androidApp.meta', { version: download.version })}
        </p>
      </div>
      <p className="field-hint settings-download-link">
        {t('androidApp.linkLabel')} <span className="settings-version">{full}</span>
      </p>
    </div>
  )
}
