import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { fileUrl, formatSize, playUrl, thumbnailUrl } from '../api/files'
import type { Attachment } from '../api/types'
import { ArrowLeftIcon, CloseIcon, CopyIcon, DownloadIcon } from '../ui/icons'
import { filePicture, useImageMenu, type MenuPicture } from './imageMenu'
import { MAX_ZOOM, MIN_ZOOM, clampPan, dragOffset, isVideoAttachment, shouldDismiss, swipeTarget } from './imageGallery'
import type { MediaSource } from './mediaSource'
import { DesktopMediaBar, DesktopMediaFooter, MessageMediaBar, MessageMediaFooter, MessageVideoBar, VideoRail } from './MediaTools'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { ViewerVideo, type ViewerVideoHandle } from './VideoPlayer'
import { BIG_SEEK, ViewerVideoControls, videoShortcut, type VideoControls } from './viewerVideoControls'
import { paneStyle, type PaneBounds } from './chatPane'
import { fromMouse } from '../lib/pointer'
import { useImageLoaded } from '../lib/useImageLoaded'
import { haptic } from '../native/haptic'
import { LONG_PRESS_MS } from './useLongPress'

/** 相邻两张图之间的空隙（像素），左右拖动时看得到 */
const GAP = 20
/** 翻页、回弹的动画时长（毫秒），和 chat.css 里 .viewer 的 --viewer-ease 时长一致 */
const DURATION = 220
/** 手机上点视频后等多久才算单击（播放 / 暂停）：这段时间里再点一下就是双击（铺满 / 完整） */
const DOUBLE_TAP_WAIT = 260
/** 双击快进之后，这么久以内再点同一边就接着快进（像 YouTube 连着点） */
const SEEK_AGAIN = 700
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

/** 服务器上的文件（默认）：视频是播放版（服务器转的 1080p），图片是屏幕版（服务器缩的最长边 2560，小图就是原图） */
const serverSrc = (a: Attachment) => playUrl(a.id)
/** 放大到这么多倍以上，服务器上的图换成原图看细节 */
const DETAIL_ZOOM = 1.5

/**
 * 看图舞台上的一张图（服务器上的）：没下载完之前先把聊天里已经显示过的缩略图放大垫着（不黑屏），下载完换上屏幕版；
 * 放大细看（detail）时再下载原图换上（原图比屏幕版大的时候）。像 Telegram、WhatsApp。
 */
function ViewerImage({ a, src, server, detail, alt, style }: {
  a: Attachment
  src: string
  /** 是服务器上的文件（不是输入框里的本地预览）：才有缩略图垫着、原图换上 */
  server: boolean
  detail: boolean
  alt: string
  style?: CSSProperties
}) {
  const ref = useRef<HTMLImageElement>(null)
  const ready = useImageLoaded(src)
  // 放大过一次就一直看原图（这张翻走前）
  const [wantOriginal, setWantOriginal] = useState(false)
  useEffect(() => {
    if (!server || !detail || wantOriginal) return
    const img = ref.current
    const long = Math.max(a.width ?? 0, a.height ?? 0)
    // 屏幕版就是原图（小图）时不用再下载一遍
    if (img && ready && long > Math.max(img.naturalWidth, img.naturalHeight)) setWantOriginal(true)
  }, [server, detail, wantOriginal, ready, a.width, a.height])
  const original = fileUrl(a.id)
  const originalReady = useImageLoaded(wantOriginal ? original : null)

  const placeholder = server && a.thumbnail && !!a.width && !!a.height && !ready
  const shown = originalReady ? original : placeholder ? thumbnailUrl(a.id) : src
  // 缩略图只有 480 像素：撑到原图在这里会有的大小（不超过原图的像素），放大的内容和换上后的一样
  const fill: CSSProperties | undefined = placeholder
    ? { width: '100%', height: '100%', maxWidth: `min(100%, ${a.width ?? 0}px)`, maxHeight: `min(100%, ${a.height ?? 0}px)` }
    : undefined
  return <img ref={ref} src={shown} alt={alt} draggable={false} className={placeholder ? 'is-placeholder' : undefined} style={{ ...fill, ...style }} />
}

/** 自己画顶栏和底下一块时能用的：第几张、一共几张、换到哪张、关掉 */
export interface ViewerInfo {
  index: number
  images: Attachment[]
  show: (id: string) => void
  close: () => void
}

/** 放大缩小（电脑顶栏的按钮）：现在几倍、最大几倍、按中间放大 / 缩小几倍 */
export interface ViewerZoom {
  scale: number
  max: number
  by: (factor: number) => void
}

/** 舞台上正在看的那张图 */
const currentImg = (view: HTMLElement | null) => view?.querySelector<HTMLImageElement>('.viewer-slide.is-current img') ?? null

/** 放大后拖动不让图片边缘离开屏幕 */
function clampIn(view: HTMLElement | null, z: Zoom): Zoom {
  const img = currentImg(view)
  if (!img || !view) return z
  return { s: z.s, x: clampPan(z.x, z.s, img.offsetWidth, view.clientWidth), y: clampPan(z.y, z.s, img.offsetHeight, view.clientHeight) }
}

/** 图片没拖动时的中心（屏幕坐标）：看到的中心里含着当前的平移，减掉才是 */
function centerIn(view: HTMLElement | null, z: Zoom): Point {
  const img = currentImg(view)
  if (!img) return { x: 0, y: 0 }
  const r = img.getBoundingClientRect()
  return { x: r.left + r.width / 2 - z.x, y: r.top + r.height / 2 - z.y }
}

/** 缩放到 s 倍，让原来在 m0（屏幕坐标）的那一点落到 m：双指缩放时它一直在两指中间，滚轮缩放时一直在鼠标下面 */
function zoomAroundIn(view: HTMLElement | null, z0: Zoom, s: number, m0: Point, m: Point, center: Point): Zoom {
  const px = (m0.x - center.x - z0.x) / z0.s
  const py = (m0.y - center.y - z0.y) / z0.s
  return clampIn(view, { s, x: m.x - center.x - s * px, y: m.y - center.y - s * py })
}

/**
 * 看大图（像相册：图片和视频排在一起）。原生 <dialog>：Esc 关闭、焦点不跑出去。
 * 左右键、两边的按钮、手指左右滑动切换（到头了回弹，不循环）；上下拖动关闭；双指缩放、双击放大、滚轮缩放，放大后拖动看细节。
 * 视频：左右键不翻页，是倒退、快进（照 YouTube，见 videoShortcut），翻页用两边的按钮或 Shift+N / Shift+P；手机上双击左右两边倒退、快进。
 * 点画面播放 / 暂停，下面自己的进度条，不能缩放；翻走就停。点开的那个是视频时直接开始播，翻到的视频要点一下才播。
 * 当前这张的左右两张也画出来（看不见），滑过去时已经加载好了。
 * 图片上（和旁边黑的地方）点右键：复制图片、下载；Ctrl+C 也是复制。用它看图的地方（消息、「文件」页、会话文件、还没发的图）都有。
 * 默认看服务器上的文件；srcOf、tools 给了时也能看别的地址（比如输入框里还没发的照片，用本地预览），顶栏的按钮换成自己的。
 * chrome：整条顶栏和最下面一块换成自己的（发图预览、消息里的图）。给了 sourceOf（消息里的图）时是像 Messenger 的样子：
 * 顶栏是返回、谁什么时候发的、编辑，下面是回复框、缩略图、下载 / 转发 / 删除（见 MediaTools）
 */
export function ImageViewer({ images, currentId, openedId, onShow, onClose, srcOf = serverSrc, tools, sourceOf, chrome, pane }: {
  images: Attachment[]
  currentId: string
  /** 点开看图时点的是哪一个：是视频就直接开始播 */
  openedId?: string
  onShow: (id: string) => void
  onClose: () => void
  /** 图片、视频的地址；默认是服务器上的文件 */
  srcOf?: (a: Attachment) => string
  /** 顶栏 × 左边的按钮；默认是「下载」 */
  tools?: (a: Attachment) => ReactNode
  /** 这个附件是哪条消息里的（找不到给 undefined，只能下载） */
  sourceOf?: (a: Attachment) => MediaSource | undefined
  chrome?: (a: Attachment, info: ViewerInfo) => { bar: ReactNode; footer?: ReactNode }
  /** 不铺满整个窗口，只盖住这块地方（电脑上的发图预览：像 WhatsApp 网页版，只盖聊天区域），颜色跟着界面主题 */
  pane?: PaneBounds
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
  const { open: openMenu, copy: copyPicture, menu, note: copyNote } = useImageMenu()
  const mobile = useMobileShell()
  const video = useRef<ViewerVideoHandle>(null)
  // 手机上看消息里的图（像 WhatsApp）：舞台铺满整屏，图片、视频都铺满，顶栏和下面一块浮在上面。
  // 图片点一下藏起顶栏和下面一块（只剩图），再点一下出来；视频播着 3 秒没碰，顶栏、控制条、下面一块一起藏起来
  const immersive = mobile && !!sourceOf && !chrome
  const [videoCtl, setVideoCtl] = useState<VideoControls | null>(null)
  // （「图片已复制」写在它们旁边，长按、右键、Ctrl+C 时也叫出来，不然看不见）
  const [plain, setPlain] = useState(false)
  const bare = immersive && (isVideo ? !!videoCtl && !videoCtl.shown : plain)
  const [edges, setEdges] = useState({ top: 0, bottom: 0 })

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
  // 刚双击视频的哪一边快进 / 倒退过
  const seekTap = useRef<{ t: number; side: number } | null>(null)
  // 正在翻页的动画里：不接新的翻页
  const turning = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  // 手机上点视频：等一下看是不是双击（双击是铺满 / 完整），不是才播放 / 暂停
  const tapTimer = useRef<number | undefined>(undefined)
  // 手机上按住图片不动：到时间就发「viewer-hold」，下面一块（MessageMediaFooter）弹出复制、下载
  const holdTimer = useRef<number | undefined>(undefined)
  // 松手跟来的那一下 click 正好落在刚弹出的面板外面，会把它又关掉：要吞掉
  const held = useRef(false)

  const setZoom = (z: Zoom) => {
    zoomRef.current = z
    setZoomState(z)
  }
  /** 按看图中间放大 / 缩小（电脑顶栏的按钮），缩回 1 倍就是原样 */
  const zoomBy = useCallback((factor: number) => {
    const view = stage.current
    if (!view) return
    const z0 = zoomRef.current
    const s = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z0.s * factor))
    const r = view.getBoundingClientRect()
    const p = { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    const z = s < 1.02 ? NO_ZOOM : zoomAroundIn(view, z0, s, p, p, centerIn(view, z0))
    zoomRef.current = z
    setZoomState(z)
  }, [])

  // 不在清理时 close()：开发模式下效果会跑两遍，close 事件会把刚打开的看图又关掉；
  // 组件卸载时 <dialog> 从页面移除，自然就退出了
  useEffect(() => {
    const dialog = ref.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    // showModal 把焦点放在第一个按钮上，React 的 autoFocus 又在它之前（弹窗还没打开，不起作用）：要先聚焦的自己标出来
    const first = dialog.querySelector<HTMLElement>('[data-autofocus]')
    first?.focus()
    // 说明框里已经有字（贴图之前打的）：光标在最后，接着往下写
    if (first instanceof HTMLTextAreaElement) first.setSelectionRange(first.value.length, first.value.length)
  }, [])
  useEffect(() => () => {
    window.clearTimeout(timer.current)
    window.clearTimeout(tapTimer.current)
    window.clearTimeout(holdTimer.current)
  }, [])

  // 量顶栏和下面一块有多高（回复框、缩略图会变）：图片在中间留出这么多，视频的控制条放在顶栏下面
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!immersive || !dialog || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const top = dialog.querySelector<HTMLElement>('.viewer-bar')?.offsetHeight ?? 0
      const bottom = dialog.querySelector<HTMLElement>('.viewer-foot')?.offsetHeight ?? 0
      setEdges((e) => (e.top === top && e.bottom === bottom ? e : { top, bottom }))
    }
    measure()
    const watch = new ResizeObserver(measure)
    dialog.querySelectorAll('.viewer-bar, .viewer-foot').forEach((el) => watch.observe(el))
    return () => watch.disconnect()
    // 视频和图片的下面一块不一样（视频是右边一列，不占地方）：换了就重新量
  }, [immersive, isVideo])

  // 正在看的图没了（被撤回）：关掉
  useEffect(() => {
    if (found < 0) onClose()
  }, [found, onClose])

  // 点「下一张」点到最后一张，那个按钮没了，焦点也跟着没了，左右键、Ctrl+C 就不灵：接到看图自己身上
  useEffect(() => {
    if (document.activeElement === document.body) ref.current?.focus()
  }, [index])

  // 再往外一张也先下载，连着翻时不用等
  useEffect(() => {
    for (const k of [-2, 2]) {
      const a = images[index + k]
      if (a?.image) new Image().src = srcOf(a)
    }
  }, [images, index, srcOf])

  // 电脑上的滚轮（触控板双指捏合在浏览器里是按着 Ctrl 的滚轮）：以鼠标所在的地方为中心放大、缩小，缩回原样为止。
  // React 的 onWheel 是被动的，拦不住浏览器自己按 Ctrl+滚轮缩放整页，所以自己挂。视频不缩放。
  // 翻到视频的同一刻就换掉（layout effect）：不然刚翻过去的一下滚轮还会被当成图片放大拦住
  const shown = !!image
  useLayoutEffect(() => {
    const view = stage.current
    if (!view || !shown || isVideo) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (turning.current) return
      // 按行滚的鼠标（Firefox）一行算 16 像素；触控板捏合每次只动几像素，放大得快一点
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
      const z0 = zoomRef.current
      const s = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z0.s * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.002))))
      const p = { x: e.clientX, y: e.clientY }
      const z = s < 1.02 ? NO_ZOOM : zoomAroundIn(view, z0, s, p, p, centerIn(view, z0))
      zoomRef.current = z
      setZoomState(z)
      setAnimating(false)
    }
    view.addEventListener('wheel', onWheel, { passive: false })
    return () => view.removeEventListener('wheel', onWheel)
  }, [shown, isVideo])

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

  const zoomAround = (z0: Zoom, s: number, m0: Point, m: Point, center: Point) => zoomAroundIn(stage.current, z0, s, m0, m, center)
  const clamp = (z: Zoom) => clampIn(stage.current, z)
  const imageCenter = () => centerIn(stage.current, zoomRef.current)

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    // 右键菜单开着时点画面只是收起菜单，不算点黑色区域关闭
    if (menu) moved.current = true
    if (menu || (e.pointerType === 'mouse' && e.button !== 0)) return
    if (turning.current) return
    // 点在左右按钮、视频的播放键和进度条上：交给它们
    if ((e.target as HTMLElement).closest('button, input, .viewer-scrub, .viewer-reel-progress')) return
    const p = { x: e.clientX, y: e.clientY }
    pointers.current.set(e.pointerId, p)
    try {
      // 手指移出舞台（比如滑到顶栏上）也继续收到移动和松开
      e.currentTarget.setPointerCapture?.(e.pointerId)
    } catch {
      // 指针已经不在了（极少见）：不抓也能用
    }
    setAnimating(false)
    window.clearTimeout(holdTimer.current)
    if (pointers.current.size === 1) {
      moved.current = false
      const mode = zoomRef.current.s > 1 ? 'pan' : 'pending'
      gesture.current = { mode, start: p, last: p, lastT: e.timeStamp, v: { x: 0, y: 0 }, zoom0: zoomRef.current }
      // 手机上按住正在看的图片不动（像长按消息一样 400 毫秒）：轻震一下，弹出复制、下载。这一下松手不算点
      const dialog = ref.current
      if (immersive && !isVideo && (e.target as Element).closest('.viewer-slide.is-current img')) {
        holdTimer.current = window.setTimeout(() => {
          if (moved.current || pointers.current.size !== 1) return
          moved.current = true
          held.current = true
          gesture.current = { mode: 'none' }
          setPlain(false)
          haptic('press')
          dialog?.dispatchEvent(new CustomEvent('viewer-hold', { bubbles: true, detail: image.id }))
        }, LONG_PRESS_MS)
      }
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
    window.clearTimeout(holdTimer.current)
    // 有的手机长按松手不跟 click：过一会儿就放开，不能吞掉后面点的
    if (held.current) window.setTimeout(() => (held.current = false), LONG_PRESS_MS)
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
      tap(g.start, e.pointerType)
    }
  }

  /** 双击（双点）：没放大时以点的地方为中心放大，放大了就还原 */
  const tap = (p: Point, pointer: string) => {
    // 视频：点画面（视频上、旁边黑的地方）只是藏起 / 叫出进度条，不暂停、不关闭；暂停只用进度条上的键
    if (isVideo) {
      if (document.elementFromPoint?.(p.x, p.y)?.closest('.viewer-scrub, .viewer-play, .viewer-reel-progress')) return
      moved.current = true
      // 双击左边三分之一倒退、右边三分之一快进 10 秒，接着点同一边就接着走（电脑上的鼠标用按钮和键盘，点画面照旧）
      const r = stage.current?.getBoundingClientRect()
      const part = r?.width ? (p.x - r.left) / r.width : 0.5
      const side = part < 1 / 3 ? -1 : part > 2 / 3 ? 1 : 0
      const again = seekTap.current
      const seekSide = (at: number) => {
        seekTap.current = { t: at, side }
        videoCtl?.seekBy(side * BIG_SEEK)
      }
      if (again && again.side === side && performance.now() - again.t < SEEK_AGAIN) return seekSide(performance.now())
      if (!immersive) {
        const first = lastTap.current
        const at = performance.now()
        if (pointer === 'touch' && side !== 0 && first && at - first.t < 300 && distance(first.p, p) < 30) {
          lastTap.current = null
          return seekSide(at)
        }
        lastTap.current = { t: at, p }
        return video.current?.tapScreen()
      }
      // 手机上（像 FB Reels）：控制藏着时点一下马上叫出来（不等）；出来时点一下播放 / 暂停，要等 260 毫秒看有没有第二下；
      // 双击两边倒退 / 快进，双击中间铺满 / 完整换一下
      const before = lastTap.current
      const now = performance.now()
      window.clearTimeout(tapTimer.current)
      if (before && now - before.t < 300 && distance(before.p, p) < 30) {
        lastTap.current = null
        if (side !== 0) seekSide(now)
        else video.current?.toggleFill()
      } else {
        lastTap.current = { t: now, p }
        if (videoCtl && !videoCtl.shown) videoCtl.keep()
        else tapTimer.current = window.setTimeout(() => video.current?.tapScreen(), DOUBLE_TAP_WAIT)
      }
      return
    }
    const before = lastTap.current
    const now = performance.now()
    window.clearTimeout(tapTimer.current)
    if (before && now - before.t < 300 && distance(before.p, p) < 30) {
      lastTap.current = null
      // 双击的第一下不算「点黑色区域关闭」
      moved.current = true
      if (zoomRef.current.s > 1) settle(0, NO_ZOOM)
      else settle(0, zoomAround(NO_ZOOM, TAP_ZOOM, p, p, imageCenter()))
    } else {
      lastTap.current = { t: now, p }
      // 手机上（像 WhatsApp）：点一下藏起 / 叫出顶栏和下面一块，不关看图。等 260 毫秒看是不是双击
      if (immersive) tapTimer.current = window.setTimeout(() => setPlain((v) => !v), DOUBLE_TAP_WAIT)
    }
  }

  const slides = [-1, 0, 1].flatMap((k) => (images[index + k] ? [{ a: images[index + k], k }] : []))
  const info: ViewerInfo = { index, images, show: onShow, close: onClose }
  const source = sourceOf?.(image)
  // 复制、下载的是原图，不是屏幕上那份缩小过的；还没发的图只有本机的预览，没有「下载」
  const picture: MenuPicture | null = isVideo || !image.image ? null
    : srcOf === serverSrc ? filePicture(image.id) : { src: srcOf(image) }
  // 消息里的图：手机像 Messenger，电脑（含桌面版）像 WhatsApp 网页版
  const custom = chrome ? chrome(image, info) : sourceOf ? (mobile ? isVideo ? {
    // 手机看视频像 FB Reels：顶栏 返回 / 谁 / ⋯，右下角一列按钮，最下面一条细进度条（在 ViewerVideo 里）
    bar: <MessageVideoBar attachment={image} info={info} source={source} />,
    footer: <VideoRail attachment={image} info={info} source={source} />,
  } : {
    bar: <MessageMediaBar attachment={image} info={info} source={source} />,
    footer: <MessageMediaFooter attachment={image} info={info} source={source} />,
  } : {
    bar: <DesktopMediaBar attachment={image} info={info} source={source} zoom={{ scale: zoom.s, max: MAX_ZOOM, by: zoomBy }}
      onCopy={picture ? () => copyPicture(picture.src) : undefined} />,
    footer: <DesktopMediaFooter info={info} />,
  }) : null
  const zoomed = zoom.s !== 1 || zoom.x !== 0 || zoom.y !== 0
  const fade = Math.max(0.2, 1 - Math.abs(lift) / 320)
  return (
    <dialog
      ref={ref}
      className={`viewer${pane ? ' is-pane' : ''}${immersive ? ' is-immersive' : ''}${bare ? ' is-bare' : ''}${animating ? ' is-animating' : ''}${lift !== 0 ? ' is-lifting' : ''}${zoom.s > 1 ? ' is-zoomed' : ''}${!mobile && sourceOf && !chrome ? ' is-desktop' : ''}`}
      style={{
        '--viewer-fade': fade, '--viewer-top': `${edges.top}px`, '--viewer-bottom': `${edges.bottom}px`, ...(pane && paneStyle(pane)),
      } as CSSProperties}
      aria-label={t('chat.imageViewer')}
      tabIndex={-1}
      // 看图里打开的编辑器（MediaTools 挂在别处的弹窗）在 React 里还算看图的子组件：它的 Esc（cancel）、关闭、按键会顺着组件树
      // 传到这里。只认看图自己的，不然在编辑器里按 Esc 会连看图一起关掉，按左右键会在底下翻图
      onClose={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        onClose()
      }}
      onKeyDown={(e) => {
        // 右键菜单开着：按键归菜单，不在它底下翻图
        if (menu || !e.currentTarget.contains(e.target as Node)) return
        const range = (e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type === 'range'
        // 说明框里的左右键是挪光标；还空着时没得挪，照样翻图（打开时焦点就在那里）
        const { tagName, value } = e.target as HTMLTextAreaElement
        const page = e.key === 'ArrowRight' || e.key === 'ArrowLeft'
        if ((tagName === 'INPUT' && !range) || (tagName === 'TEXTAREA' && !(page && value === '' && !e.nativeEvent.isComposing))) return
        // 空格：视频播放 / 暂停（焦点在按钮上时空格是按那个按钮）
        // 全屏时焦点还留在「全屏」键上，也算播放 / 暂停
        if (e.key === ' ' && isVideo && videoCtl && (tagName !== 'BUTTON' || document.fullscreenElement)) {
          e.preventDefault()
          if (!e.repeat) videoCtl.toggle()
          return
        }
        if (isVideo && videoCtl && tagName !== 'TEXTAREA') {
          // 用键盘走到音量条上：方向键、Home、End 就是调音量，交给它自己
          if (range && (e.target as HTMLElement).classList.contains('viewer-volume') && /^(Arrow|Home|End)/.test(e.key)) return
          if (e.shiftKey && e.key.toLowerCase() === 'n') return go(1)
          if (e.shiftKey && e.key.toLowerCase() === 'p') return go(-1)
          if (videoShortcut(e, videoCtl)) {
            e.preventDefault()
            return
          }
        }
        if (range) return
        if (e.key === 'ArrowRight') go(1)
        if (e.key === 'ArrowLeft') go(-1)
        // 选着字时照旧复制字
        if (picture && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c' && !window.getSelection()?.toString()) {
          e.preventDefault()
          setPlain(false)
          copyPicture(picture.src)
        }
      }}
      // 手机看视频：按到顶栏、右边一列（按钮、回复框）时控制条别藏，重新数 3 秒
      onPointerDownCapture={(e) => {
        if (isVideo && (e.target as HTMLElement).closest('.viewer-bar, .viewer-reel')) videoCtl?.keep()
      }}
      onClickCapture={(e) => {
        if (!held.current) return
        held.current = false
        e.preventDefault()
        e.stopPropagation()
      }}
      onClick={(e) => {
        if (moved.current) {
          moved.current = false
          return
        }
        // 点图片外面的黑色区域关闭（手机上看消息里的图不关：图铺满了，点一下是藏起 / 叫出按钮）
        if (immersive) return
        const target = e.target as HTMLElement
        if (target === e.currentTarget || target.classList.contains('viewer-stage') || target.classList.contains('viewer-slide')) onClose()
      }}
    >
      {custom ? <div className="viewer-bar is-custom"><ViewerVideoControls.Provider value={isVideo ? videoCtl : null}>{custom.bar}</ViewerVideoControls.Provider>{copyNote && <span className="viewer-note" role="status">{copyNote}</span>}</div> : <div className="viewer-bar">
        <span className="viewer-name">
          {image.fileName}
          <span className="viewer-size">{formatSize(image.size, i18n.language)}</span>
        </span>
        {images.length > 1 && (
          <span className="viewer-count" role="status" aria-label={t('chat.imageCount', { n: index + 1, total: images.length })}>
            {index + 1} / {images.length}
          </span>
        )}
        {picture && !mobile && (
          <button type="button" className="icon-button" onClick={() => copyPicture(picture.src)} aria-label={t('chat.copyImage')} title={t('chat.copyImage')}>
            <CopyIcon />
          </button>
        )}
        {tools ? tools(image) : (
          // 视频看的是服务器转的播放版，下载的是原片：按钮上写明「下载原视频」和原片多大
          <a className="icon-button" href={fileUrl(image.id, true)} download={image.fileName}
            aria-label={isVideo ? t('chat.downloadOriginalVideo', { size: formatSize(image.size, i18n.language) }) : t('chat.download')}
            title={isVideo ? t('chat.downloadOriginalVideo', { size: formatSize(image.size, i18n.language) }) : t('chat.download')}>
            <DownloadIcon />
          </a>
        )}
        <button type="button" className="icon-button" onClick={onClose} aria-label={t('common.close')} title={t('common.close')} autoFocus>
          <CloseIcon />
        </button>
        {copyNote && <span className="viewer-note" role="status">{copyNote}</span>}
      </div>}
      <div
        ref={stage}
        className="viewer-stage"
        data-testid="viewer-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={(e) => {
          // 手机上长按图片由上面自己弹复制、下载：不要浏览器自己的长按菜单（安卓 Chrome 会弹它的，两个叠在一起）。
          // 窗口拉窄的电脑也是手机外框，鼠标右键照样给菜单
          if (mobile && !fromMouse(e)) {
            if (immersive) e.preventDefault()
            return
          }
          // 视频留给浏览器自己的菜单（倍速、画中画）
          if (!picture) return
          setPlain(false)
          openMenu(e, picture)
        }}
      >
        <div className="viewer-track" style={{ transform: offset ? `translate3d(${offset}px, 0, 0)` : undefined }}>
          {slides.map(({ a, k }) => (
            <div
              key={a.id}
              className={`viewer-slide${k === 0 ? ' is-current' : ''}${isVideoAttachment(a) ? ' is-video' : ''}`}
              style={{
                left: k === 0 ? 0 : `calc(${k} * (100% + ${GAP}px))`,
                transform: k === 0 && lift ? `translate3d(0, ${lift}px, 0) scale(${1 - Math.min(0.25, Math.abs(lift) / 1600)})` : undefined,
              }}
              aria-hidden={k !== 0 || undefined}
            >
              {isVideoAttachment(a) ? (
                <ViewerVideo attachment={a} src={srcOf(a)} current={k === 0} autoPlay={k === 0 && a.id === openedId}
                  handle={k === 0 ? video : undefined} immersive={immersive} onState={k === 0 ? setVideoCtl : undefined} />
              ) : (
                <ViewerImage
                  a={a}
                  src={srcOf(a)}
                  server={srcOf === serverSrc}
                  detail={k === 0 && zoom.s >= DETAIL_ZOOM}
                  alt={k === 0 ? a.fileName : ''}
                  style={k === 0 && zoomed ? { transform: `translate3d(${zoom.x}px, ${zoom.y}px, 0) scale(${zoom.s})` } : undefined}
                />
              )}
            </div>
          ))}
        </div>
        {/* 左右两个箭头只在电脑上有：手机外框里（窄屏，用手指的、拉窄的窗口都算）左右滑着换，箭头挡画面 */}
        {hasPrev && !mobile && (
          <button type="button" className="viewer-nav is-prev" onClick={() => go(-1)} aria-label={t('common.previous')}
            title={isVideo ? `${t('common.previous')} (Shift+P)` : undefined}>
            <ArrowLeftIcon />
          </button>
        )}
        {hasNext && !mobile && (
          <button type="button" className="viewer-nav is-next" onClick={() => go(1)} aria-label={t('common.next')}
            title={isVideo ? `${t('common.next')} (Shift+N)` : undefined}>
            <ArrowLeftIcon />
          </button>
        )}
      </div>
      <ViewerVideoControls.Provider value={isVideo ? videoCtl : null}>{custom?.footer}</ViewerVideoControls.Provider>
      {menu}
    </dialog>
  )
}
