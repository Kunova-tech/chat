import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { AppleIcon, WindowsIcon } from '../ui/icons'
import { type DesktopDownload, formatInstallerSize } from './download'

/**
 * 「下载 Windows 版」「下载 Mac 版」的小牌子，登录页和「设置 → 关于」共用：毛玻璃底，左边 Windows / 苹果标志，
 * 右边平台名和一行版本、大小（像应用商店的下载牌）。读屏读「下载 Windows 版」，再接着读版本和大小。
 * Mac 版第一次怎么打开（没经过苹果公证，ADR-0033）由用的地方自己写：登录页一行短提示，「关于」里完整的步骤。
 */
export function DownloadButton({ download, className }: { download: DesktopDownload; className?: string }) {
  const { t } = useTranslation()
  const metaId = useId()
  const mac = download.platform === 'mac'
  const keys = mac ? 'desktop.mac' : 'desktop'
  const Logo = mac ? AppleIcon : WindowsIcon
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
