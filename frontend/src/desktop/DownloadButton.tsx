import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { AppleIcon, WindowsIcon } from '../ui/icons'
import { type DesktopDownload, formatInstallerSize } from './download'

/**
 * 「下载 Windows 版」「下载 Mac 版」按钮，登录页和「关于」设置里共用。照常见下载页的做法：
 * 一个实心按钮（Windows / 苹果标志 + 动作），下面一行小字写版本、大小和支持的系统。
 * Mac 版没经过苹果公证（ADR-0033），再加一段小字说第一次怎么打开。
 * 按钮用文字色做底（深色主题是白底、浅色主题是深底），和紫色的「登录」分开。
 */
export function DownloadButton({
  download,
  className,
  badge = false,
}: {
  download: DesktopDownload
  className?: string
  /** 登录页卡片下面：小小的毛玻璃牌子，标志 + 平台名，下面一行版本和大小（像应用商店的下载牌） */
  badge?: boolean
}) {
  const { t } = useTranslation()
  const metaId = useId()
  const mac = download.platform === 'mac'
  const keys = mac ? 'desktop.mac' : 'desktop'
  const Logo = mac ? AppleIcon : WindowsIcon
  if (badge) {
    const short = download.size
      ? t('desktop.badgeMeta', { version: download.version, size: formatInstallerSize(download.size) })
      : t('desktop.badgeMetaNoSize', { version: download.version })
    return (
      <div className={className ? `download-badge-cell ${className}` : 'download-badge-cell'}>
        <a className="download-badge" href={download.url} download aria-label={t(`${keys}.downloadButton`)} aria-describedby={metaId}>
          <Logo className="download-badge-logo" />
          <span className="download-badge-text">
            <span className="download-badge-name">{t(`${keys}.badgeName`)}</span>
            <span className="download-badge-meta" id={metaId}>
              {short}
            </span>
          </span>
        </a>
      </div>
    )
  }
  const meta = download.size
    ? t(`${keys}.downloadMeta`, { version: download.version, size: formatInstallerSize(download.size) })
    : t(`${keys}.downloadMetaNoSize`, { version: download.version })
  return (
    <div className={className ? `download-cta ${className}` : 'download-cta'}>
      {/* 读屏在按钮名字后面接着读版本和大小 */}
      <a className="download-btn" href={download.url} download aria-describedby={metaId}>
        <Logo className="download-btn-logo" />
        {t(`${keys}.downloadButton`)}
      </a>
      <p className="download-meta" id={metaId}>
        {meta}
      </p>
      {mac && <p className="download-meta download-note">{t('desktop.mac.firstOpen')}</p>}
    </div>
  )
}
