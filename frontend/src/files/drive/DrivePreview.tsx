import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { driveContentUrl, drivePreviewUrl, markOpened, type DriveItem } from '../../api/drive'
import { formatSize } from '../../api/files'
import { MOBILE, useMediaQuery } from '../../chat/useMediaQuery'
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, DownloadIcon, InfoIcon, SendIcon, UsersIcon } from '../../ui/icons'
import { FileBadgeIcon } from '../parts'
import { PdfPages } from './PdfPages'

const OFFICE = /\.(docx?|odt|rtf|xlsx?|ods|csv|pptx?|odp)$/i
const isPdf = (i: DriveItem) => i.mimeType === 'application/pdf' || /\.pdf$/i.test(i.name)
const isVideo = (i: DriveItem) => !!i.mimeType?.startsWith('video/')

/**
 * 在页面里看一个文件（ADR-0028）：图片、视频直接放；PDF 一页页画；Word、Excel、PPT 用服务器转成的 PDF，只能看。
 * ← → 换同一处的上一个、下一个文件，Esc 关掉。打开的文件记进「最近打开」
 */
export function DrivePreview({
  items,
  index,
  where,
  onIndex,
  onClose,
  onSend,
  onShare,
}: {
  /** 同一处能预览的文件，按列表里的顺序 */
  items: DriveItem[]
  index: number
  /** 标题下面那一行：在哪 */
  where?: string | null
  onIndex: (i: number) => void
  onClose: () => void
  onSend?: (item: DriveItem) => void
  onShare?: (item: DriveItem) => void
}) {
  const { t, i18n } = useTranslation()
  const narrow = useMediaQuery(MOBILE)
  const dialog = useRef<HTMLDialogElement>(null)
  const item = items[index]

  useEffect(() => {
    const d = dialog.current
    if (d && !d.open && typeof d.showModal === 'function') d.showModal()
  }, [])

  useEffect(() => {
    if (item) void markOpened(item.id)
  }, [item])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1)
      if (e.key === 'ArrowRight' && index < items.length - 1) onIndex(index + 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, items.length, onIndex])

  if (!item) return null
  const office = OFFICE.test(item.name)

  return (
    <dialog
      ref={dialog}
      className="drive-preview"
      aria-label={t('drive.preview.title', { name: item.name })}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <header className="drive-preview-head">
        {narrow ? (
          <button type="button" className="drive-preview-btn" aria-label={t('drive.preview.close')} onClick={onClose}>
            <CloseIcon />
          </button>
        ) : (
          <FileBadgeIcon file={{ mimeType: item.mimeType ?? '', fileName: item.name }} />
        )}
        <div className="drive-preview-title">
          <p className="name-clip">{item.name}</p>
          <p className="drive-preview-where name-clip">
            {[where, formatSize(item.size, i18n.language)].filter(Boolean).join(' · ')}
          </p>
        </div>
        {!narrow && (
          <>
            {onSend && (
              <button type="button" className="drive-preview-action" onClick={() => onSend(item)}>
                <SendIcon />
                {t('drive.sendToChat')}
              </button>
            )}
            {onShare && (
              <button type="button" className="drive-preview-action" onClick={() => onShare(item)}>
                <UsersIcon />
                {t('drive.share')}
              </button>
            )}
            <a className="drive-preview-action" href={driveContentUrl(item.id, true)} download={item.name}>
              <DownloadIcon />
              {t('files.download')}
            </a>
            <button type="button" className="drive-preview-btn" aria-label={t('drive.preview.close')} onClick={onClose}>
              <CloseIcon />
            </button>
          </>
        )}
      </header>

      <div className="drive-preview-body">
        {office && (
          <p className="drive-preview-note" role="status">
            <InfoIcon />
            {t('drive.preview.officeNote')}
          </p>
        )}
        {item.image ? (
          <img key={item.id} className="drive-preview-media" src={driveContentUrl(item.id)} alt={item.name} />
        ) : isVideo(item) ? (
          <video key={item.id} className="drive-preview-media" src={driveContentUrl(item.id)} controls playsInline />
        ) : isPdf(item) || office ? (
          <PdfPages key={item.id} url={drivePreviewUrl(item.id)} narrow={narrow} />
        ) : (
          <div className="pdf-status">
            <p>{t('drive.preview.cannot')}</p>
            <a className="btn btn-primary" href={driveContentUrl(item.id, true)} download={item.name}>
              <DownloadIcon />
              {t('files.download')}
            </a>
          </div>
        )}
        {!narrow && index > 0 && (
          <button type="button" className="drive-preview-nav is-prev" aria-label={t('drive.preview.prev')} onClick={() => onIndex(index - 1)}>
            <ChevronLeftIcon />
          </button>
        )}
        {!narrow && index < items.length - 1 && (
          <button type="button" className="drive-preview-nav is-next" aria-label={t('drive.preview.next')} onClick={() => onIndex(index + 1)}>
            <ChevronRightIcon />
          </button>
        )}
      </div>

      {items.length > 1 && !narrow && (
        <p className="drive-preview-count">{t('drive.preview.fileOf', { n: index + 1, total: items.length })}</p>
      )}
      {narrow && (
        <nav className="drive-preview-tabs">
          {onShare && (
            <button type="button" onClick={() => onShare(item)}>
              <UsersIcon />
              {t('drive.share')}
            </button>
          )}
          {onSend && (
            <button type="button" onClick={() => onSend(item)}>
              <SendIcon />
              {t('drive.sendToChat')}
            </button>
          )}
          <a href={driveContentUrl(item.id, true)} download={item.name}>
            <DownloadIcon />
            {t('files.download')}
          </a>
          {items.length > 1 && (
            <span className="drive-preview-swipe">
              <button type="button" aria-label={t('drive.preview.prev')} disabled={index === 0} onClick={() => onIndex(index - 1)}>
                <ChevronLeftIcon />
              </button>
              <button type="button" aria-label={t('drive.preview.next')} disabled={index === items.length - 1} onClick={() => onIndex(index + 1)}>
                <ChevronRightIcon />
              </button>
            </span>
          )}
        </nav>
      )}
    </dialog>
  )
}
