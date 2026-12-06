import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { DownloadIcon, WindowsIcon } from '../ui/icons'
import { type DesktopDownload, formatInstallerSize, useDesktopDownload } from './download'
import { useInstallApp } from './install'

/**
 * 「下载 Windows 版」按钮，登录页和「通知」设置里共用。照常见下载页的做法：
 * 一个实心按钮（Windows 标志 + 动作），下面一行小字写版本、大小和支持的系统。
 * 按钮用文字色做底（深色主题是白底、浅色主题是深底），和紫色的「登录」分开。
 */
export function DownloadButton({ download, className }: { download: DesktopDownload; className?: string }) {
  const { t } = useTranslation()
  const metaId = useId()
  return (
    <div className={className ? `download-cta ${className}` : 'download-cta'}>
      {/* 读屏在按钮名字后面接着读版本和大小 */}
      <a className="download-btn" href={download.url} download aria-describedby={metaId}>
        <WindowsIcon className="download-btn-logo" />
        {t('desktop.downloadButton')}
      </a>
      <p className="download-meta" id={metaId}>
        {downloadMeta(download, t)}
      </p>
    </div>
  )
}

function downloadMeta(download: DesktopDownload, t: ReturnType<typeof useTranslation>['t']) {
  return download.size
    ? t('desktop.downloadMeta', { version: download.version, size: formatInstallerSize(download.size) })
    : t('desktop.downloadMetaNoSize', { version: download.version })
}

/**
 * 登录页和「通知」设置里推荐装应用的那一块。浏览器能「安装为应用」（Chrome、Edge，https 或 localhost）时
 * 主按钮是「安装 Chat 应用」，安装包降成下面一行小链接：安装包没签名，杀毒软件会拦。
 * 不能安装为应用（Firefox、局域网地址）时照旧是「下载 Windows 版」；已经在应用里时什么都不显示。
 */
export function GetAppButton({ className }: { className?: string }) {
  const { t } = useTranslation()
  const install = useInstallApp()
  const download = useDesktopDownload()
  const metaId = useId()
  if (!install) return download ? <DownloadButton download={download} className={className} /> : null
  return (
    <div className={className ? `download-cta ${className}` : 'download-cta'}>
      <button type="button" className="download-btn" onClick={() => void install()} aria-describedby={metaId}>
        <DownloadIcon className="download-btn-logo" />
        {t('desktop.installButton')}
      </button>
      <p className="download-meta" id={metaId}>
        {t('desktop.installMeta')}
      </p>
      {download && (
        <a className="download-alt" href={download.url} download>
          {t('desktop.installerLink', { meta: downloadMeta(download, t) })}
        </a>
      )}
    </div>
  )
}
