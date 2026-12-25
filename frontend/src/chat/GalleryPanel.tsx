// 安卓 App 里输入框「+」弹的相册面板（像 Telegram）：前两格拍照、录像，后面是手机里的照片和视频，新的在前。
// 点一下选上（角上是第几个），底下「发送」一起发出去；往上滑铺满整个屏幕。照片经外壳读（native/gallery.ts）
import { useCallback, useEffect, useRef, useState, type TouchEvent, type UIEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { formatSize, MAX_GALLERY_BYTES } from '../api/files'
import { native, type GalleryAccess, type GalleryItem } from '../native/bridge'
import { formatDuration, galleryThumbnail, readGalleryItem } from '../native/gallery'
import { CameraIcon, CloseIcon, FileIcon, GalleryIcon, ArrowUpIcon, VideoIcon } from '../ui/icons'
import { Sheet } from '../ui/Sheet'

const PAGE = 90

interface Props {
  open: boolean
  onClose: () => void
  /** 还能加几个附件（一条消息最多 10 个，输入框里已经有的要减掉） */
  room: number
  onCamera: () => void
  /** 「录像」格：开系统相机录像（外壳有系统相机时才有） */
  onVideo?: () => void
  onFiles: () => void
  /** 选好的读成了 File：放进附件马上发 */
  onSend: (files: File[]) => void
}

type Notice = 'too_large' | 'too_many' | 'read_failed' | null

export function GalleryPanel({ open, onClose, room, onCamera, onVideo, onFiles, onSend }: Props) {
  const { t, i18n } = useTranslation()
  const [access, setAccess] = useState<GalleryAccess | null>(null)
  const [blocked, setBlocked] = useState(false)
  const [items, setItems] = useState<GalleryItem[]>([])
  const [more, setMore] = useState(false)
  const loading = useRef(false)
  // 第一页拿回来了（之后才说「相册里没有」）
  const [loaded, setLoaded] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [expanded, setExpanded] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)
  // 正在把选好的原文件读回来：读了多少（0–1）
  const [reading, setReading] = useState<number | null>(null)
  const panel = useRef<HTMLDivElement>(null)

  const loadPage = useCallback(async (offset: number) => {
    if (loading.current || !native?.listGallery) return
    loading.current = true
    try {
      const page = await native.listGallery({ offset, limit: PAGE })
      setItems((old) => {
        // 第一页整个换掉（重新打开面板时相册可能多了新的）；后面的接上，去掉重复的
        const base = offset === 0 ? [] : old
        const seen = new Set(base.map((i) => i.id))
        return [...base, ...page.items.filter((i) => !seen.has(i.id))]
      })
      setMore(page.more)
    } catch {
      setMore(false)
    } finally {
      loading.current = false
      setLoaded(true)
    }
  }, [])

  const check = useCallback(() => {
    if (!native?.galleryAccess) return
    void native.galleryAccess()
      .catch(() => ({ access: 'denied' as const, blocked: false }))
      .then((result) => {
        setAccess(result.access)
        if (result.access !== 'denied') void loadPage(0)
      })
  }, [loadPage])

  // 打开时（输入框只在打开时挂上这个面板，关了就拿掉，选的东西不留）：看一下权限，有就拿第一页
  useEffect(() => {
    if (open) check()
  }, [open, check])

  // 从系统设置里开了权限回来：再看一次
  useEffect(() => {
    if (!open || access !== 'denied') return
    const onVisible = () => {
      if (document.visibilityState === 'visible') check()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [open, access, check])

  const ask = async () => {
    if (blocked) {
      await native?.openAppSettings?.()
      return
    }
    if (!native?.requestGalleryAccess) return
    const result = await native.requestGalleryAccess().catch(() => ({ access: 'denied' as const, blocked: false }))
    setAccess(result.access)
    setBlocked(result.blocked)
    if (result.access !== 'denied') void loadPage(0)
  }

  /** 先关掉面板（模态的 <dialog>），外面的 <input>、相机弹窗才点得动 */
  const leave = (then: () => void) => {
    const dialog = panel.current?.closest('dialog')
    if (dialog?.open && typeof dialog.close === 'function') dialog.close()
    onClose()
    then()
  }

  const toggle = (item: GalleryItem) => {
    setNotice(null)
    if (selected.includes(item.id)) {
      setSelected(selected.filter((id) => id !== item.id))
      return
    }
    if (item.size > MAX_GALLERY_BYTES) return setNotice('too_large')
    if (selected.length >= room) return setNotice('too_many')
    setSelected([...selected, item.id])
  }

  const send = async () => {
    if (reading !== null || selected.length === 0) return
    const picked = selected.map((id) => items.find((i) => i.id === id)).filter((i): i is GalleryItem => !!i)
    const total = picked.reduce((n, i) => n + i.size, 0) || 1
    let before = 0
    setReading(0)
    try {
      const files: File[] = []
      for (const item of picked) {
        files.push(await readGalleryItem(item, (done) => setReading((before + done) / total)))
        before += item.size
      }
      leave(() => onSend(files))
    } catch {
      setReading(null)
      setNotice('read_failed')
    }
  }

  // 往上滑：铺满；铺满时往下拉：缩回去；没铺满时往下拉：关掉
  const touchY = useRef<number | null>(null)
  const onTouchStart = (e: TouchEvent) => {
    touchY.current = e.touches[0]?.clientY ?? null
  }
  const onTouchEnd = (e: TouchEvent) => {
    const start = touchY.current
    touchY.current = null
    const end = e.changedTouches[0]?.clientY
    if (start === null || end === undefined) return
    const dy = end - start
    if (dy < -30) setExpanded(true)
    else if (dy > 60) {
      if (expanded) setExpanded(false)
      else onClose()
    }
  }

  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    if (el.scrollTop > 16 && !expanded) setExpanded(true)
    if (more && el.scrollTop + el.clientHeight > el.scrollHeight - 600) void loadPage(items.length)
  }

  const noticeText = notice === 'too_large'
    ? t('gallery.tooLarge', { max: formatSize(MAX_GALLERY_BYTES, i18n.language) })
    : notice === 'too_many'
      ? t('gallery.tooMany', { count: Math.max(room, 0) })
      : notice === 'read_failed'
        ? t('gallery.readFailed')
        : null

  return (
    <Sheet open={open} onClose={onClose} side="bottom" label={t('gallery.title')} className={`gallery-sheet${expanded ? ' is-expanded' : ''}`}>
      <div ref={panel} className="gallery-panel">
        <div className="gallery-head" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <h2 className="gallery-title">{t('gallery.title')}</h2>
          {access === 'partial' && (
            <button type="button" className="gallery-link" onClick={() => void ask()}>
              {t('gallery.pickMore')}
            </button>
          )}
          <button type="button" className="gallery-close" aria-label={t('common.close')} onClick={onClose}>
            <CloseIcon />
          </button>
        </div>

        {access === 'denied' ? (
          <div className="gallery-empty">
            <GalleryIcon />
            <p>{t(blocked ? 'gallery.blocked' : 'gallery.needAccess')}</p>
            <button type="button" className="btn btn-primary" onClick={() => void ask()}>
              {t(blocked ? 'gallery.openSettings' : 'gallery.allow')}
            </button>
          </div>
        ) : (
          <div className="gallery-scroll" onScroll={onScroll}>
            {access === 'partial' && <p className="gallery-partial">{t('gallery.partial')}</p>}
            <ul className="gallery-grid" aria-label={t('gallery.title')}>
              <li>
                <button type="button" className="gallery-cell gallery-camera" onClick={() => leave(onCamera)}>
                  <CameraIcon />
                  <span>{t(onVideo ? 'chat.cameraTakePhoto' : 'chat.attachCamera')}</span>
                </button>
              </li>
              {onVideo && (
                <li>
                  <button type="button" className="gallery-cell gallery-camera" onClick={() => leave(onVideo)}>
                    <VideoIcon />
                    <span>{t('chat.cameraRecordVideo')}</span>
                  </button>
                </li>
              )}
              {items.map((item) => (
                <li key={item.id}>
                  <GalleryCell item={item} order={selected.indexOf(item.id) + 1} onToggle={() => toggle(item)} />
                </li>
              ))}
            </ul>
            {loaded && items.length === 0 && <p className="gallery-none">{t('gallery.empty')}</p>}
          </div>
        )}

        {noticeText && (
          <p className="gallery-notice" role="status">
            {noticeText}
          </p>
        )}

        <div className="gallery-bar">
          {selected.length === 0 ? (
            <>
              <button type="button" className="gallery-tab is-current" aria-current="true">
                <GalleryIcon />
                {t('gallery.tabGallery')}
              </button>
              <button type="button" className="gallery-tab" onClick={() => leave(onFiles)}>
                <FileIcon />
                {t('gallery.tabFiles')}
              </button>
            </>
          ) : (
            <>
              <span className="gallery-count">{t('gallery.selected', { count: selected.length })}</span>
              <button type="button" className="btn btn-primary gallery-send" disabled={reading !== null} onClick={() => void send()}>
                <ArrowUpIcon />
                {reading !== null
                  ? t('gallery.preparing', { percent: Math.round(reading * 100) })
                  : t('gallery.send', { count: selected.length })}
              </button>
            </>
          )}
        </div>
      </div>
    </Sheet>
  )
}

function GalleryCell({ item, order, onToggle }: { item: GalleryItem; order: number; onToggle: () => void }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLButtonElement>(null)
  const [src, setSrc] = useState<string | null>(null)

  // 滑到附近才要缩略图；没有 IntersectionObserver（测试里）就直接要
  useEffect(() => {
    let alive = true
    const load = () => void galleryThumbnail(item.id).then((url) => alive && setSrc(url))
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      load()
      return () => {
        alive = false
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer.disconnect()
          load()
        }
      },
      { rootMargin: '400px 0px' },
    )
    observer.observe(el)
    return () => {
      alive = false
      observer.disconnect()
    }
  }, [item.id])

  const label = item.kind === 'video'
    ? t('gallery.video', { duration: formatDuration(item.durationMs ?? 0) })
    : t('gallery.photo')
  return (
    <button
      ref={ref}
      type="button"
      className={`gallery-cell${order > 0 ? ' is-selected' : ''}`}
      aria-pressed={order > 0}
      aria-label={`${label} ${item.name}`}
      onClick={onToggle}
    >
      {src ? <img src={src} alt="" draggable={false} /> : <span className="gallery-placeholder" />}
      {item.kind === 'video' && <span className="gallery-duration">{formatDuration(item.durationMs ?? 0)}</span>}
      <span className="gallery-check" aria-hidden="true">
        {order > 0 ? order : ''}
      </span>
    </button>
  )
}
