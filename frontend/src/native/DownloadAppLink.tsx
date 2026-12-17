import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { AndroidIcon, DownloadIcon } from '../ui/icons'
import { isComputer, useAndroidDownload } from './androidDownload'

/**
 * 「下载安卓 App」：登录页上是和「下载 Windows 版」一样的按钮（下面一行版本），
 * 「更多」页里是列表里的一行（自己带 <li>，没有安装包时连 <li> 也没有）。
 * 登录页在电脑上也有：下载到电脑再传到手机，小字里说怎么在手机上直接下。
 * 安装包不在应用商店里，第一次装手机会问要不要允许浏览器「安装未知应用」，说明写在小字里。
 */
export function DownloadAppLink({
  variant = 'button',
  className,
}: {
  /** badge：登录页卡片下面的小牌子（安卓机器人 + 「安卓 App」，下面一行版本），和桌面版那块并排 */
  variant?: 'button' | 'row' | 'badge'
  className?: string
}) {
  const { t } = useTranslation()
  const metaId = useId()
  const download = useAndroidDownload(variant === 'row' ? 'phone' : 'anywhere')
  if (!download) return null
  if (variant === 'badge') {
    return (
      <div className={className ? `download-badge-cell ${className}` : 'download-badge-cell'}>
        <a className="download-badge" href={download.url} download aria-label={t('androidApp.download')} aria-describedby={metaId}>
          <AndroidIcon className="download-badge-logo" />
          <span className="download-badge-text">
            <span className="download-badge-name">{t('androidApp.badgeName')}</span>
            <span className="download-badge-meta" id={metaId}>
              {t('androidApp.badgeMeta', { version: download.version })}
            </span>
          </span>
        </a>
      </div>
    )
  }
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
