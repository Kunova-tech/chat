import { useTranslation } from 'react-i18next'
import { CloseIcon, DownloadIcon, FolderIcon } from '../ui/icons'
import { desktop, type DesktopDownload } from './bridge'
import { DownloadRing } from './DownloadRing'
import { downloadPercent, progressText, useDownloadOf } from './downloads'
import '../styles/downloads.css'

/**
 * 文件卡片右边的圆键。平时是下载；桌面版里正在下的是一圈进度（点了取消），下好了是文件夹（点了在文件夹里选中它）。
 * 文件删掉了、没下完的又变回下载
 */
export function FileDownload({ url, name, className }: { url: string; name: string; className: string }) {
  const { t } = useTranslation()
  const download = useDownloadOf(url)
  if (download?.state === 'active') {
    return (
      <button type="button" className={`${className} file-download-key`} title={t('downloads.cancel')}
        aria-label={t('downloads.cancelName', { name })} onClick={() => desktop?.cancelDownload?.(download.id)}>
        <DownloadRing percent={downloadPercent(download)}>
          <CloseIcon />
        </DownloadRing>
      </button>
    )
  }
  if (download?.state === 'done' && !download.missing) {
    return (
      <button type="button" className={`${className} file-download-key`} title={t('downloads.show')}
        aria-label={t('downloads.showName', { name })} onClick={() => desktop?.showDownload?.(download.id)}>
        <FolderIcon className="attachment-file-download" />
      </button>
    )
  }
  return (
    <a className={className} href={url} download={name} title={t('chat.download')} aria-label={t('shared.downloadName', { name })}
      onClick={(e) => {
        // 没下完的接着下，文件删掉了的重新下，都不另开一条
        if (!download) return
        e.preventDefault()
        desktop?.retryDownload?.(download.id)
      }}>
      <DownloadIcon className="attachment-file-download" />
    </a>
  )
}

/** 大小那一行后面跟着的：「已下载」「没下完」；正在下时整行换成「76 MB / 182 MB」 */
export function FileDownloadNote({ download, size, lang }: { download: DesktopDownload | undefined; size: string; lang: string }) {
  const { t } = useTranslation()
  if (download?.state === 'active') {
    return <span className="download-count">{progressText(download, lang)}</span>
  }
  return (
    <>
      {size}
      {download?.state === 'done' && !download.missing && <> · <span className="download-ok">{t('downloads.done')}</span></>}
      {download?.state === 'failed' && <> · <span className="download-bad">{t('downloads.failed')}</span></>}
    </>
  )
}
