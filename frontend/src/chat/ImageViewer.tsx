import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { fileUrl, formatSize } from '../api/files'
import type { Attachment } from '../api/types'
import { ArrowLeftIcon, CloseIcon, DownloadIcon } from '../ui/icons'
import { MAX_ZOOM, MIN_ZOOM, clampPan, dragOffset, isVideoAttachment, shouldDismiss, swipeTarget } from './imageGallery'
import { ViewerVideo, type ViewerVideoHandle } from './VideoPlayer'

/** 相邻两张图之间的空隙（像素），左右拖动时看得到 */
const GAP = 20
/** 翻页、回弹的动画时长（毫秒），和 chat.css 里 .viewer 的 --viewer-ease 时长一致 */
const DURATION = 220
/** 双击放大到几倍 */
const TAP_ZOOM = 2.5

type Zoom = { s: number; x: number; y: number }
const NO_ZOOM: Zoom = { s: 1, x: 0, y: 0 }
type Point = { x: number; y: number }

/** 手指按下后正在做的事：还没定方向、左右翻页、上下拖着关闭、放大后拖着看、双指缩放 */
type Gesture =
  | { mode: 'none' }
  | { mode: 'pending' | 'swipe' | 'dismiss' | 'pan'; start: Point; last: Point; lastT: number; v: Point; zoom0: Zoom }
  | { mode: 'pinch'; d0: number; m0: Point; center: Point; zoom0: Zoom }

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * 看大图（像相册：图片和视频排在一起）。原生 <dialog>：Esc 关闭、焦点不跑出去。
 * 左右键、两边的按钮、手指左右滑动切换（到头了回弹，不循环）；上下拖动关闭；双指缩放、双击放大，放大后单指拖动看细节。
 * 视频：点画面播放 / 暂停，下面自己的进度条，不能缩放；翻走就停。点开的那个是视频时直接开始播，翻到的视频要点一下才播。
 * 当前这张的左右两张也画出来（看不见），滑过去时已经加载好了
 */
export function ImageViewer({ images, currentId, openedId, onShow, onClose }: {
  images: Attachment[]
  currentId: string
  /** 点开看图时点的是哪一个：是视频就直接开始播 */
  openedId?: string
  onShow: (id: string) => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const found = images.findIndex((a) => a.id === currentId)
  const index = Math.max(0, found)
  const image = images[index]
  const hasPrev = index > 0
  const hasNext = index < images.length - 1
  const isVideo = !!image && isVideoAttachment(image)
  const video = useRef<ViewerVideoHandle>(null)

  const [offset, setOffset] = useState(0)
  const [lift, setLift] = useState(0)
  const [zoom, setZoomState] = useState<Zoom>(NO_ZOOM)
  const [animating, setAnimating] = useState(false)
  const zoomRef = useRef<Zoom>(NO_ZOOM)
  const pointers = useRef(new Map<number, Point>())
  const gesture = useRef<Gesture>({ mode: 'none' })
  // 刚拖动过：松手后浏览器还会补一个 click，不能把它当成「点黑色区域关闭」
  const moved = useRef(false)
  const lastTap = useRef<{ t: number; p: Point } | null>(null)
  // 正在翻页的动画里：不接新的翻页
  const turning = useRef(false)
  const timer = useRef<number | undefined>(undefined)

  const setZoom = (z: Zoom) => {
    zoomRef.current = z
    setZoomState(z)
  }

  // 不在清理时 close()：开发模式下效果会跑两遍，close 事件会把刚打开的看图又关掉；
  // 组件卸载时 <dialog> 从页面移除，自然就退出了
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])
  useEffect(() => () => window.clearTimeout(timer.current), [])

  // 正在看的图没了（被撤回）：关掉
  useEffect(() => {
    if (found < 0) onClose()
  }, [found, onClose])

  // 再往外一张也先下载，连着翻时不用等
  useEffect(() => {
    for (const k of [-2, 2]) {
      const a = images[index + k]
      if (a?.image) new Image().src = fileUrl(a.id)
    }
  }, [images, index])

  if (!image) return null

  const width = () => stage.current?.clientWidth ?? 0

  /** 动一下到位：dir 是 1 / -1 时翻到下一张 / 上一张，0 时回到原位（包括上下拖动、缩小回原样） */
  const settle = (dir: -1 | 0 | 1, zoomTo: Zoom = zoomRef.current) => {
    window.clearTimeout(timer.current)
    const finish = () => {
      setAnimating(false)
      if (dir !== 0) {
        turning.current = false
        setOffset(0)
        setZoom(NO_ZOOM)
        onShow(images[index + dir].id)
      }
    }
    if (dir !== 0) turning.current = true
    if (reducedMotion()) {
      setOffset(0)
      setLift(0)
      setZoom(zoomTo)
      finish()
      return
    }
    setAnimating(true)
    setOffset(dir === 0 ? 0 : -dir * (width() + GAP))
    setLift(0)
    setZoom(zoomTo)
    timer.current = window.setTimeout(finish, DURATION)
  }

  const go = (dir: -1 | 1) => {
    if (turning.current) return
    if ((dir === 1 && hasNext) || (dir === -1 && hasPrev)) settle(dir)
  }

  /** 双指中间那点（屏幕坐标）对应图上的哪里：缩放时让这一点一直在两指中间 */
  const zoomAround = (z0: Zoom, s: number, m0: Point, m: Point, center: Point): Zoom => {
    const px = (m0.x - center.x - z0.x) / z0.s
    const py = (m0.y - center.y - z0.y) / z0.s
    return clamp({ s, x: m.x - center.x - s * px, y: m.y - center.y - s * py })
  }

  /** 放大后拖动不让图片边缘离开屏幕 */
  const clamp = (z: Zoom): Zoom => {
    const img = stage.current?.querySelector<HTMLImageElement>('.viewer-slide.is-current img')
    const view = stage.current
    if (!img || !view) return z
    return { s: z.s, x: clampPan(z.x, z.s, img.offsetWidth, view.clientWidth), y: clampPan(z.y, z.s, img.offsetHeight, view.clientHeight) }
  }

  const imageCenter = (): Point => {
    const img = stage.current?.querySelector<HTMLImageElement>('.viewer-slide.is-current img')
    if (!img) return { x: 0, y: 0 }
    const r = img.getBoundingClientRect()
    // 看到的中心里含着当前的平移，减掉才是没拖动时的中心
    return { x: r.left + r.width / 2 - zoomRef.current.x, y: r.top + r.height / 2 - zoomRef.current.y }
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (turning.current) return
    // 点在左右按钮、视频的播放键和进度条上：交给它们
    if ((e.target as HTMLElement).closest('button, input, .viewer-scrub')) return
    const p = { x: e.clientX, y: e.clientY }
    pointers.current.set(e.pointerId, p)
    try {
      // 手指移出舞台（比如滑到顶栏上）也继续收到移动和松开
      e.currentTarget.setPointerCapture?.(e.pointerId)
    } catch {
      // 指针已经不在了（极少见）：不抓也能用
    }
    setAnimating(false)
    if (pointers.current.size === 1) {
      moved.current = false
      const mode = zoomRef.current.s > 1 ? 'pan' : 'pending'
      gesture.current = { mode, start: p, last: p, lastT: e.timeStamp, v: { x: 0, y: 0 }, zoom0: zoomRef.current }
    } else if (pointers.current.size === 2 && isVideo) {
      // 视频不缩放：两根手指当作没在拖，放回原位
      moved.current = true
      setOffset(0)
      setLift(0)
      gesture.current = { mode: 'none' }
    } else if (pointers.current.size === 2) {
      // 双指：刚才在左右拖、上下拖的都放回原位，改成缩放，不会翻页
      moved.current = true
      setOffset(0)
      setLift(0)
      const [a, b] = [...pointers.current.values()]
      gesture.current = { mode: 'pinch', d0: distance(a, b) || 1, m0: middle(a, b), center: imageCenter(), zoom0: zoomRef.current }
    }
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return
    const p = { x: e.clientX, y: e.clientY }
    pointers.current.set(e.pointerId, p)
    const g = gesture.current
    if (g.mode === 'pinch') {
      if (pointers.current.size < 2) return
      const [a, b] = [...pointers.current.values()]
      const s = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (g.zoom0.s * distance(a, b)) / g.d0))
      setZoom(zoomAround(g.zoom0, s, g.m0, middle(a, b), g.center))
      return
    }
    if (g.mode === 'none') return
    const dt = e.timeStamp - g.lastT
    if (dt > 0) {
      // 速度取最近几次移动的平滑值，松手时用来判断是不是「甩」了一下
      g.v = { x: g.v.x * 0.3 + ((p.x - g.last.x) / dt) * 0.7, y: g.v.y * 0.3 + ((p.y - g.last.y) / dt) * 0.7 }
    }
    g.last = p
    g.lastT = e.timeStamp
    const dx = p.x - g.start.x
    const dy = p.y - g.start.y
    if (!moved.current && Math.hypot(dx, dy) > 8) {
      moved.current = true
      if (g.mode === 'pending') {
        // 先动的方向定下这次是翻页还是关闭；只有一张时左右拖不动
        g.mode = Math.abs(dx) >= Math.abs(dy) ? 'swipe' : 'dismiss'
      }
    }
    if (g.mode === 'swipe') setOffset(dragOffset(dx, width(), hasPrev, hasNext))
    else if (g.mode === 'dismiss') setLift(dy)
    else if (g.mode === 'pan') setZoom(clamp({ s: g.zoom0.s, x: g.zoom0.x + dx, y: g.zoom0.y + dy }))
  }

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.delete(e.pointerId)
    const g = gesture.current
    if (g.mode === 'pinch') {
      const left = [...pointers.current.values()][0]
      if (left && zoomRef.current.s > 1) {
        // 松开一根手指：剩下那根接着拖
        gesture.current = { mode: 'pan', start: left, last: left, lastT: e.timeStamp, v: { x: 0, y: 0 }, zoom0: zoomRef.current }
      } else {
        gesture.current = { mode: 'none' }
        if (zoomRef.current.s < 1.05) settle(0, NO_ZOOM)
      }
      return
    }
    if (pointers.current.size > 0 || g.mode === 'none') return
    gesture.current = { mode: 'none' }
    // 停了一会儿才松手：不算甩
    const v = e.timeStamp - g.lastT > 80 ? { x: 0, y: 0 } : g.v
    const dx = g.last.x - g.start.x
    const dy = g.last.y - g.start.y
    if (g.mode === 'swipe') {
      settle(swipeTarget({ dx, vx: v.x, width: width(), hasPrev, hasNext }))
    } else if (g.mode === 'dismiss') {
      if (shouldDismiss(dy, v.y)) onClose()
      else settle(0)
    } else if (!moved.current && e.type === 'pointerup') {
      tap(g.start)
    }
  }

  /** 双击（双点）：没放大时以点的地方为中心放大，放大了就还原 */
  const tap = (p: Point) => {
    // 视频：点画面播放 / 暂停（不放大）；点外面的黑色区域照常关闭
    if (isVideo) {
      if (document.elementFromPoint?.(p.x, p.y)?.closest('video')) {
        moved.current = true
        video.current?.toggle()
      }
      return
    }
    const before = lastTap.current
    const now = performance.now()
    if (before && now - before.t < 300 && distance(before.p, p) < 30) {
      lastTap.current = null
      // 双击的第一下不算「点黑色区域关闭」
      moved.current = true
      if (zoomRef.current.s > 1) settle(0, NO_ZOOM)
      else settle(0, zoomAround(NO_ZOOM, TAP_ZOOM, p, p, imageCenter()))
    } else {
      lastTap.current = { t: now, p }
    }
  }

  const slides = [-1, 0, 1].flatMap((k) => (images[index + k] ? [{ a: images[index + k], k }] : []))
  const zoomed = zoom.s !== 1 || zoom.x !== 0 || zoom.y !== 0
  const fade = Math.max(0.2, 1 - Math.abs(lift) / 320)
  return (
    <dialog
      ref={ref}
      className={`viewer${animating ? ' is-animating' : ''}${lift !== 0 ? ' is-lifting' : ''}`}
      style={{ '--viewer-fade': fade } as CSSProperties}
      aria-label={t('chat.imageViewer')}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onKeyDown={(e) => {
        // 进度条上的左右键是快进快退
        if ((e.target as HTMLElement).tagName === 'INPUT') return
        if (e.key === 'ArrowRight') go(1)
        if (e.key === 'ArrowLeft') go(-1)
      }}
      onClick={(e) => {
        if (moved.current) {
          moved.current = false
          return
        }
        // 点图片外面的黑色区域关闭
        const target = e.target as HTMLElement
        if (target === e.currentTarget || target.classList.contains('viewer-stage') || target.classList.contains('viewer-slide')) onClose()
      }}
    >
      <div className="viewer-bar">
        <span className="viewer-name">
          {image.fileName}
          <span className="viewer-size">{formatSize(image.size, i18n.language)}</span>
        </span>
        {images.length > 1 && (
          <span className="viewer-count" role="status" aria-label={t('chat.imageCount', { n: index + 1, total: images.length })}>
            {index + 1} / {images.length}
          </span>
        )}
        <a className="icon-button" href={fileUrl(image.id, true)} download={image.fileName} aria-label={t('chat.download')} title={t('chat.download')}>
          <DownloadIcon />
        </a>
        <button type="button" className="icon-button" onClick={onClose} aria-label={t('common.close')} title={t('common.close')} autoFocus>
          <CloseIcon />
        </button>
      </div>
      <div
        ref={stage}
        className="viewer-stage"
        data-testid="viewer-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div className="viewer-track" style={{ transform: offset ? `translate3d(${offset}px, 0, 0)` : undefined }}>
          {slides.map(({ a, k }) => (
            <div
              key={a.id}
              className={`viewer-slide${k === 0 ? ' is-current' : ''}`}
              style={{
                left: k === 0 ? 0 : `calc(${k} * (100% + ${GAP}px))`,
                transform: k === 0 && lift ? `translate3d(0, ${lift}px, 0) scale(${1 - Math.min(0.25, Math.abs(lift) / 1600)})` : undefined,
              }}
              aria-hidden={k !== 0 || undefined}
            >
              {isVideoAttachment(a) ? (
                <ViewerVideo attachment={a} current={k === 0} autoPlay={k === 0 && a.id === openedId}
                  handle={k === 0 ? video : undefined} />
              ) : (
                <img
                  src={fileUrl(a.id)}
                  alt={k === 0 ? a.fileName : ''}
                  draggable={false}
                  style={k === 0 && zoomed ? { transform: `translate3d(${zoom.x}px, ${zoom.y}px, 0) scale(${zoom.s})` } : undefined}
                />
              )}
            </div>
          ))}
        </div>
        {hasPrev && (
          <button type="button" className="viewer-nav is-prev" onClick={() => go(-1)} aria-label={t('common.previous')}>
            <ArrowLeftIcon />
          </button>
        )}
        {hasNext && (
          <button type="button" className="viewer-nav is-next" onClick={() => go(1)} aria-label={t('common.next')}>
            <ArrowLeftIcon />
          </button>
        )}
      </div>
    </dialog>
  )
}
