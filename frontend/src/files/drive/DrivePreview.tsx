import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import {
  driveKey,
  driveContentUrl,
  drivePlayUrl,
  driveThumbnailUrl,
  drivePreviewUrl,
  markOpened,
  useComments,
  useVersions,
  versionContentUrl,
  versionPreviewUrl,
  type DriveItem,
  type DriveVersion,
} from '../../api/drive'
import { formatSize } from '../../api/files'
import { useImageLoaded } from '../../lib/useImageLoaded'
import { ApiError } from '../../api/client'
import { errorMessage } from '../../lib/errors'
import { ConvoMenu, type ConvoMenuItem } from '../../chat/ConvoMenu'
import { FileEditor, type PhoneState } from '../../chat/FileEditor'
import { EditorStatus } from '../../chat/FilePane'
import { printMode, printPdf } from '../../chat/printPdf'
import { useFileEditing } from '../../chat/useFileEditing'
import { useWarmOffice } from '../../chat/warmOffice'
import type { MenuPicture } from '../../chat/imageMenu'
import { MenuImage } from '../../chat/MenuImage'
import { videoKeyDown, type VideoControls } from '../../chat/viewerVideoControls'
import { MOBILE, useMediaQuery } from '../../chat/useMediaQuery'
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  CommentIcon,
  DownloadIcon,
  HistoryIcon,
  InfoIcon,
  MoreIcon,
  PencilIcon,
  PrinterIcon,
  SearchIcon,
  SendIcon,
  UndoIcon,
  UsersIcon,
} from '../../ui/icons'
import { FileBadgeIcon } from '../parts'
import { CommentsPanel } from './CommentsPanel'
import { DriveVideo } from './DriveVideo'
import { PdfPages } from './PdfPages'
import { PhoneFileMenu, type PhoneFileAction } from './PhoneFileMenu'
import { VersionsPanel } from './VersionsPanel'

const OFFICE = /\.(docx?|odt|rtf|xlsx?|ods|csv|pptx?|odp)$/i
/** 编辑器认得的格式（ADR-0039），能不能改由服务器说（canEditOnline） */
const EDITABLE = /\.(docx|xlsx|pptx|pdf)$/i
/** 点开就直接进编辑器的：不用先看转成 PDF 的预览（Excel 转成 PDF 会切成几十页） */
const DIRECT = /\.(docx|xlsx|pptx)$/i
const WORD = /\.docx$/i
const isPdf = (i: DriveItem) => i.mimeType === 'application/pdf' || /\.pdf$/i.test(i.name)
const isVideo = (i: DriveItem) => !!i.mimeType?.startsWith('video/')

/** 预览右边那一栏：评论或者版本历史 */
export type PreviewPanel = 'comments' | 'versions' | null

/**
 * 在页面里看一个文件（ADR-0028）：图片、视频直接放；PDF 一页页画；Word、Excel、PPT 直接进编辑器（ADR-0039），
 * 改动自动存，点返回就关；没有编辑权限的人看到的是同一个编辑器，只是不能改。老格式（doc、xls……）、旧版本、
 * 编辑器用不了的时候看转成的 PDF。
 * ← → 换同一处的上一个、下一个文件，Esc 关掉；看视频时 ← → 是倒退、快进，换文件用 Shift+P / Shift+N（和聊天里一样）。打开的文件记进「最近打开」。
 * 右边一栏是评论或版本历史（ADR-0029），可以看旧版本。
 * PDF 能改的有「编辑」：编辑器占满下面，点「完成」回到预览
 */
export function DrivePreview({
  items,
  index,
  where,
  panel: initialPanel = null,
  apart = false,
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
  /** 占一整个标签页、窗口（ADR-0043）：不是弹窗，Esc 不关，左上角是关掉而不是返回 */
  apart?: boolean
  onIndex: (i: number) => void
  onClose: () => void
  onSend?: (item: DriveItem) => void
  onShare?: (item: DriveItem) => void
}) {
  const { t, i18n } = useTranslation()
  const narrow = useMediaQuery(MOBILE)
  const dialog = useRef<HTMLDialogElement>(null)
  /** 用不了编辑器的文件（没装、太大），或者打不开时选了「先看预览」 */
  const [noEditor, setNoEditor] = useState<string[]>([])
  const isDirect = (i: DriveItem | undefined) => !!i && DIRECT.test(i.name) && !noEditor.includes(i.id)
  const work = useFileEditing(isDirect(items[index]))
  const { editing, finishing, waiting } = work
  // 编辑时钉住这个文件：列表重新拉过、顺序变了也不换
  const [pinned, setPinned] = useState<DriveItem | null>(items[index] ?? null)
  /** 编辑器先关一下，等改动存成新的一版（要恢复旧版本、下载、发到聊天），好了再打开 */
  const [pausing, setPausing] = useState(false)
  const item = (editing || pausing) && pinned ? pinned : items[index]
  const direct = (editing || pausing) && isDirect(item)
  /** 编辑器里的文件读好了没有，能不能改 */
  const [ready, setReady] = useState<'edit' | 'viewer' | 'full' | null>(null)
  const [dirty, setDirty] = useState(false)
  const [problem, setProblem] = useState<ApiError | null>(null)
  /** ⋯ 菜单开在哪；挂进这个弹窗里，不然被弹窗盖住 */
  const [more, setMore] = useState<{ x: number; y: number; into: Element } | null>(null)
  const moreButton = useRef<HTMLButtonElement>(null)
  /** 手机上 ⋯ 从下面升起的那张单子 */
  const [sheet, setSheet] = useState(false)
  const [touch, setTouch] = useState<PhoneState>({ undo: false, editing: false })
  /** 正在准备打印 PDF：画到第几页了 */
  const [printing, setPrinting] = useState<{ n: number; total: number } | null>(null)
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
  const queryClient = useQueryClient()
  const { data: history, isLoading: asking } = useVersions(item && EDITABLE.test(item.name) ? item.id : null, work.pollMs)
  const latest = Math.max(item?.version ?? 1, history?.current ?? 1)
  // PDF 在手机上填不了字（编辑器不弹键盘），只在电脑上编辑
  const canEdit = !!item && !!history?.canEditOnline && !old && !(narrow && isPdf(item))
  useWarmOffice(item?.name ?? '', narrow, canEdit)
  /** 刚存成第几版（哪个文件的） */
  const [saved, setSaved] = useState<{ itemId: string; version: number } | null>(null)
  const { settled } = work
  if (item && waiting && latest > waiting.from) {
    settled()
    setSaved({ itemId: item.id, version: latest })
  }
  // 新的一版来了：列表里的大小、时间、第几版跟着更新
  const calm = useRef<((ok: boolean) => void) | null>(null)
  useEffect(() => {
    if (!saved) return
    calm.current?.(true)
    void queryClient.invalidateQueries({ queryKey: driveKey })
  }, [saved, queryClient])

  const edit = () => {
    setPinned(item)
    setSaved(null)
    setPanel(null)
    work.start()
  }
  /** 「完成」：最后几个字送到服务器了再关。大家都关掉后约 10 秒才有新的一版，预览先关了的话列表也要自己更新 */
  const finish = async () => {
    if (finishing) return
    const changed = await work.finish(latest, direct)
    if (changed) {
      for (const ms of [12_000, 30_000]) window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: driveKey }), ms)
    }
    if (direct) onClose()
  }
  // 直接打开的：还没读好、只能看的没有东西要存，马上关
  const close = editing && !(direct && ready !== 'edit') ? () => void finish() : onClose

  /** 编辑器先关掉，把改动存成新的一版。没改过马上就好；返回 false 是等不到（别人还开着） */
  const pause = async (): Promise<boolean> => {
    if (!editing || finishing) return !finishing
    // 断网了：存不成新的一版，编辑器别关
    if (work.offline) return false
    setProblem(null)
    setPausing(true)
    if (ready !== 'edit') {
      work.stop()
      return true
    }
    if (!(await work.finish(latest))) return true
    return new Promise((done) => {
      const timer = window.setTimeout(() => done(false), 40_000)
      calm.current = (ok) => {
        window.clearTimeout(timer)
        done(ok)
      }
    })
  }
  const resume = () => {
    calm.current = null
    if (!direct) return
    setPausing(false)
    setReady(null)
    setDirty(false)
    work.start()
  }
  /** 下载、发到聊天用的是存好的那一版：编辑器里有改动时先存好再做，不然拿到的是改之前的 */
  const withLatest = async (act: () => void) => {
    if (work.offline) return setProblem(new ApiError(0, 'network'))
    if (!direct || ready !== 'edit' || !(await work.changed())) return act()
    const ok = await pause()
    if (ok) act()
    else setProblem(new ApiError(409, 'drive_still_open'))
    resume()
  }

  /** 换别的文件：上一个的「正在存」不带过去；换到的是 Office 文件就直接进编辑器 */
  const show = (i: number) => {
    settled()
    onIndex(i)
    if (!isDirect(items[i])) return
    setPinned(items[i])
    setReady(null)
    setDirty(false)
    work.start()
  }
  // 点进编辑器（iframe）里时外面收不到点击，只知道窗口没了焦点：菜单也要收起来
  useEffect(() => {
    if (!more) return
    const away = () => setMore(null)
    window.addEventListener('blur', away)
    return () => window.removeEventListener('blur', away)
  }, [more])

  useEffect(() => {
    const d = dialog.current
    if (d && !d.open && typeof d.showModal === 'function') {
      if (apart) d.show()
      else d.showModal()
      // 焦点本来落在第一个按钮上，按空格会按到它：看视频时放在预览自己身上，空格就是播放 / 暂停
      // 手机上也不落在返回键上：一打开它就带着一圈框
      if (video.current || narrow) d.focus()
    }
  }, [narrow, apart])

  useEffect(() => {
    if (item) void markOpened(item.id)
  }, [item])

  useEffect(() => {
    if (editing || pausing) return
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : document.body
      const range = target instanceof HTMLInputElement && target.type === 'range'
      if ((target instanceof HTMLInputElement && !range) || target instanceof HTMLTextAreaElement) return
      const go = (dir: 1 | -1) => {
        if (items[index + dir]) show(index + dir)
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
  })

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
  /** 不用编辑器了，换成预览 */
  const giveUp = (id: string) => {
    setNoEditor((ids) => [...ids, id])
    work.stop()
  }
  const pauseNote: ReactNode = (
    <div className="file-pane-status" role="status">
      <span className="file-pane-spinner" aria-hidden="true" />
      <strong>{t('openFile.saving')}</strong>
    </div>
  )
  const office = OFFICE.test(item.name)
  const pdfLike = isPdf(item) || office
  /** 手机上看 PDF 跟着应用的深浅色；图片、视频还是深色 */
  const paper = narrow && !direct && pdfLike
  const open = comments.data?.open ?? item.comments ?? 0
  const contentUrl = old ? versionContentUrl(item.id, old.id!) : driveContentUrl(item.id)
  const downloadUrl = old ? versionContentUrl(item.id, old.id!, true) : driveContentUrl(item.id, true)
  // 视频预览放服务器转的播放版（旧版本放原片），下载是原片
  const videoUrl = old ? contentUrl : drivePlayUrl(item.id)
  const toggle = (p: Exclude<PreviewPanel, null>) => setPanel(panel === p ? null : p)
  const version = old?.number ?? latest
  const sub = [where, version > 1 ? t('drive.versions.number', { n: version }) : null, formatSize(old?.size ?? item.size, i18n.language)]
  const image = old ? !!old.mimeType?.startsWith('image/') : item.image
  const commentsLabel = open > 0 ? t('drive.comments.button', { count: open }) : t('drive.comments.title')
  const state = problem ? errorMessage(problem, t)
    : work.offline ? t(`offlineEdits.${work.offline}`)
    : finishing || pausing || dirty ? t('drive.preview.savingNow')
      : ready === 'edit' ? t('drive.preview.saved') : ready === 'full' ? t('drive.preview.fullViewOnly') : t('drive.preview.viewOnly')
  const download = () => {
    const a = document.createElement('a')
    a.href = downloadUrl
    a.download = item.name
    a.click()
  }
  const sendToChat = () => onSend && void withLatest(() => onSend(item))
  /** 手机上打印 PDF：画成一页一页再打印。编辑器里的由编辑器做 */
  const printFile = () => {
    setPrinting({ n: 0, total: 0 })
    fetch(old ? contentUrl : drivePreviewUrl(item.id), { credentials: 'include' })
      .then((r) => r.ok ? r.arrayBuffer() : Promise.reject(new ApiError(r.status, 'unknown')))
      .then((data) => printPdf(data, true, (n, total) => setPrinting({ n, total })))
      .catch(() => setProblem(new ApiError(0, 'network')))
      .finally(() => setPrinting(null))
  }
  const inEditor = direct && !old && ready !== null && !pausing
  /** 手机上 ⋯ 里的两组 */
  const rows: PhoneFileAction[][] = [
    [
      { key: 'comments', label: t('drive.comments.title'), value: open > 0 ? String(open) : '', icon: <CommentIcon />, act: () => setPanel('comments') },
      { key: 'versions', label: t('drive.versions.title'), value: t('drive.versions.number', { n: latest }), icon: <HistoryIcon />, act: () => setPanel('versions') },
      ...(onShare ? [{ key: 'share', label: t('drive.share'), icon: <UsersIcon />, act: () => onShare(item) }] : []),
      ...(onSend ? [{ key: 'send', label: t('drive.sendToChat'), icon: <SendIcon />, act: sendToChat }] : []),
    ],
    [
      ...(inEditor ? [{ key: 'find', label: t('openFile.find'), icon: <SearchIcon />, act: () => work.editor.current?.run('find') }] : []),
      { key: 'download', label: isVideo(item) ? t('files.downloadOriginalVideo') : t('files.download'), icon: <DownloadIcon />,
        act: () => (old ? download() : void withLatest(download)) },
      ...(inEditor ? [{ key: 'print', label: t('openFile.print'), icon: <PrinterIcon />, act: () => work.editor.current?.run('print') }]
        : isPdf(item) && !old && printMode(true) === 'pages' ? [{ key: 'print', label: t('openFile.print'), icon: <PrinterIcon />, act: printFile }] : []),
    ],
  ]
  const menu: ConvoMenuItem[] = [
    ...(onSend ? [{ key: 'send', label: t('drive.sendToChat'), icon: <SendIcon />, onSelect: () => void withLatest(() => onSend(item)) }] : []),
    {
      key: 'download',
      label: isVideo(item) ? t('files.downloadOriginalVideo') : t('files.download'),
      icon: <DownloadIcon />,
      onSelect: () => (old ? download() : void withLatest(download)),
    },
  ]
  const moreMenu = (
    <button ref={moreButton} type="button" className="drive-preview-btn" aria-label={t('drive.preview.actions')} aria-haspopup={narrow ? 'dialog' : 'menu'}
      aria-expanded={narrow ? undefined : more !== null}
      onClick={(e) => {
        if (narrow) return setSheet(true)
        const box = e.currentTarget.getBoundingClientRect()
        setMore(more ? null : { x: box.right, y: box.bottom + 6, into: e.currentTarget.closest('dialog')! })
      }}>
      <MoreIcon />
    </button>
  )

  return (
    <dialog
      ref={dialog}
      className={`drive-preview${panel ? ' has-side' : ''}${direct || paper ? ' is-direct' : ''}${paper ? ' is-paper' : ''}`}
      aria-label={t('drive.preview.title', { name: item.name })}
      tabIndex={-1}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        close()
      }}
    >
      <header className="drive-preview-head">
        <button type="button" className="drive-preview-btn is-back" aria-label={t(apart ? 'common.close' : 'common.back')} title={t(apart ? 'common.close' : 'common.back')} disabled={finishing} onClick={close}>
          {apart ? <CloseIcon /> : <ArrowLeftIcon />}
        </button>
        {!narrow && <FileBadgeIcon file={{ mimeType: item.mimeType ?? '', fileName: item.name }} />}
        <div className="drive-preview-title">
          <p className="name-clip">{item.name}</p>
          {direct && !old && (ready || pausing) ? (
            <p className={`drive-preview-where drive-preview-state name-clip${problem || work.offline ? ' is-warn' : ready === 'edit' ? ' is-ok' : ''}`} role="status">{state}</p>
          ) : (
            <p className="drive-preview-where name-clip">{editing && !direct ? t(work.offline ? `offlineEdits.${work.offline}` : finishing ? 'openFile.finishing' : 'openFile.editing') : sub.filter(Boolean).join(' · ')}</p>
          )}
        </div>
        {canEdit && !editing && !pausing && (
          <button type="button" className="btn btn-primary btn-small" onClick={edit}>
            <PencilIcon width={15} height={15} aria-hidden="true" />
            {t('openFile.edit')}
          </button>
        )}
        {editing && !direct ? (
          <button type="button" className="btn btn-primary btn-small" disabled={finishing} onClick={close}>{t('openFile.done')}</button>
        ) : narrow ? (
          <>
            {inEditor && ready === 'edit' && (touch.editing || !WORD.test(item.name)) && (
              <button type="button" className="drive-preview-btn" aria-label={t('openFile.undo')} disabled={!touch.undo} onClick={() => work.editor.current?.run('undo')}>
                <UndoIcon />
              </button>
            )}
            {moreMenu}
          </>
        ) : (
          <>
            <button type="button" className="drive-preview-action" aria-pressed={panel === 'comments'} onClick={() => toggle('comments')}>
              <CommentIcon />
              {commentsLabel}
            </button>
            <button type="button" className="drive-preview-action" aria-pressed={panel === 'versions'} onClick={() => toggle('versions')}>
              <HistoryIcon />
              {t('drive.versions.title')}
            </button>
            {onShare && (
              <button type="button" className="drive-preview-action" onClick={() => onShare(item)}>
                <UsersIcon />
                {t('drive.share')}
              </button>
            )}
            {moreMenu}
          </>
        )}
      </header>

      <div className="drive-preview-main">
        <div className="drive-preview-stage">
        {editing && (
          <FileEditor ref={work.editor} url={`/api/drive/items/${item.id}/editor`} name={item.name} phone={narrow}
            phoneBar={{ asks: onSend ? ['comments', 'send'] : ['comments'] }} onPhone={setTouch}
            onAsk={(what) => (what === 'send' ? sendToChat() : setPanel('comments'))}
            onOffline={(now) => {
              work.onOffline(now)
              setDirty(false)
              setProblem(null)
            }}
            onDirty={(now) => {
              work.onDirty(now)
              setDirty(now)
              if (now) setProblem(null)
            }}
            onOpened={(locked) => setReady(locked ?? 'edit')}
            onUnavailable={() => giveUp(item.id)}
            status={(failed, retry) => (
              <EditorStatus failed={failed} retry={retry} instead={direct && (
                <button type="button" className="btn btn-quiet" onClick={() => giveUp(item.id)}>{t('drive.preview.instead')}</button>
              )} />
            )} />
        )}
        {pausing && !old && <div className="file-pane-editor">{pauseNote}</div>}
        {/* 看旧版本时盖在编辑器上面：编辑器不关，正在改的接着改 */}
        {(old || !(editing || pausing)) && (
        <div className="drive-preview-body">
          {(waiting || saved?.itemId === item.id) && !old && (
            <p className="drive-preview-note" role="status">
              <InfoIcon />
              {waiting ? t(waiting.slow ? 'openFile.savingOthers' : 'openFile.saving') : t('openFile.saved', { n: saved?.version })}
            </p>
          )}
          {old && (
            <p className="drive-preview-note is-old" role="status">
              <HistoryIcon />
              {t('drive.versions.viewing', { n: old.number })}
              <button type="button" className="drive-side-link" onClick={() => setViewing(null)}>
                {t('drive.versions.backToLatest')}
              </button>
            </p>
          )}
          {office && !old && !waiting && saved?.itemId !== item.id && !asking && (
            <p className="drive-preview-note" role="status">
              <InfoIcon />
              {t(canEdit ? 'drive.preview.officeEdit' : 'drive.preview.officeNote')}
            </p>
          )}
          {image ? (
            <PreviewImage key={contentUrl} src={contentUrl} download={downloadUrl} alt={item.name} placeholder={!old ? item : null} />
          ) : isVideo(item) ? (
            <DriveVideo key={videoUrl} item={item} src={videoUrl} old={!!old} autoPlay={!old && item.id === openedId} onState={onVideo} />
          ) : pdfLike && (old || item.preview !== false) ? (
            <PdfPages
              key={old ? `v-${old.id}` : `${item.id}-${latest}`}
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
          {!narrow && !editing && index > 0 && (
            <button type="button" className="drive-preview-nav is-prev" aria-label={t('drive.preview.prev')}
              title={isVideo(item) ? `${t('drive.preview.prev')} (Shift+P)` : undefined} onClick={() => show(index - 1)}>
              <ChevronLeftIcon />
            </button>
          )}
          {!narrow && !editing && index < items.length - 1 && (
            <button type="button" className="drive-preview-nav is-next" aria-label={t('drive.preview.next')}
              title={isVideo(item) ? `${t('drive.preview.next')} (Shift+N)` : undefined} onClick={() => show(index + 1)}>
              <ChevronRightIcon />
            </button>
          )}
        </div>
        )}
        </div>
        {panel === 'comments' && (
          <CommentsPanel key={item.id} item={item} page={pdfLike && !old && !direct ? page : null} onJump={direct ? undefined : goTo} onClose={() => setPanel(null)} />
        )}
        {panel === 'versions' && (
          <VersionsPanel
            key={item.id}
            item={item}
            viewing={old}
            onView={(v) => setViewing(v ? { itemId: item.id, version: v } : null)}
            onChanging={direct ? pause : undefined}
            onChanged={direct ? resume : undefined}
            onClose={() => setPanel(null)}
          />
        )}
      </div>

      {items.length > 1 && !narrow && !panel && !editing && (
        <p className="drive-preview-count">{t('drive.preview.fileOf', { n: index + 1, total: items.length })}</p>
      )}
      {narrow && (
        <PhoneFileMenu open={sheet} name={item.name} groups={rows} onClose={() => setSheet(false)} />
      )}
      {printing && (
        <div className="file-pane-editor-wait is-sending">
          <div className="file-pane-status" role="status">
            <span className="file-pane-spinner" aria-hidden="true" />
            <strong>{printing.total ? t('openFile.printing', printing) : t('drive.preview.loading')}</strong>
          </div>
        </div>
      )}
      {more && (
        <ConvoMenu x={more.x} y={more.y} alignRight label={t('drive.preview.actions')} items={menu} container={more.into}
          onClose={(focus) => {
            setMore(null)
            if (focus) moreButton.current?.focus()
          }} />
      )}
      {narrow && !editing && !pausing && (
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
          {items.length > 1 && !paper && (
            <span className="drive-preview-swipe">
              <button type="button" aria-label={t('drive.preview.prev')} disabled={index === 0} onClick={() => show(index - 1)}>
                <ChevronLeftIcon />
              </button>
              <button type="button" aria-label={t('drive.preview.next')} disabled={index === items.length - 1} onClick={() => show(index + 1)}>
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
