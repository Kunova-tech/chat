import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { fileUrl, formatSize } from '../api/files'
import { PdfPages } from '../files/drive/PdfPages'
import { FileBadgeIcon } from '../files/parts'
import { CloseIcon, DownloadIcon } from '../ui/icons'
import type { SharedFile } from './detailsPanelState'
import { MOBILE, useMediaQuery } from './useMediaQuery'

/** 在页面里看聊天里发过的 PDF，样子和网盘的预览（DrivePreview）一样，没有评论和版本 */
export function PdfViewer({ file, sender, onClose }: { file: SharedFile; sender: string; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const narrow = useMediaQuery(MOBILE)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current
    if (d && !d.open && typeof d.showModal === 'function') d.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="drive-preview"
      aria-label={t('drive.preview.title', { name: file.fileName })}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <header className="drive-preview-head">
        {!narrow && <FileBadgeIcon file={file} />}
        <div className="drive-preview-title">
          <p className="name-clip">{file.fileName}</p>
          <p className="drive-preview-where name-clip">{sender} · {formatSize(file.size, i18n.language)}</p>
        </div>
        <a className={narrow ? 'drive-preview-btn' : 'drive-preview-action'} href={fileUrl(file.id, true)} download={file.fileName} aria-label={t('files.download')}>
          <DownloadIcon />
          {!narrow && t('files.download')}
        </a>
        <button type="button" className="drive-preview-btn" aria-label={t('drive.preview.close')} onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      <div className="drive-preview-main">
        <div className="drive-preview-body">
          <PdfPages url={fileUrl(file.id)} narrow={narrow} />
        </div>
      </div>
    </dialog>
  )
}
