import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { DownloadIcon } from '../ui/icons'
import { useAndroidDownload } from './androidDownload'

/**
 * 「下载安卓 App」：登录页上是和「下载 Windows 版」一样的按钮（下面一行版本），
 * 「更多」页里是列表里的一行（自己带 <li>，没有安装包时连 <li> 也没有）。
 * 安装包不在应用商店里，第一次装手机会问要不要允许浏览器「安装未知应用」，说明写在小字里。
 */
export function DownloadAppLink({ variant = 'button', className }: { variant?: 'button' | 'row'; className?: string }) {
  const { t } = useTranslation()
  const metaId = useId()
  const download = useAndroidDownload()
  if (!download) return null
  const meta = t('androidApp.meta', { version: download.version })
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
