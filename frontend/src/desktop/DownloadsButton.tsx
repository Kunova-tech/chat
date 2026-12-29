import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { formatSize } from '../api/files'
import { fileTime } from '../files/fileKind'
import { FileBadgeIcon } from '../files/parts'
import { Button } from '../ui/Button'
import { CloseIcon, DownloadIcon, FolderIcon } from '../ui/icons'
import { desktop, type DesktopDownload } from './bridge'
import { DownloadRing } from './DownloadRing'
import { downloadPercent, onDownloadPop, progressText, totalPercent, useDownloads } from './downloads'
import '../styles/files.css'
import '../styles/downloads.css'

/**
 * 桌面版的下载按钮（像 Chrome）：Windows 在标题栏右边、最小化左边，Mac 没有自己画的标题栏，放在竖栏下面。
 * 正在下时外面一圈进度，点开是下载列表。
 * 开始下、下完时列表自己跳出来（auto），不抢光标，过几秒没人碰就收起；自己点开的一直开着
 */
const AUTO_HIDE_MS = 5000

export function DownloadsButton({ place }: { place: 'titlebar' | 'rail' }) {
  const { t } = useTranslation()
  const downloads = useDownloads()
  const percent = totalPercent(downloads)
  const button = useRef<HTMLButtonElement>(null)
  const [mode, setMode] = useState<'closed' | 'auto' | 'manual'>('closed')
  // 每跳一次加一：重新数那几秒
  const [pops, setPops] = useState(0)
  const open = mode !== 'closed'
  useEffect(() => onDownloadPop(() => {
    setMode((m) => (m === 'manual' ? m : 'auto'))
    setPops((n) => n + 1)
  }), [])
  const label = percent === undefined ? t('downloads.title')
    : percent === null ? t('downloads.buttonActive') : t('downloads.buttonPercent', { percent })
  return (
    <>
      <button ref={button} type="button" className={`${place === 'rail' ? 'rail-tile' : 'titlebar-toggle'} downloads-button${open ? ' is-current' : ''}`}
        title={place === 'titlebar' ? label : undefined} data-tip={place === 'rail' ? label : undefined}
        aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => setMode(open ? 'closed' : 'manual')}>
        {percent === undefined ? <DownloadIcon /> : <DownloadRing percent={percent}><DownloadIcon /></DownloadRing>}
      </button>
      {open && (
        <DownloadsPanel place={place} downloads={downloads} button={button} auto={mode === 'auto'} pops={pops}
          onClose={(refocus) => {
            setMode('closed')
            if (refocus) button.current?.focus()
          }} />
      )}
    </>
  )
}

function DownloadsPanel({ place, downloads, button, auto, pops, onClose }: {
  place: 'titlebar' | 'rail'
  downloads: DesktopDownload[]
  button: React.RefObject<HTMLButtonElement | null>
  /** 自己跳出来的 */
  auto: boolean
  pops: number
  onClose: (refocus?: boolean) => void
}) {
  const { t } = useTranslation()
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!auto) return
    let left = AUTO_HIDE_MS
    const timer = setInterval(() => {
      const el = panel.current
      // 鼠标停在上面、光标在里面、窗口不在前台（人还没看到）时不数
      if (!el || el.matches(':hover') || el.contains(document.activeElement) || !document.hasFocus()) left = AUTO_HIDE_MS
      else if ((left -= 250) <= 0) close.current()
    }, 250)
    return () => clearInterval(timer)
  }, [auto, pops])

  useEffect(() => {
    // 自己跳出来的不抢光标：人可能正在打字
    if (!auto) panel.current?.focus()
    const down = (e: PointerEvent) => {
      const target = e.target as Node
      if (!panel.current?.contains(target) && !button.current?.contains(target)) close.current()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (auto && !panel.current?.contains(document.activeElement))) return
      e.stopPropagation()
      close.current(true)
    }
    document.addEventListener('pointerdown', down)
    // 先于会话里的 Esc（退出回复、关侧栏）接住
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', key, true)
    }
  }, [button, auto])

  return createPortal(
    <div ref={panel} className={`downloads-panel is-${place}`} role="dialog" aria-label={t('downloads.title')} tabIndex={-1}>
      <header className="downloads-head">
        <h2>{t('downloads.title')}</h2>
        {downloads.some((d) => d.state !== 'active') && (
          <Button variant="text" size="small" title={t('downloads.clearHint')} onClick={() => desktop?.clearDownloads?.()}>
            {t('downloads.clear')}
          </Button>
        )}
      </header>
      {downloads.length === 0 ? (
        <p className="downloads-empty">{t('downloads.empty')}</p>
      ) : (
        <ul className="downloads-list">
          {downloads.map((d) => <Row key={d.id} download={d} />)}
        </ul>
      )}
      <footer className="downloads-foot">
        <button type="button" className="btn btn-quiet btn-small btn-block" onClick={() => desktop?.openDownloadsFolder?.()}>
          <FolderIcon />
          {t('downloads.openFolder')}
        </button>
      </footer>
    </div>,
    document.body,
  )
}

function Row({ download: d }: { download: DesktopDownload }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const percent = downloadPercent(d)
  const name = <span className="downloads-name" title={d.name}>{d.name}</span>
  const badge = <FileBadgeIcon file={{ fileName: d.name, mimeType: mimeOf(d.name) }} />
  if (d.state === 'done' && !d.missing) {
    // 整行都能点
    return (
      <li>
        <button type="button" className="downloads-row" title={t('downloads.show')} aria-label={t('downloads.showName', { name: d.name })}
          onClick={() => desktop?.showDownload?.(d.id)}>
          {badge}
          <span className="downloads-text">
            {name}
            <span className="downloads-meta">{formatSize(d.size, lang)} · {fileTime(new Date(d.at).toISOString(), lang, t)}</span>
          </span>
          <FolderIcon className="downloads-go" />
        </button>
      </li>
    )
  }
  if (d.state === 'active') {
    return (
      <li className="downloads-row">
        {badge}
        <span className="downloads-text">
          {name}
          <span className={`downloads-bar${percent === null ? ' is-unknown' : ''}`} role="progressbar" aria-label={d.name}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}>
            <span style={percent === null ? undefined : { width: `${percent}%` }} />
          </span>
          <span className="downloads-meta">
            {progressText(d, lang)}
            {percent !== null && ` · ${percent}%`}
          </span>
        </span>
        <button type="button" className="icon-button" title={t('downloads.cancel')} aria-label={t('downloads.cancelName', { name: d.name })}
          onClick={() => desktop?.cancelDownload?.(d.id)}>
          <CloseIcon />
        </button>
      </li>
    )
  }
  return (
    <li className={`downloads-row${d.missing ? ' is-missing' : ''}`}>
      {badge}
      <span className="downloads-text">
        {name}
        <span className={`downloads-meta${d.missing ? '' : ' download-bad'}`}>{d.missing ? t('downloads.missing') : t('downloads.failed')}</span>
      </span>
      {d.url && (
        <Button variant="text" size="small" onClick={() => desktop?.retryDownload?.(d.id)}>
          {d.missing ? t('downloads.again') : t('common.retry')}
        </Button>
      )}
    </li>
  )
}

/** 外壳只记了文件名：图片、视频、PDF 的小方块颜色要靠类型，按扩展名猜 */
function mimeOf(name: string) {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  if (ext === 'pdf') return 'application/pdf'
  if (ext === 'txt') return 'text/plain'
  if (['jpg', 'jpeg', 'jfif', 'png', 'gif', 'webp', 'heic', 'bmp', 'svg'].includes(ext)) return 'image/*'
  if (['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v', '3gp'].includes(ext)) return 'video/*'
  return ''
}
