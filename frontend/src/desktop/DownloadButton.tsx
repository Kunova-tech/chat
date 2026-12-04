import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { WindowsIcon } from '../ui/icons'
import { type DesktopDownload, formatInstallerSize } from './download'

/**
 * 「下载 Windows 版」按钮，登录页和「通知」设置里共用。照常见下载页的做法：
 * 一个实心按钮（Windows 标志 + 动作），下面一行小字写版本、大小和支持的系统。
 * 按钮用文字色做底（深色主题是白底、浅色主题是深底），和紫色的「登录」分开。
 */
export function DownloadButton({ download, className }: { download: DesktopDownload; className?: string }) {
  const { t } = useTranslation()
  const metaId = useId()
  const meta = download.size
    ? t('desktop.downloadMeta', { version: download.version, size: formatInstallerSize(download.size) })
    : t('desktop.downloadMetaNoSize', { version: download.version })
  return (
    <div className={className ? `download-cta ${className}` : 'download-cta'}>
      {/* 读屏在按钮名字后面接着读版本和大小 */}
      <a className="download-btn" href={download.url} download aria-describedby={metaId}>
        <WindowsIcon className="download-btn-logo" />
        {t('desktop.downloadButton')}
      </a>
      <p className="download-meta" id={metaId}>
        {meta}
      </p>
    </div>
  )
}
