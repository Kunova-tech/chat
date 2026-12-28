import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import {
  driveContentUrl,
  drivePlayUrl,
  driveThumbnailUrl,
  drivePreviewUrl,
  markOpened,
  useComments,
  versionContentUrl,
  versionPreviewUrl,
  type DriveItem,
  type DriveVersion,
} from '../../api/drive'
import { formatSize } from '../../api/files'
import { useImageLoaded } from '../../lib/useImageLoaded'
import type { MenuPicture } from '../../chat/imageMenu'
import { MenuImage } from '../../chat/MenuImage'
import { videoKeyDown, type VideoControls } from '../../chat/viewerVideoControls'
import { MOBILE, useMediaQuery } from '../../chat/useMediaQuery'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  CommentIcon,
  DownloadIcon,
  HistoryIcon,
  InfoIcon,
  SendIcon,
  UsersIcon,
} from '../../ui/icons'
import { FileBadgeIcon } from '../parts'
import { CommentsPanel } from './CommentsPanel'
import { DriveVideo } from './DriveVideo'
import { PdfPages } from './PdfPages'
import { VersionsPanel } from './VersionsPanel'

const OFFICE = /\.(docx?|odt|rtf|xlsx?|ods|csv|pptx?|odp)$/i
const isPdf = (i: DriveItem) => i.mimeType === 'application/pdf' || /\.pdf$/i.test(i.name)
const isVideo = (i: DriveItem) => !!i.mimeType?.startsWith('video/')

/** 预览右边那一栏：评论或者版本历史 */
export type PreviewPanel = 'comments' | 'versions' | null

/**
 * 在页面里看一个文件（ADR-0028）：图片、视频直接放；PDF 一页页画；Word、Excel、PPT 用服务器转成的 PDF，只能看。
 * ← → 换同一处的上一个、下一个文件，Esc 关掉；看视频时 ← → 是倒退、快进，换文件用 Shift+P / Shift+N（和聊天里一样）。打开的文件记进「最近打开」。
 * 右边一栏是评论或版本历史（ADR-0029），可以看旧版本
 */
export function DrivePreview({
  items,
  index,
  where,
  panel: initialPanel = null,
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
  /** 打开时右边先显示什么 */
  panel?: PreviewPanel
  onIndex: (i: number) => void
  onClose: () => void
  onSend?: (item: DriveItem) => void
  onShare?: (item: DriveItem) => void
}) {
  const { t, i18n } = useTranslation()
  const narrow = useMediaQuery(MOBILE)
  const dialog = useRef<HTMLDialogElement>(null)
  const item = items[index]
  // 正在放的视频（不是视频时是 null）；点开预览时点的那个是视频就直接开始放
  const video = useRef<VideoControls | null>(null)
  const [openedId] = useState(item?.id)
  const [panel, setPanel] = useState<PreviewPanel>(initialPanel)
  // 正在看的旧版本（换了文件就不算了）
  const [viewing, setViewing] = useState<{ itemId: string; version: DriveVersion } | null>(null)
  const [page, setPage] = useState<number | null>(null)
  const [jump, setJump] = useState<{ page: number; at: number } | null>(null)
  const comments = useComments(item?.id ?? null)
  const old = viewing && viewing.itemId === item?.id ? viewing.version : null

  useEffect(() => {
    const d = dialog.current
    if (d && !d.open && typeof d.showModal === 'function') {
      d.showModal()
      // 焦点本来落在第一个按钮上，按空格会按到它：看视频时放在预览自己身上，空格就是播放 / 暂停
      if (video.current) d.focus()
    }
  }, [])

  useEffect(() => {
    if (item) void markOpened(item.id)
  }, [item])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : document.body
      const range = target instanceof HTMLInputElement && target.type === 'range'
      if ((target instanceof HTMLInputElement && !range) || target instanceof HTMLTextAreaElement) return
      const go = (dir: 1 | -1) => {
        if (items[index + dir]) onIndex(index + dir)
      }
      // 上面又开了别的弹窗（分享、发到聊天）：按键归它，不动底下的视频
      const mine = target === document.body || !!dialog.current?.contains(target)
      if (video.current && (!mine || videoKeyDown(e, target, video.current, go))) return
      if (range) return
      if (e.key === 'ArrowLeft') go(-1)
      if (e.key === 'ArrowRight') go(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, items, onIndex])

  // 每页有几条没解决的评论，页旁边标出来
  const marks = useMemo(() => {
    const result: Record<number, number> = {}
    for (const c of comments.data?.comments ?? []) {
      if (!c.resolved && c.page) result[c.page] = (result[c.page] ?? 0) + 1
    }
    return result
  }, [comments.data])
  const onVideo = useCallback((s: VideoControls | null) => {
    video.current = s
  }, [])
  const onPage = useCallback((n: number) => setPage(n), [])
  const goTo = useCallback((n: number) => setJump({ page: n, at: Date.now() }), [])

  if (!item) return null
  const office = OFFICE.test(item.name)
  const pdfLike = isPdf(item) || office
  const open = comments.data?.open ?? item.comments ?? 0
  const contentUrl = old ? versionContentUrl(item.id, old.id!) : driveContentUrl(item.id)
  const downloadUrl = old ? versionContentUrl(item.id, old.id!, true) : driveContentUrl(item.id, true)
  // 视频预览放服务器转的播放版（旧版本放原片），下载是原片
  const videoUrl = old ? contentUrl : drivePlayUrl(item.id)
  const toggle = (p: Exclude<PreviewPanel, null>) => setPanel(panel === p ? null : p)
  const version = old?.number ?? item.version ?? 1
  const sub = [where, version > 1 ? t('drive.versions.number', { n: version }) : null, formatSize(old?.size ?? item.size, i18n.language)]
  const image = old ? !!old.mimeType?.startsWith('image/') : item.image

  return (
    <dialog
      ref={dialog}
      className={`drive-preview${panel ? ' has-side' : ''}`}
      aria-label={t('drive.preview.title', { name: item.name })}
      tabIndex={-1}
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
          <p className="drive-preview-where name-clip">{sub.filter(Boolean).join(' · ')}</p>
        </div>
        {narrow ? (
          <button
            type="button"
            className="drive-preview-btn"
            aria-label={t('drive.versions.title')}
            aria-pressed={panel === 'versions'}
            onClick={() => toggle('versions')}
          >
            <HistoryIcon />
          </button>
        ) : (
          <>
            <button type="button" className="drive-preview-action" aria-pressed={panel === 'versions'} onClick={() => toggle('versions')}>
              <HistoryIcon />
              {t('drive.versions.title')}
            </button>
            <button type="button" className="drive-preview-action" aria-pressed={panel === 'comments'} onClick={() => toggle('comments')}>
              <CommentIcon />
              {open > 0 ? t('drive.comments.button', { count: open }) : t('drive.comments.title')}
            </button>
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
            <a className="drive-preview-action" href={downloadUrl} download={item.name}>
              <DownloadIcon />
              {isVideo(item) ? t('files.downloadOriginalVideo') : t('files.download')}
            </a>
            <button type="button" className="drive-preview-btn" aria-label={t('drive.preview.close')} onClick={onClose}>
              <CloseIcon />
            </button>
          </>
        )}
      </header>

      <div className="drive-preview-main">
        <div className="drive-preview-body">
          {old && (
            <p className="drive-preview-note is-old" role="status">
              <HistoryIcon />
              {t('drive.versions.viewing', { n: old.number })}
              <button type="button" className="drive-side-link" onClick={() => setViewing(null)}>
                {t('drive.versions.backToLatest')}
              </button>
            </p>
          )}
          {office && !old && (
            <p className="drive-preview-note" role="status">
              <InfoIcon />
              {t('drive.preview.officeNote')}
            </p>
          )}
          {image ? (
            <PreviewImage key={contentUrl} src={contentUrl} download={downloadUrl} alt={item.name} placeholder={!old ? item : null} />
          ) : isVideo(item) ? (
            <DriveVideo key={videoUrl} item={item} src={videoUrl} old={!!old} autoPlay={!old && item.id === openedId} onState={onVideo} />
          ) : pdfLike && (old || item.preview !== false) ? (
            <PdfPages
              key={old ? `v-${old.id}` : `${item.id}-${item.version ?? 1}`}
              url={old ? versionPreviewUrl(item.id, old.id!) : drivePreviewUrl(item.id)}
              narrow={narrow}
              onPage={onPage}
              marks={old ? undefined : marks}
              onMark={(n) => {
                setPanel('comments')
                goTo(n)
              }}
              jump={jump}
            />
          ) : (
            <div className="pdf-status">
              <p>{t('drive.preview.cannot')}</p>
              <a className="btn btn-primary" href={downloadUrl} download={item.name}>
                <DownloadIcon />
                {t('files.download')}
              </a>
            </div>
          )}
          {!narrow && index > 0 && (
            <button type="button" className="drive-preview-nav is-prev" aria-label={t('drive.preview.prev')}
              title={isVideo(item) ? `${t('drive.preview.prev')} (Shift+P)` : undefined} onClick={() => onIndex(index - 1)}>
              <ChevronLeftIcon />
            </button>
          )}
          {!narrow && index < items.length - 1 && (
            <button type="button" className="drive-preview-nav is-next" aria-label={t('drive.preview.next')}
              title={isVideo(item) ? `${t('drive.preview.next')} (Shift+N)` : undefined} onClick={() => onIndex(index + 1)}>
              <ChevronRightIcon />
            </button>
          )}
        </div>
        {panel === 'comments' && (
          <CommentsPanel key={item.id} item={item} page={pdfLike && !old ? page : null} onJump={goTo} onClose={() => setPanel(null)} />
        )}
        {panel === 'versions' && (
          <VersionsPanel
            key={item.id}
            item={item}
            viewing={old}
            onView={(v) => setViewing(v ? { itemId: item.id, version: v } : null)}
            onClose={() => setPanel(null)}
          />
        )}
      </div>

      {items.length > 1 && !narrow && !panel && (
        <p className="drive-preview-count">{t('drive.preview.fileOf', { n: index + 1, total: items.length })}</p>
      )}
      {narrow && (
        <nav className="drive-preview-tabs">
          <button type="button" aria-pressed={panel === 'comments'} onClick={() => toggle('comments')}>
            <CommentIcon />
            {open > 0 ? t('drive.comments.button', { count: open }) : t('drive.comments.title')}
          </button>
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
          <a href={downloadUrl} download={item.name}>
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

/**
 * 预览里的图片：原图没下载完之前先把列表里已经显示过的缩略图放大垫着（不黑屏），下载完换上原图。
 * placeholder 是有缩略图、知道尺寸的文件（看旧版本时没有：缩略图是现在这一版的）。
 * 鼠标右键能复制、下载，都是原图
 */
export function PreviewImage({ src, download, alt, placeholder }: { src: string; download: string; alt: string; placeholder: DriveItem | null }) {
  const ready = useImageLoaded(src)
  const fill = !ready && !!placeholder?.thumbnail && !!placeholder.width && !!placeholder.height
  const picture: MenuPicture = { src, download }
  if (!fill || !placeholder) return <MenuImage picture={picture} className="drive-preview-media" src={src} alt={alt} />
  // 缩略图只有 480 像素：撑到原图在这里会有的大小（不超过原图的像素），换上原图时不跳
  const size = { '--w': `${placeholder.width}px`, '--h': `${placeholder.height}px` } as CSSProperties
  return <MenuImage picture={picture} className="drive-preview-media is-placeholder" src={driveThumbnailUrl(placeholder.id)} alt={alt} style={size} />
}
