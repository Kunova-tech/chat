import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDriveActions } from '../api/drive'
import { fileUrl, formatSize } from '../api/files'
import { useFileHistory } from '../api/fileVersions'
import { filePreviewUrl, useWorkbook, type Workbook } from '../api/sheets'
import type { FileQuote } from '../api/types'
import { isDesktopApp } from '../desktop/bridge'
import { canOpenApart, chatFilePath } from '../files/apart'
import { fileTime } from '../files/fileKind'
import { FileBadgeIcon } from '../files/parts'
import '../styles/files.css'
import { PdfPages } from '../files/drive/PdfPages'
import { errorMessage } from '../lib/errors'
import { ArrowLeftIcon, CloseIcon, DownloadIcon, FolderIcon, ForwardIcon, MaximizeIcon, MinimizeIcon, MoreIcon, NewTabIcon, PencilIcon, HistoryIcon, ReplyIcon, UndoIcon } from '../ui/icons'
import { ApiError } from '../api/client'
import { ConvoMenu } from './ConvoMenu'
import { FileEditor, type PhoneState } from './FileEditor'
import { FileHistoryDialog } from './FileHistoryDialog'
import { startFileQuote } from './fileQuoteDraft'
import { ForwardDialog } from './ForwardDialog'
import { useMessageStore } from './messageStore'
import { displayName, type MemberMap } from './names'
import { editableKind, isSlides, MAX_OPEN_BYTES, openedAs, quotePlace, type OpenedFile } from './openFile'
import { SheetGrid, type PickedCell } from './SheetGrid'
import { cellName, parseCell } from './sheetLayout'
import { EditorTimeout, useFileEditing } from './useFileEditing'
import { useWarmOffice } from './warmOffice'

interface Props {
  conversationId: string
  opened: OpenedFile
  members: MemberMap
  /** 手机：整屏盖住，左上角是返回 */
  phone: boolean
  /** 占满聊天和文件两栏 */
  wide: boolean
  /** 窗口太窄，本来就盖住聊天：没有放大、缩回 */
  alone: boolean
  /** 能不能在这个会话里发消息：不能就没有「引用」 */
  canQuote: boolean
  /** 占一整个标签页、窗口（ADR-0043）：没有放大、缩回，Esc 不关 */
  apart?: boolean
  onWide: (wide: boolean) => void
  onClose: () => void
}

/** 在聊天里打开的文件（ADR-0038）：上面是名字和按钮，中间是内容，下面是第几页（工作表）和「引用」。能编辑的点「编辑」换成在线编辑器（ADR-0039） */
export function FilePane({ conversationId, opened, members, phone, wide, alone, canQuote, apart = false, onWide, onClose }: Props) {
  const { t, i18n } = useTranslation()
  const { file, source } = opened
  const dialog = useRef<HTMLDialogElement>(null)
  const pane = useRef<HTMLElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; container?: Element } | null>(null)
  const [forwarding, setForwarding] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const { saveAttachment } = useDriveActions()

  // 看的是第几版。点开（点文件、点引用）都是最新的一版；打开以后有人又存了新的不自动换（可能正看到一半），
  // 上面写一句、点了才换；自己改完的直接换。picked 是定下来的那一版，没有是刚打开、还在问服务器最新是第几版
  const versioned = editableKind(file)
  const [picked, setPicked] = useState<{ at: number; version?: number }>({ at: opened.at })
  const work = useFileEditing(opened.edit)
  const { editing, finishing, waiting } = work
  const [historyOpen, setHistoryOpen] = useState(false)
  const [touch, setTouch] = useState<PhoneState>({ undo: false, editing: false })
  const wasWide = useRef(false)
  const { data: history, refetch, isFetching } = useFileHistory(file.id, versioned, work.pollMs)
  // 消息推来了更新的版本（别人改的）：重新问一次
  const pushed = useMessageStore((s) => s.byConversation[conversationId]?.messages.find((m) => m.id === source.messageId)
    ?.attachments.find((a) => a.id === file.id)?.version ?? 1)
  const latest = Math.max(history?.version ?? 1, pushed, file.version ?? 1)
  const stale = history !== undefined && pushed > history.version
  // 引用里带的版本号可能是旧的（文件后来改过），等服务器说了才定；问不到就按知道的算
  if (picked.at !== opened.at) setPicked({ at: opened.at })
  else if (picked.version === undefined && !isFetching) setPicked({ at: opened.at, version: latest })
  const shown = picked.version ?? latest
  useEffect(() => {
    if (stale) void refetch()
  }, [stale, refetch])
  if (waiting && latest > waiting.from) {
    work.settled()
    setPicked({ at: opened.at, version: latest })
    setNote(t('openFile.saved', { n: latest }))
  }
  const version = versioned ? shown : undefined
  const old = versioned && shown < latest

  const edit = () => {
    wasWide.current = wide
    setNote(null)
    work.start()
    onWide(true)
  }
  /** 「完成」：最后几个字送到服务器了再关，最多等 5 秒 */
  const finish = async () => {
    if (finishing) return
    await work.finish(latest)
    onWide(wasWide.current)
  }
  /* PDF 在手机上填不了字（编辑器不弹键盘），只在电脑上编辑 */
  const canEdit = !!history?.canEdit && !old && !(phone && file.mimeType === 'application/pdf')
  useWarmOffice(file.fileName, phone, canEdit)
  const close = editing ? () => void finish() : onClose

  useEffect(() => {
    const d = dialog.current
    if (d && !d.open && typeof d.showModal === 'function') d.showModal()
  }, [phone])
  // 电脑上打开了就把焦点放过来：方向键能滚、能选格子，Esc 能关
  useEffect(() => {
    if (!phone) pane.current?.focus({ preventScroll: true })
  }, [phone, file.id])
  useEffect(() => {
    if (!note) return
    const timer = window.setTimeout(() => setNote(null), 4000)
    return () => window.clearTimeout(timer)
  }, [note])

  const quote = (place: Pick<FileQuote, 'page' | 'sheet' | 'cell' | 'text'>) => {
    if (phone || alone) onClose()
    else onWide(false)
    const draft: FileQuote = { attachment: file, messageId: source.messageId, senderId: source.senderId, sentAt: source.sentAt, version, ...place }
    // 手机上等整屏的那层关掉，输入框才拿得到焦点
    if (phone) window.setTimeout(() => startFileQuote(conversationId, draft))
    else startFileQuote(conversationId, draft)
  }
  const save = () =>
    saveAttachment.mutate({ attachmentId: file.id }, {
      onSuccess: () => setNote(t('drive.savedToDrive')),
      onError: (e) => setNote(errorMessage(e, t)),
    })

  const size = formatSize(history?.versions.find((v) => v.number === shown)?.size ?? file.size, i18n.language)
  const download = (
    <a className="btn btn-quiet" href={fileUrl(file.id, true, version)} download={file.fileName}>
      <DownloadIcon width={16} height={16} aria-hidden="true" />
      {t('openFile.downloadOriginal')}
    </a>
  )
  const views = { opened, version, download, quote: canQuote ? quote : undefined, phone }
  const content = (
    <>
      <header className="file-pane-head">
        {phone && (
          <button type="button" className="icon-button" aria-label={t('common.back')} onClick={close}>
            <ArrowLeftIcon />
          </button>
        )}
        {!phone && <FileBadgeIcon file={file} />}
        <div className="file-pane-title">
          <h2 className="name-clip" title={file.fileName}>{file.fileName}</h2>
          <p className="name-clip">
            {editing ? t(work.offline ? `offlineEdits.${work.offline}` : finishing ? 'openFile.finishing' : 'openFile.editing')
              : `${displayName(members, source.senderId, t)} · ${fileTime(source.sentAt, i18n.language, t)} · ${size}${
                latest > 1 ? ` · ${t('drive.versions.number', { n: shown })}` : ''}`}
          </p>
        </div>
        {editing && phone && (
          <button type="button" className="icon-button" aria-label={t('openFile.undo')} disabled={!touch.undo} onClick={() => work.editor.current?.run('undo')}>
            <UndoIcon />
          </button>
        )}
        {editing ? (
          <button type="button" className="btn btn-primary btn-small" disabled={finishing} onClick={close}>{t('openFile.done')}</button>
        ) : (
          <>
        {canEdit && (
          <button type="button" className="btn btn-primary btn-small file-pane-edit" onClick={edit}>
            <PencilIcon width={15} height={15} aria-hidden="true" />
            {t('openFile.edit')}
          </button>
        )}
        <a className="icon-button" href={fileUrl(file.id, true, version)} download={file.fileName} aria-label={t('files.download')} title={t('files.download')}>
          <DownloadIcon />
        </a>
        <button ref={more} type="button" className="icon-button" aria-haspopup="menu" aria-expanded={menu !== null} aria-label={t('openFile.more')}
          title={t('openFile.more')} onClick={() => {
            const box = more.current!.getBoundingClientRect()
            setMenu({ x: box.right, y: box.bottom + 6, container: dialog.current ?? undefined })
          }}>
          <MoreIcon />
        </button>
          </>
        )}
        {!phone && !apart && !editing && canOpenApart() && (
          <a className="icon-button" href={chatFilePath(conversationId, opened)} target="_blank" rel="noopener"
            aria-label={t(isDesktopApp ? 'openFile.apartWindow' : 'openFile.apartTab')} title={t(isDesktopApp ? 'openFile.apartWindow' : 'openFile.apartTab')}
            // 等浏览器打开了再关这边
            onClick={() => window.setTimeout(onClose)}>
            <NewTabIcon />
          </a>
        )}
        {!phone && !alone && (
          <button type="button" className="icon-button" aria-label={t(wide ? 'openFile.shrink' : 'openFile.expand')}
            title={t(wide ? 'openFile.shrink' : 'openFile.expand')} onClick={() => onWide(!wide)}>
            {wide ? <MinimizeIcon /> : <MaximizeIcon />}
          </button>
        )}
        {!phone && (
          <button type="button" className="icon-button" aria-label={t('common.close')} title={t('common.close')} disabled={finishing} onClick={close}>
            <CloseIcon />
          </button>
        )}
      </header>
      {note && <p className="file-pane-note" role="status">{note}</p>}
      {waiting && <p className="file-pane-note" role="status">{t(waiting.slow ? 'openFile.savingOthers' : 'openFile.saving')}</p>}
      {old && !editing && !waiting && (
        <p className="file-pane-note is-old">
          <span>{t('openFile.oldVersion', { n: shown, latest })}</span>
          <button type="button" className="btn btn-quiet btn-small" onClick={() => setPicked({ at: opened.at, version: latest })}>
            {t('openFile.seeLatest')}
          </button>
        </p>
      )}
      {/* key：换了文件、换了一版从头来，不带上一个文件看到哪、选了哪格 */}
      {editing ? (
        <FileEditor ref={work.editor} url={`/api/files/${file.id}/editor`} name={file.fileName} phone={phone} phoneBar={{ asks: [], start: 'edit' }} onPhone={setTouch}
          onDirty={work.onDirty} onOffline={work.onOffline}
          status={(failed, retry) => <EditorStatus failed={failed} retry={retry} />} />
      ) : file.size > MAX_OPEN_BYTES
        ? <Status title={t('openFile.tooLarge')} text={t('openFile.tooLargeText')} action={download} />
        : openedAs(file) === 'sheet' ? <SheetView key={`${file.id}:${version}`} {...views} />
          : <PagesView key={`${file.id}:${version}`} {...views} />}
      {menu && (
        <ConvoMenu x={menu.x} y={menu.y} alignRight label={t('openFile.more')} container={menu.container}
          items={[
            ...(history && latest > 1 ? [{ key: 'history', label: t('drive.versions.title'), icon: <HistoryIcon />, onSelect: () => setHistoryOpen(true) }] : []),
            // 转发、另存拿的都是最新的，看着旧版时不给，免得弄错
            ...(old ? [] : [
              { key: 'forward', label: t('chat.forward'), icon: <ForwardIcon />, onSelect: () => setForwarding(true) },
              { key: 'save', label: t('drive.saveToDrive'), icon: <FolderIcon />, disabled: saveAttachment.isPending, onSelect: save },
            ]),
          ]}
          onClose={(back) => {
            setMenu(null)
            if (back) more.current?.focus()
          }} />
      )}
    </>
  )
  const label = t('drive.preview.title', { name: file.fileName })
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || menu || editing || apart) return
    e.preventDefault()
    e.stopPropagation()
    if (wide) onWide(false)
    else onClose()
  }
  return (
    <>
      {phone ? (
        <dialog ref={dialog} className="file-pane is-phone" aria-label={label} onCancel={(e) => {
          if (e.target !== e.currentTarget) return
          e.preventDefault()
          close()
        }}>
          {content}
        </dialog>
      ) : (
        <section ref={pane} className={`file-pane${wide ? ' is-wide' : ''}`} aria-label={label} tabIndex={-1} onKeyDown={onKeyDown}>
          {content}
        </section>
      )}
      {historyOpen && history && (
        <FileHistoryDialog history={history} fileName={file.fileName} shown={shown} onClose={() => setHistoryOpen(false)}
          onView={(v) => {
            setHistoryOpen(false)
            setPicked({ at: opened.at, version: v })
          }} />
      )}
      {forwarding && (
        <ForwardDialog messages={[{ id: source.messageId, seq: source.seq }]} attachmentId={file.id} onClose={(count) => {
          setForwarding(false)
          if (count > 0) setNote(t('chat.forwarded', { count }))
        }} />
      )}
    </>
  )
}

interface ViewProps {
  opened: OpenedFile
  /** 第几版；不分版本的文件没有 */
  version?: number
  download: ReactNode
  phone: boolean
  quote?: (place: Pick<FileQuote, 'page' | 'sheet' | 'cell' | 'text'>) => void
}

/** 编辑器打开之前：正在打开，或者为什么打不开 */
export function EditorStatus({ failed, retry, instead }: {
  failed: unknown
  retry: () => void
  /** 打不开时的另一条路（「文件」页：先看预览） */
  instead?: ReactNode
}) {
  const { t } = useTranslation()
  if (!failed) return <Status busy title={t('openFile.opening')} text={t('openFile.openingText')} action={null} />
  const full = failed instanceof ApiError && (failed.code === 'drive_full' || failed.code === 'drive_team_full')
  const text = failed instanceof ApiError && !(failed.status >= 500 || failed.code === 'network') ? errorMessage(failed, t)
    : failed instanceof EditorTimeout ? t('openFile.editorSlowText', { step: failed.step }) : t('openFile.editorFailedText')
  return <Status title={t('openFile.editorFailed')} text={text}
    action={full ? null : (
      <>
        <button type="button" className="btn btn-quiet" onClick={retry}>{t('common.retry')}</button>
        {instead}
      </>
    )} />
}

function Status({ title, text, action, busy }: { title: string; text: string; action: ReactNode; busy?: boolean }) {
  return (
    <div className="file-pane-status" role={busy ? 'status' : 'alert'}>
      {busy && <span className="file-pane-spinner" aria-hidden="true" />}
      <strong>{title}</strong>
      <p>{text}</p>
      {action}
    </div>
  )
}

/** 还没好、打不开：说清楚是哪一种，都能下载原文件 */
function Waiting({ error, download, convert }: { error: unknown; download: ReactNode; convert: boolean }) {
  const { t } = useTranslation()
  if (!error) return <Status busy title={t('openFile.preparing')} text={convert ? t('openFile.preparingText') : ''} action={download} />
  const code = error instanceof ApiError ? error.code : ''
  const status = error instanceof ApiError ? error.status : 0
  if (code === 'preview_too_large') return <Status title={t('openFile.tooLarge')} text={t('openFile.tooLargeText')} action={download} />
  if (code === 'version_not_found') return <Status title={t('openFile.versionGone')} text={t('openFile.versionGoneText')} action={null} />
  if (status === 404) return <Status title={t('openFile.gone')} text={t('openFile.goneText')} action={null} />
  if (code === 'preview_unavailable' || code === 'network' || status >= 500) {
    return <Status title={t('openFile.unavailable')} text={t('openFile.unavailableText')} action={download} />
  }
  return <Status title={t('openFile.broken')} text={t('openFile.brokenText')} action={download} />
}

function QuoteButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="btn btn-primary file-pane-quote" onClick={onClick}>
      <ReplyIcon width={16} height={16} aria-hidden="true" />
      {label}
    </button>
  )
}

function PagesView({ opened, version, download, phone, quote }: ViewProps) {
  const { t } = useTranslation()
  const { file, place, at } = opened
  const slides = isSlides(file)
  const [page, setPage] = useState(place?.page ?? 1)
  const [total, setTotal] = useState(0)
  const [target, setTarget] = useState(place?.page ? { page: place.page, at } : null)
  // 又点了一次引用（可能是同一页）：再跳一次
  if (place?.page && target?.at !== at) setTarget({ page: place.page, at })
  const status = useCallback((error: unknown) => (
    <Waiting error={error} download={download} convert={file.mimeType !== 'application/pdf'} />
  ), [download, file.mimeType])
  return (
    <>
      <div className="file-pane-body">
        <PdfPages url={filePreviewUrl(file.id, version)} narrow={phone} pane onPage={setPage} onTotal={setTotal} jump={target} status={status} />
      </div>
      {total > 0 && (
        <footer className="file-pane-foot">
          <span>{t(slides ? 'openFile.slideOf' : 'openFile.pageOf', { n: page, total })}</span>
          {quote && <QuoteButton label={t(slides ? 'openFile.quoteSlide' : 'openFile.quotePage')} onClick={() => quote({ page })} />}
        </footer>
      )}
    </>
  )
}

function SheetView({ opened, version, download, quote }: ViewProps) {
  const book = useWorkbook(opened.file.id, version)
  if (!book.data) return <Waiting error={book.error} download={download} convert={false} />
  if (book.data.sheets.length === 0) return <Waiting error={new ApiError(422, 'preview_failed')} download={download} convert={false} />
  return <WorkbookView book={book.data} opened={opened} quote={quote} />
}

function WorkbookView({ book, opened, quote }: { book: Workbook; opened: OpenedFile; quote: ViewProps['quote'] }) {
  const { t } = useTranslation()
  const { file, place, at } = opened
  const startAt = () => {
    const found = place?.sheet ? book.sheets.findIndex((s) => s.name === place.sheet) : 0
    return { at, sheet: Math.max(0, found), cell: (found >= 0 && parseCell(place?.cell)) || { row: 1, col: 0 } }
  }
  const [state, setState] = useState<{ at: number; sheet: number; cell: PickedCell }>(startAt)
  if (state.at !== at && place?.cell) setState(startAt())
  const sheet = book.sheets[state.sheet]
  const name = cellName(state.cell.row, state.cell.col)
  const text = sheet.rows.find((r) => r.r === state.cell.row)?.c.find(([col]) => col === state.cell.col)?.[1] ?? ''
  const picked = { sheet: sheet.name, cell: name, text: text || undefined }
  return (
    <>
      <div className="file-pane-cell">
        <b>{name}</b>
        <span>{text}</span>
      </div>
      {sheet.cut && <p className="file-pane-note">{t('openFile.cut')}</p>}
      <div className="file-pane-body is-sheet">
        <SheetGrid key={state.sheet} sheet={sheet} styles={book.styles} picked={state.cell} jump={state.at}
          onPick={(cell) => setState((s) => ({ ...s, cell }))} />
      </div>
      <footer className="file-pane-foot">
        <div className="file-pane-tabs" role="group" aria-label={t('openFile.sheets')}>
          {book.sheets.map((s, i) => (
            <button key={s.name} type="button" aria-pressed={i === state.sheet}
              onClick={() => i !== state.sheet && setState((old) => ({ ...old, sheet: i, cell: { row: 1, col: 0 } }))}>
              {s.name}
            </button>
          ))}
        </div>
        {quote && (
          <span title={quotePlace({ attachment: file, ...picked }, t)}>
            <QuoteButton label={t('openFile.quoteCell', { cell: name })} onClick={() => quote(picked)} />
          </span>
        )}
      </footer>
    </>
  )
}
