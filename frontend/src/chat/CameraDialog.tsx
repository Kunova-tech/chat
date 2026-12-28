import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../ui/Dialog'
import { CameraIcon, CloseIcon, FlashIcon, GalleryIcon, PlayIcon, RepeatIcon, ArrowUpIcon, SwitchCameraIcon } from '../ui/icons'
import { fixInfiniteDuration } from './videoDuration'
import { formatClock } from './voice'
import { currentPlatform } from '../calls/mediaErrors'
import { ClipRecorder, stampedName, type Clip } from './clipRecorder'
import { autoFocus, canFocusAt, focusAt, focusPoint } from './cameraFocus'
import {
  canvasRecording, cameraSupport, MAX_ROUND_MS, problemOf, ROUND_BITS, ROUND_SIZE, type CameraProblem,
} from './cameraSupport'
import {
  applyHardwareZoom, applyTorch, clampZoom, distance, nextPreset, takePhoto, zoomForDrag, zoomForPinch, zoomLabel, zoomRange,
  ZoomFeed, type ZoomRange,
} from './cameraZoom'

/** 录视频最长 2 分钟（720p、约 1.2 Mbps，2 分钟约 18 MB，不超过附件的 25 MB） */
const MAX_VIDEO_MS = 120_000
// 1080p 的录像（服务器另转 1080p 播放版，下载的是原片）
const VIDEO_BITS = 6_000_000
const AUDIO_BITS = 64_000
/** 不放大时的范围（还没拿到摄像头时用） */
const NO_ZOOM: ZoomRange = { min: 1, max: 1, hardware: false, torch: false }

type Facing = 'user' | 'environment'

/** 要 1080p：照片（截画面时）和录像都清楚；摄像头给不了就给它能给的 */
function videoConstraints(facing: Facing): MediaTrackConstraints {
  return { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } }
}

/** 换摄像头时等新画面出来最多等这么久（等不到也收起冻住的那一帧） */
const SWITCH_WAIT_MS = 2500
/** 换过来的摄像头由页面自己画多久，才交回给 video 自己画（iPhone 刚开的摄像头头一阵子 video 会缩在中间一小块） */
const HANDOFF_MS = 900
/** 交回前画面尺寸至少多久没再变 */
const STEADY_MS = 300
/** 模糊的那一帧淡出要多久（和 chat.css 的 .camera-frozen.is-leaving 一样） */
const UNFREEZE_MS = 200
/** 底部三个模式（像 WhatsApp 的相机）：视频（点一下开始、再点停）、拍照（点一下拍照，按住录像）、视频消息（圆形，录完直接发） */
export type CameraMode = 'video' | 'photo' | 'note'

/** 拍好、录好还没用的那一份 */
interface Taken {
  file: File
  url: string
  /** 视频消息：录好的那段（发的时候交给 onRound） */
  clip?: Clip
}

/** 拍照模式下按住多久算录像（短于这个是拍照） */
const HOLD_MS = 300
/** 按着快门拖不到这么远（px）算点一下 */
const TAP_SLOP = 10
/** 两次点画面隔多久以内算双击（换前后摄像头） */
const DOUBLE_TAP_MS = 320
/** 在画面上左右滑多远换模式 */
const SWIPE_PX = 50
/** 放大倍数小胶囊停手后多久淡出 */
const PILL_MS = 1500

/** 按着快门、画面、「1×」时记下的东西 */
interface Press {
  y: number
  zoom: number
  /** 录着时按下的：松手时没怎么拖就是「停」，拖过了只是放大 */
  stop?: boolean
  moved?: boolean
}

/**
 * 拍照 / 录视频，照 WhatsApp 的相机：底部「视频 / 拍照 / 视频消息」三个模式（点字或在画面上左右滑换）。
 * - 拍照：点一下拍照；按住录像，按着往上拉放大、往下拉缩小，松手停。
 * - 视频：点一下开始录，再点一下停（不用按着）。录的时候快门变成整个红圆，顶上红色计时，只留换摄像头。
 * - 视频消息（有 onRound 才有）：画面变成正中一个圆，点一下开始、再点一下停；停了在圆里放一遍，「重录」或「发送」（交给 onRound）。
 * 录着时（视频、视频消息）按着快门往上拉放大、往下拉缩小（像 WhatsApp），点一下不拖才是停。
 * 什么时候都能两指捏合放大；录着时一根手指在画面上上下拖也能放大；电脑上滚轮也行。「1×」按钮点一下 1× ↔ 2×，按着左右拖平滑调。
 * 摄像头自己能变焦就让它变；不能（iPhone 的 Safari）就裁画面放大，录的是裁好的 canvas（cameraZoom.ts）。
 * 拍好、录好整屏看一眼：「重拍 / 重录」或「发送」，发送就交给 onUse。键盘上空格、回车当快门。
 * 弹窗放在输入框的 <form> 里，所以里面的按钮都写 type="button"，不然一点就把消息发出去了。
 * photoOnly：只拍照（旧版安卓 App 里 WebView 录的视频是黑的、关掉就没了），没有模式，不要麦克风。
 */
export function CameraDialog({
  open, onClose, onUse, onRound, onGallery, defaultFacing = 'user', photoOnly = false,
}: {
  open: boolean
  onClose: () => void
  onUse: (file: File) => void
  /** 视频消息模式录好的一段（有它才有这个模式） */
  onRound?: (clip: Clip) => void
  /** 左下「相册」：关掉相机，打开选照片、视频 */
  onGallery?: () => void
  defaultFacing?: Facing
  photoOnly?: boolean
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<CameraMode>('photo')
  const [facing, setFacing] = useState<Facing>(defaultFacing)
  // 开摄像头时用的（换摄像头时和 facing 一起改；打开摄像头的 effect 不跟着 facing 重跑）
  const facingRef = useRef<Facing>(defaultFacing)
  // 换摄像头时冻住的最后一帧（模糊盖在画面上，新画面出来再收起，不黑屏）；style 是冻住时画面的翻转、放大
  const [frozen, setFrozen] = useState<CSSProperties | null>(null)
  const [unfreezing, setUnfreezing] = useState(false)
  /** 盖着的 canvas 上画的是新摄像头的活画面（不模糊、跟着现在的翻转和放大） */
  const [liveCover, setLiveCover] = useState(false)
  const frozenCanvas = useRef<HTMLCanvasElement>(null)
  const switching = useRef(false)
  const [problem, setProblem] = useState<CameraProblem | null>(null)
  const [ready, setReady] = useState(false)
  const [noMic, setNoMic] = useState(false)
  // 录着：hold 是拍照模式按住快门录的（松手就停）
  const [recording, setRecording] = useState<null | 'hold' | 'tap'>(null)
  const [elapsed, setElapsed] = useState(0)
  const [taken, setTaken] = useState<Taken | null>(null)
  const [cameras, setCameras] = useState(0)
  const [range, setRange] = useState<ZoomRange>(NO_ZOOM)
  // 点画面对焦：摄像头能不能，和点的地方（画一个对焦框，一会儿消失）
  const [canFocus, setCanFocus] = useState(false)
  const [focusRing, setFocusRing] = useState<{ x: number; y: number; key: number } | null>(null)
  const focusTimer = useRef<number | undefined>(undefined)
  // 正在拍照（全尺寸的要等一下）：别连拍两张
  const shooting = useRef(false)
  // 上一次点画面（双击换前后摄像头）
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null)
  const [zoom, setZoomState] = useState(1)
  const [pill, setPill] = useState(false)
  const [torch, setTorch] = useState(false)
  // 「再试一次」时加一，让摄像头重新打开
  const [attempt, setAttempt] = useState(0)
  const live = useRef<HTMLVideoElement>(null)
  /** 换摄像头时 video 换成新的一个：key 变了 React 就重新建；新的挂上时叫 feedMounted */
  const [feedKey, setFeedKey] = useState(0)
  const feedMounted = useRef<((video: HTMLVideoElement) => void) | null>(null)
  const setLive = useCallback((el: HTMLVideoElement | null) => {
    live.current = el
    if (el && feedMounted.current) {
      const done = feedMounted.current
      feedMounted.current = null
      done(el)
    }
  }, [])
  const stream = useRef<MediaStream | null>(null)
  const recorder = useRef<ClipRecorder | null>(null)
  /** 停下了、录好的那段还没拿到：这时不能开始新的 */
  const finishing = useRef(false)
  /** 第几次停下：等结果时又停了一次（关掉弹窗），前一次的结果不要了 */
  const stops = useRef(0)
  const feed = useRef<ZoomFeed | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const pillTimer = useRef<number | undefined>(undefined)
  // 按着快门（还按着时不为 null）和「按够久就开始录」的计时器
  const shutterPress = useRef<Press | null>(null)
  const holdTimer = useRef<number | undefined>(undefined)
  // 画面上按着的手指：一根时看左右滑（换模式）、上下拖（录着时放大）；两根时捏合
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ x: number; y: number; zoom: number; pinch: number } | null>(null)
  // 「1×」按钮：按下的位置、那时的倍数，拖动过了就不算点一下
  const presetPress = useRef<{ x: number; zoom: number; dragged: boolean } | null>(null)
  const zoomRef = useRef(1)

  const modes: CameraMode[] = photoOnly ? ['photo'] : onRound && canvasRecording() ? ['video', 'photo', 'note'] : ['video', 'photo']
  const note = mode === 'note'
  const maxMs = note ? MAX_ROUND_MS : MAX_VIDEO_MS

  // 局域网 IP、老浏览器：根本拿不到摄像头，直接说原因
  const support = open ? cameraSupport() : 'ok'
  const shownProblem: CameraProblem | null = support !== 'ok' ? support : problem

  /** 新的画面轨：能放大多少、能不能点着对焦，开连续自动对焦，倍数回到 1×、闪光灯关 */
  const takeTrack = (track: MediaStreamTrack | undefined) => {
    const found = zoomRange(track)
    setCanFocus(canFocusAt(track))
    autoFocus(track)
    // 摄像头不能变焦、又不能把 canvas 录下来：放大了也录不进去，就不放大
    setRange(found.hardware || canvasRecording() ? found : { ...found, max: 1 })
    zoomRef.current = 1
    setZoomState(1)
    setTorch(false)
  }

  // 打开摄像头和麦克风；已经拍好在预览时不开。ready、problem 在重拍、关掉的地方清掉。
  // 换前后摄像头不经过这里（switchTo 只换画面轨），所以 facing 不在依赖里：开的时候用 facingRef
  useEffect(() => {
    if (!open || taken || cameraSupport() !== 'ok') return
    let cancelled = false
    const video = videoConstraints(facingRef.current)
    const media = navigator.mediaDevices
    media
      .getUserMedia({ video, audio: !photoOnly })
      .then((s) => ({ s, mic: true }))
      // 没给麦克风或没有麦克风：只开摄像头，照样能拍照，录的视频没有声音
      .catch(() => media.getUserMedia({ video, audio: false }).then((s) => ({ s, mic: false })))
      .then(({ s, mic }) => {
        if (cancelled) {
          s.getTracks().forEach((track) => track.stop())
          return
        }
        stream.current = s
        if (live.current) {
          live.current.srcObject = s
          void live.current.play().catch(() => undefined)
        }
        takeTrack(s.getVideoTracks()[0])
        setNoMic(!mic && !photoOnly)
        setReady(true)
        // 有几个摄像头：两个以上才显示「切换摄像头」
        void navigator.mediaDevices.enumerateDevices?.().then((list) =>
          setCameras(list.filter((d) => d.kind === 'videoinput').length))
      })
      .catch((e: unknown) => {
        if (!cancelled) setProblem(problemOf(e))
      })
    return () => {
      cancelled = true
      stream.current?.getTracks().forEach((track) => track.stop())
      stream.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- takeTrack 只设状态；facing 见上
  }, [open, taken, attempt, photoOnly])

  // 准备录像机（一准备好就预热编码器，按下快门就能马上录）：
  // 视频消息录正方形 canvas；摄像头不能变焦时录裁好的 canvas（放大录得进去）；能变焦就直接录摄像头
  // 录 canvas：视频消息（裁圆）、裁画面放大、前置摄像头（要左右翻）；后置又能真变焦就直接录摄像头
  const roundFeed = ready && !photoOnly && !taken && (note || !range.hardware || facing === 'user')
  useEffect(() => {
    const s = stream.current
    const video = live.current
    if (!ready || photoOnly || taken || !s || !video || !ClipRecorder.supported()) return
    let disposed = false
    let made: { feed: ZoomFeed | null; rec: ClipRecorder } | null = null
    const build = () => {
      if (disposed || made) return
      let f: ZoomFeed | null = null
      let source: MediaStream = s
      if (roundFeed && canvasRecording()) {
        // 横的画面最长 1920（1080p）；正方形 480
        const scale = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight))
        f = note ? new ZoomFeed(video, ROUND_SIZE, ROUND_SIZE)
          : new ZoomFeed(video, Math.round(video.videoWidth * scale / 2) * 2, Math.round(video.videoHeight * scale / 2) * 2)
        f.zoom = range.hardware ? 1 : zoomRef.current
        // 前置摄像头：录进去的和屏幕上看到的一样（像照镜子），视频消息和普通录像都是
        f.mirror = facing === 'user'
        source = f.stream(s.getAudioTracks()) ?? s
      }
      made = {
        feed: f,
        rec: new ClipRecorder(source, note
          ? { videoBits: ROUND_BITS, audioBits: AUDIO_BITS, prefix: 'round' }
          : { videoBits: VIDEO_BITS, audioBits: AUDIO_BITS, prefix: 'video' }),
      }
      feed.current = f
      recorder.current = made.rec
    }
    // 直接录摄像头不用等；要画到 canvas 上的得先知道画面多大
    if (video.videoWidth || !(roundFeed && canvasRecording())) build()
    else video.addEventListener('loadedmetadata', build, { once: true })
    return () => {
      disposed = true
      video.removeEventListener('loadedmetadata', build)
      made?.rec.dispose()
      made?.feed?.stop()
      if (recorder.current === made?.rec) recorder.current = null
      if (feed.current === made?.feed) feed.current = null
    }
  }, [ready, photoOnly, taken, note, roundFeed, range.hardware, facing])

  useEffect(() => () => {
    window.clearInterval(timer.current)
    window.clearTimeout(pillTimer.current)
    window.clearTimeout(holdTimer.current)
    window.clearTimeout(focusTimer.current)
  }, [])

  /** 改倍数：摄像头能变焦就让它变，不能就改 canvas 裁的大小（预览用 CSS 放大，和录的一样） */
  const setZoom = (value: number) => {
    const z = clampZoom(value, range)
    if (Math.abs(z - zoomRef.current) < 0.001) return
    zoomRef.current = z
    setZoomState(z)
    if (range.hardware) applyHardwareZoom(stream.current?.getVideoTracks()[0], z)
    else if (feed.current) feed.current.zoom = z
    setPill(true)
    window.clearTimeout(pillTimer.current)
    pillTimer.current = window.setTimeout(() => setPill(false), PILL_MS)
  }

  /** 换模式。视频消息用前置摄像头（像 WhatsApp）；离开这个模式不换回来 */
  const chooseMode = (m: CameraMode) => {
    setMode(m)
    if (m === 'note' && facing !== 'user' && cameras > 1) void switchTo('user')
  }

  /** 关掉弹窗：录了一半的扔掉，预览地址释放 */
  const close = () => {
    cancelShutter()
    void stopRecording(false)
    if (taken) URL.revokeObjectURL(taken.url)
    setTaken(null)
    restart()
    onClose()
  }

  /** 摄像头要重新打开（换摄像头、重拍）：先当没准备好，旧的问题清掉 */
  const restart = () => {
    setReady(false)
    setProblem(null)
  }

  const retry = () => {
    restart()
    setAttempt((n) => n + 1)
  }

  const shoot = () => {
    const video = live.current
    if (!video || !video.videoWidth) return
    if (shooting.current) return
    shooting.current = true
    // 摄像头自己变焦时画面已经是放大的；裁画面放大时照片也裁一样的一块
    // 前置摄像头：照片和取景时看到的一样（左右翻，像照镜子）。能用摄像头全尺寸拍的就用它（takePhoto）
    void takePhoto(video, stream.current?.getVideoTracks()[0], range.hardware ? 1 : zoomRef.current, facing === 'user')
      .then((blob) => {
        if (!blob) return
        const file = new File([blob], stampedName('photo', 'jpg'), { type: 'image/jpeg' })
        setTaken({ file, url: URL.createObjectURL(blob) })
      })
      .finally(() => {
        shooting.current = false
      })
  }

  /** 开始录：界面先进入录像，编码器预热好了才真的开始（一般早就好了） */
  const startRecording = (how: 'hold' | 'tap') => {
    const r = recorder.current
    if (!r || !r.start()) {
      setProblem('unsupported')
      return
    }
    setElapsed(0)
    setRecording(how)
    window.clearInterval(timer.current)
    timer.current = window.setInterval(() => {
      const ms = r.elapsed
      setElapsed(ms)
      // 录满了，或者录像机自己停了：收尾，录到的都留着
      if (ms >= maxMs || r.ended) void stopRecording(true)
    }, 250)
  }

  /** keep：停下后要不要留下录好的那段。视频消息直接交出去发，别的整屏看一眼 */
  async function stopRecording(keep: boolean) {
    window.clearInterval(timer.current)
    const r = recorder.current
    setRecording(null)
    const my = ++stops.current
    finishing.current = keep && r !== null
    if (!r) return
    const result = await r.stop(keep)
    if (my !== stops.current) return
    finishing.current = false
    if (!keep || result === null) return
    if (result === 'empty') {
      // 电脑太忙、编码器没跟上时可能什么都没录到：说明一下，让人重录，不交出一个空文件
      setProblem('empty')
      return
    }
    // 视频消息也先看一眼：在圆里放，「重录」或「发送」
    setTaken({ file: result.file, url: URL.createObjectURL(result.file), clip: note && onRound ? result : undefined })
  }

  /** 按下快门：录着时这一下是「停」；视频、视频消息点一下开始；拍照模式先等等，按够 HOLD_MS 就开始录 */
  const pressShutter = (y: number) => {
    if (!ready || shownProblem || taken || finishing.current || shutterPress.current !== null) return
    if (recording) {
      // 先不停：按着往上拉是放大，松手时没拖才停
      shutterPress.current = { y, zoom: zoomRef.current, stop: true }
      return
    }
    if (photoOnly) return shoot()
    if (mode !== 'photo') {
      // 点一下就开始录；手指没松开接着往上拉也能放大
      shutterPress.current = { y, zoom: zoomRef.current }
      return startRecording('tap')
    }
    shutterPress.current = { y, zoom: zoomRef.current }
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = undefined
      if (shutterPress.current) shutterPress.current = { y: shutterPress.current.y, zoom: zoomRef.current }
      startRecording('hold')
    }, HOLD_MS)
  }

  /** 按着快门往上拉：放大，往下拉回去缩小（只在按住录像时） */
  const moveShutter = (y: number) => {
    const press = shutterPress.current
    if (!press || holdTimer.current !== undefined) return
    if (!press.moved && Math.abs(press.y - y) < TAP_SLOP) return
    press.moved = true
    setZoom(zoomForDrag(press.zoom, press.y - y, window.innerHeight * 0.45, range))
  }

  /** 松开：没按够久就是拍照；按住录的就停下留着 */
  const releaseShutter = () => {
    const press = shutterPress.current
    if (press === null) return
    shutterPress.current = null
    if (press.stop) {
      if (!press.moved) void stopRecording(true)
      return
    }
    if (holdTimer.current !== undefined) {
      window.clearTimeout(holdTimer.current)
      holdTimer.current = undefined
      shoot()
      return
    }
    if (recording === 'hold') void stopRecording(true)
  }

  /** 手指被系统抢走（来电、滚动）：不拍照；按住录的就停下留着 */
  function cancelShutter() {
    if (shutterPress.current === null) return
    shutterPress.current = null
    if (holdTimer.current !== undefined) {
      window.clearTimeout(holdTimer.current)
      holdTimer.current = undefined
      return
    }
    if (recording === 'hold') void stopRecording(true)
  }

  // ---- 画面上的手势：左右滑换模式，录着时上下拖放大，两指捏合放大 ----
  const onStageDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('button, input') || taken || shownProblem) return
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const points = [...fingers.current.values()]
    gesture.current = { x: e.clientX, y: e.clientY, zoom: zoomRef.current,
      pinch: points.length >= 2 ? distance(points[0], points[1]) : 0 }
  }
  const onStageMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!fingers.current.has(e.pointerId) || !gesture.current) return
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const points = [...fingers.current.values()]
    const g = gesture.current
    if (points.length >= 2) {
      setZoom(zoomForPinch(g.zoom, g.pinch, distance(points[0], points[1]), range))
    } else if (recording) {
      setZoom(zoomForDrag(g.zoom, g.y - e.clientY, window.innerHeight * 0.45, range))
    }
  }
  const onStageUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!fingers.current.has(e.pointerId)) return
    const g = gesture.current
    fingers.current.delete(e.pointerId)
    // 剩下的手指重新当起点，不会一抬手就跳
    const rest = [...fingers.current.values()]
    gesture.current = rest.length ? { x: rest[0].x, y: rest[0].y, zoom: zoomRef.current, pinch: 0 } : null
    if (!g || rest.length || g.pinch) return
    const dx = e.clientX - g.x
    const dy = e.clientY - g.y
    // 点一下（没拖）：对焦到那一点；很快又点一下（双击）：换前后摄像头，像手机相机
    if (Math.abs(dx) < TAP_SLOP && Math.abs(dy) < TAP_SLOP) {
      const prev = lastTap.current
      const now = e.timeStamp
      if (prev && now - prev.t < DOUBLE_TAP_MS && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 60) {
        lastTap.current = null
        if (cameras > 1 && !recording) switchCamera()
        return
      }
      lastTap.current = { t: now, x: e.clientX, y: e.clientY }
      tapFocus(e.clientX, e.clientY)
      return
    }
    if (recording) return
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) {
      // 往左滑换到右边那个模式，往右滑换到左边那个
      const i = modes.indexOf(mode) + (dx < 0 ? 1 : -1)
      if (i >= 0 && i < modes.length) chooseMode(modes[i])
    }
  }
  /** 点画面对焦：换成摄像头画面里的位置交给摄像头，在点的地方画个框 */
  const tapFocus = (x: number, y: number) => {
    const v = live.current
    if (!canFocus || !v || taken) return
    const point = focusPoint(v.getBoundingClientRect(), { width: v.videoWidth, height: v.videoHeight },
      { mirrored: facing === 'user', zoom: range.hardware ? 1 : zoomRef.current }, x, y)
    if (!point) return
    focusAt(stream.current?.getVideoTracks()[0], point)
    setFocusRing({ x, y, key: Date.now() })
    window.clearTimeout(focusTimer.current)
    focusTimer.current = window.setTimeout(() => setFocusRing(null), 1200)
  }

  const onStageCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    fingers.current.delete(e.pointerId)
    if (!fingers.current.size) gesture.current = null
  }

  // ---- 「1×」按钮：点一下换 1× / 2×，按着左右拖平滑调 ----
  const onPresetDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    presetPress.current = { x: e.clientX, zoom: zoomRef.current, dragged: false }
  }
  const onPresetMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const p = presetPress.current
    if (!p) return
    const dx = e.clientX - p.x
    if (!p.dragged && Math.abs(dx) < 6) return
    p.dragged = true
    // 往右拖 80px 放大一倍
    setZoom(p.zoom * Math.pow(2, dx / 80))
  }
  const onPresetUp = () => {
    const p = presetPress.current
    presetPress.current = null
    if (p && !p.dragged) setZoom(nextPreset(zoomRef.current, range))
  }

  const retake = () => {
    if (taken) URL.revokeObjectURL(taken.url)
    setTaken(null)
    restart()
  }

  const use = () => {
    if (!taken) return
    if (taken.clip && onRound) {
      onRound(taken.clip)
      URL.revokeObjectURL(taken.url)
      setTaken(null)
      restart()
      onClose()
      return
    }
    onUse(taken.file)
    // 预览地址留给输入框里的缩略图用一会儿再释放
    const url = taken.url
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    setTaken(null)
    restart()
    onClose()
  }

  /**
   * 换前后摄像头：只换画面轨，麦克风不关不重开（以前整个关掉再开，iPhone 上要黑屏好一会儿）。
   * 换的时候把最后一帧冻住、模糊盖在上面（像手机相机），新画面出来再收起
   */
  const switchTo = async (next: Facing) => {
    const s = stream.current
    const video = live.current
    if (!s || !video || switching.current || recording) return
    switching.current = true
    freeze(video)
    setReady(false)
    try {
      // 先关旧的：手机上同一时间只能开一个摄像头
      s.getVideoTracks().forEach((track) => {
        track.stop()
        s.removeTrack(track)
      })
      const fresh = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(next) })
      const track = fresh.getVideoTracks()[0]
      if (stream.current !== s || !track) {
        // 等的时候弹窗关了、拍好了
        fresh.getTracks().forEach((t) => t.stop())
        return
      }
      s.addTrack(track)
      facingRef.current = next
      setFacing(next)
      takeTrack(track)
      // 新摄像头用一个全新的 video（像刚打开相机时一样）
      const v = await nextVideo()
      if (v && stream.current === s) {
        v.srcObject = s
        void v.play().catch(() => undefined)
        await hasPicture(v)
        if (stream.current === s) setReady(true)
        // iPhone 刚开的摄像头，video 自己画的头一阵子会缩在中间一小块（等多久、什么时候好都没有事件可等）。
        // 所以先由页面把新画面一帧帧画到盖着的 canvas 上（自己按铺满裁），video 稳定画了一会儿再收起
        const cover = frozenCanvas.current
        if (cover && stream.current === s) {
          setLiveCover(true)
          await paintOver(v, cover, () => stream.current === s)
        }
      }
      if (stream.current === s) setReady(true)
    } catch (e: unknown) {
      if (stream.current === s) setProblem(problemOf(e))
    } finally {
      switching.current = false
      // 淡出，不是一下子没了
      setUnfreezing(true)
      window.setTimeout(() => {
        setFrozen(null)
        setUnfreezing(false)
        setLiveCover(false)
      }, UNFREEZE_MS)
    }
  }

  /** 换一个新的 video，等它挂到页面上（画面区没画出来时最多等 1 秒，给现在的那个） */
  const nextVideo = () =>
    new Promise<HTMLVideoElement | null>((resolve) => {
      const timer = window.setTimeout(() => {
        feedMounted.current = null
        resolve(live.current)
      }, 1000)
      feedMounted.current = (video) => {
        window.clearTimeout(timer)
        resolve(video)
      }
      setFeedKey((k) => k + 1)
    })

  /** 把画面现在这一帧画到盖在上面的 canvas 上 */
  const freeze = (video: HTMLVideoElement) => {
    const c = frozenCanvas.current
    if (c && video.videoWidth) {
      c.width = video.videoWidth
      c.height = video.videoHeight
      c.getContext('2d')?.drawImage(video, 0, 0)
    }
    setFrozen({ ...mediaStyle })
  }

  const switchCamera = () => {
    void switchTo(facing === 'user' ? 'environment' : 'user')
  }

  const toggleTorch = () => {
    const on = !torch
    setTorch(on)
    applyTorch(stream.current?.getVideoTracks()[0], on)
  }

  const takenVideo = taken?.file.type.startsWith('video/') ?? false
  // 录着时不写提示（像 WhatsApp）：开始录就藏起来
  const hint = photoOnly ? t('chat.cameraHintPhotoOnly')
    : t(mode === 'video' ? 'chat.cameraHintVideo' : note ? 'chat.cameraHintNote' : 'chat.cameraHint')
  const shutterLabel = recording ? t('chat.cameraStop')
    : photoOnly ? t('chat.cameraTakePhoto')
    : t(mode === 'video' ? 'chat.cameraStartVideo' : note ? 'chat.cameraStartNote' : 'chat.cameraShutter')
  const isShutterKey = (key: string) => key === ' ' || key === 'Enter'
  // 快门外圈：平时是一整圈白的，录像时是进度，到最长走满一圈
  const progress = recording ? Math.min(1, elapsed / maxMs) : 1
  // 预览：前置摄像头像照镜子；裁画面放大时用 CSS 放大（和录的那块一样）
  const scale = range.hardware ? 1 : zoom
  const mediaStyle = { transform: `${facing === 'user' ? 'scaleX(-1) ' : ''}scale(${scale})`, '--zoom': scale } as CSSProperties
  const showZoom = range.max > 1 && ready && !shownProblem
  const showPill = showZoom && (pill || (recording !== null && Math.abs(zoom - 1) > 0.05))

  return (
    <Dialog
      open={open}
      title={t(photoOnly ? 'chat.cameraTakePhoto' : 'chat.camera')}
      onClose={close}
      keepOpen
      className="camera-dialog"
      // 打开时焦点放在弹窗本身：不然落在左上的关闭钮上，一打开就带一圈焦点框
      initialFocus="dialog"
    >
      <div
        className={`camera-stage${taken ? ' is-review' : ''}${(note && !taken) || taken?.clip ? ' is-note' : ''}${recording ? ' is-recording' : ''}`}
        onPointerDown={onStageDown}
        onPointerMove={onStageMove}
        onPointerUp={onStageUp}
        onPointerCancel={onStageCancel}
        onWheel={(e) => {
          if (showZoom && !taken) setZoom(zoomRef.current * Math.exp(-e.deltaY * 0.002))
        }}
      >
        {taken ? (
          taken.clip ? (
            <RoundReview url={taken.url} />
          ) : takenVideo ? (
            <ReviewVideo url={taken.url} />
          ) : (
            <img className="camera-media" src={taken.url} alt={t('chat.cameraPreview')} />
          )
        ) : shownProblem ? (
          <div className="camera-problem" role="alert">
            <CameraIcon aria-hidden="true" />
            <p>{shownProblem === 'denied' ? t(`chat.cameraProblem.denied.${currentPlatform()}`) : t(`chat.cameraProblem.${shownProblem}`)}</p>
            {(shownProblem === 'empty' || shownProblem === 'failed') && (
              <button type="button" className="camera-glass camera-pill" onClick={retry}>{t('chat.cameraRetry')}</button>
            )}
          </div>
        ) : (
          <div className="camera-frame">
            <video
              key={feedKey}
              ref={setLive}
              className="camera-media"
              style={mediaStyle}
              muted
              playsInline
              autoPlay
              aria-label={t('chat.cameraViewfinder')}
            />
            {/* 换摄像头时冻住的最后一帧，模糊盖在上面（一直在页面里，换的时候才显示：要先能画上去） */}
            <canvas ref={frozenCanvas}
              className={`camera-media camera-frozen${liveCover ? ' is-live' : ''}${unfreezing ? ' is-leaving' : ''}`}
              style={(liveCover ? mediaStyle : frozen) ?? undefined}
              hidden={!frozen}
              aria-hidden="true" />
            {note && (
              <svg className="camera-note-ring" viewBox="0 0 100 100" aria-hidden="true">
                {recording && progress > 0 && (
                  <circle cx="50" cy="50" r="48" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - progress} />
                )}
              </svg>
            )}
          </div>
        )}

        {/* 上面一排：左上关闭、右上闪光灯；录着时只有正中的红色计时（像 WhatsApp），没有麦克风时一个小提示 */}
        <div className="camera-top">
          {recording ? <span className="camera-round" aria-hidden="true" /> : (
            <button type="button" className="camera-glass camera-round" aria-label={t('common.close')} title={t('common.close')}
              onClick={close}>
              <CloseIcon />
            </button>
          )}
          {recording ? (
            <span className="camera-rec-time" role="status" aria-label={t('chat.voiceRecording')}>
              {formatClock(elapsed)}
            </span>
          ) : noMic && !shownProblem && !taken ? (
            <span className="camera-glass camera-badge">{t('chat.cameraNoMic')}</span>
          ) : null}
          {range.torch && !recording && !taken && !shownProblem ? (
            <button
              type="button"
              className={`camera-glass camera-round${torch ? ' is-on' : ''}`}
              aria-label={t('chat.cameraTorch')}
              aria-pressed={torch}
              title={t('chat.cameraTorch')}
              onClick={toggleTorch}
            >
              <FlashIcon />
            </button>
          ) : <span className="camera-round" aria-hidden="true" />}
        </div>

        {focusRing && !taken && (
          <span key={focusRing.key} className="camera-focus-ring" aria-hidden="true" style={{ left: focusRing.x, top: focusRing.y }} />
        )}
        {showPill && !taken && <span className="camera-zoom-pill" aria-hidden="true">{zoomLabel(zoom)}</span>}

        {taken ? (
          // 拍好、录好：左边重拍 / 重录，右边直接发送
          <div className="camera-bottom camera-review-bar">
            <button type="button" className="camera-glass camera-pill" onClick={retake}>
              <RepeatIcon aria-hidden="true" />
              {takenVideo ? t('chat.cameraRerecord') : t('chat.cameraRetake')}
            </button>
            <button type="button" className="camera-send" onClick={use}>
              {t('chat.cameraSend')}
              <ArrowUpIcon aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="camera-bottom">
            {/* 提示、「1×」、快门这一排、模式：和安卓 App 的原生相机一样排。录着时提示藏起来但占着位置，「1×」还在（录着也能放大） */}
            {!shownProblem && <p className="camera-hint" style={recording ? { visibility: 'hidden' } : undefined}>{hint}</p>}
            {!shownProblem && (
              <div className="camera-preset">
                {showZoom ? (
                  <button
                    type="button"
                    className="camera-glass camera-zoom"
                    aria-label={t('chat.cameraZoom', { zoom: zoomLabel(zoom) })}
                    title={t('chat.cameraZoomTitle')}
                    onPointerDown={onPresetDown}
                    onPointerMove={onPresetMove}
                    onPointerUp={onPresetUp}
                    onPointerCancel={() => (presetPress.current = null)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setZoom(nextPreset(zoomRef.current, range))
                      }
                    }}
                  >
                    {zoomLabel(zoom)}
                  </button>
                ) : <span className="camera-zoom" aria-hidden="true" />}
                </div>
            )}
            <div className="camera-controls">
              {/* 左边：相册（录着时藏起来） */}
              {onGallery && !recording ? (
                <button type="button" className="camera-glass camera-round" aria-label={t('chat.attachPhotos')}
                  title={t('chat.attachPhotos')} onClick={(e) => {
                    // 先把弹窗（模态的 <dialog>）关掉，外面选文件的 <input> 才不是 inert，点得动
                    const dialog = e.currentTarget.closest('dialog')
                    if (dialog?.open && typeof dialog.close === 'function') dialog.close()
                    close()
                    onGallery()
                  }}>
                  <GalleryIcon />
                </button>
              ) : <span className="camera-round" aria-hidden="true" />}
              <button
                type="button"
                className={`camera-shutter is-${photoOnly ? 'photo' : mode}${recording ? ' is-recording' : ''}`}
                disabled={!ready || shownProblem !== null}
                aria-label={shutterLabel}
                title={shutterLabel}
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  e.preventDefault()
                  e.currentTarget.setPointerCapture?.(e.pointerId)
                  pressShutter(e.clientY ?? 0)
                }}
                onPointerMove={(e) => moveShutter(e.clientY ?? 0)}
                onPointerUp={releaseShutter}
                onPointerCancel={cancelShutter}
                onKeyDown={(e) => {
                  if (!isShutterKey(e.key)) return
                  e.preventDefault()
                  if (!e.repeat) pressShutter(0)
                }}
                onKeyUp={(e) => {
                  if (!isShutterKey(e.key)) return
                  e.preventDefault()
                  releaseShutter()
                }}
              >
                <svg className="camera-ring" viewBox="0 0 100 100" aria-hidden="true">
                  <circle cx="50" cy="50" r="46" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - progress} />
                </svg>
                <span aria-hidden="true" />
              </button>
              {/* 右边：切换摄像头 */}
              <div className="camera-right">
                {cameras > 1 ? (
                  <button
                    type="button"
                    className="camera-glass camera-round"
                    // 按住录的时候换摄像头会把录像停掉，点一下录的可以换（录的是 canvas 时也不行）
                    disabled={recording !== null}
                    aria-label={t('chat.cameraSwitch')}
                    title={t('chat.cameraSwitch')}
                    onClick={switchCamera}
                  >
                    <SwitchCameraIcon />
                  </button>
                ) : (
                  // 占住右边的位置，快门留在正中间
                  <span className="camera-round" aria-hidden="true" />
                )}
              </div>
            </div>
            {/* 录着时模式藏起来但占着位置：快门不往下跳（和安卓 App 一样） */}
            {modes.length > 1 && !shownProblem && (
              <div className="camera-modes" role="radiogroup" aria-label={t('chat.cameraModes')}
                style={recording ? { visibility: 'hidden' } : undefined}>
                {modes.map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    className={mode === m ? 'is-on' : undefined}
                    onClick={() => chooseMode(m)}
                  >
                    {t(`chat.cameraMode.${m}`)}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Dialog>
  )
}

/**
 * 录好的视频：自己画的播放键和进度条（不用浏览器自带的那条，iPhone 上又小又挡画面）。
 * 点画面播放 / 暂停；#t=0.1 让 iPhone 不点播放也先画出第一帧（不然一片黑），和消息里的视频一样
 */
/**
 * 视频消息录好了：在圆里循环放（先静音，iPhone 不让没点过的视频带声音自己放），
 * 点一下从头带声音放，再点静音
 */
function RoundReview({ url }: { url: string }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLVideoElement>(null)
  const [muted, setMuted] = useState(true)
  const toggle = () => {
    const v = ref.current
    if (!v) return
    if (muted) v.currentTime = 0
    v.muted = !muted
    setMuted(!muted)
    void v.play().catch(() => undefined)
  }
  return (
    <button type="button" className="camera-frame camera-round-review" onClick={toggle}
      aria-label={muted ? t('chat.roundPlay') : t('chat.roundPause')}>
      <video ref={ref} className="camera-media" src={url} autoPlay loop muted playsInline aria-label={t('chat.cameraPreview')} />
      {muted && <span className="camera-round-muted" aria-hidden="true">{t('chat.cameraTapForSound')}</span>}
    </button>
  )
}

function ReviewVideo({ url }: { url: string }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const toggle = () => {
    const v = ref.current
    if (!v) return
    if (v.paused) void v.play().catch(() => undefined)
    else v.pause()
  }
  const known = (d: number) => (Number.isFinite(d) && d > 0 ? d : 0)
  return (
    <>
      <video
        ref={ref}
        className="camera-media"
        src={`${url}#t=0.1`}
        playsInline
        preload="auto"
        aria-label={t('chat.cameraPreview')}
        onClick={toggle}
        onLoadedMetadata={(e) => {
          fixInfiniteDuration(e.currentTarget)
          setDuration(known(e.currentTarget.duration))
        }}
        onDurationChange={(e) => setDuration(known(e.currentTarget.duration))}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      {!playing && (
        <button type="button" className="camera-play camera-glass" aria-label={t('chat.cameraPlay')} onClick={toggle}>
          <PlayIcon />
        </button>
      )}
      <div className="camera-scrub">
        <input
          type="range"
          min={0}
          max={duration || 1}
          step={0.01}
          value={Math.min(time, duration || 1)}
          aria-label={t('chat.cameraPosition')}
          style={{ '--played': `${duration ? (Math.min(time, duration) / duration) * 100 : 0}%` } as CSSProperties}
          onChange={(e) => {
            const v = ref.current
            if (v) v.currentTime = Number(e.target.value)
          }}
        />
        <span>{formatClock(time * 1000)} / {formatClock(duration * 1000)}</span>
      </div>
    </>
  )
}

/** 等换过来的摄像头有画面（有了尺寸、能画了）；最多等 SWITCH_WAIT_MS */
function hasPicture(video: HTMLVideoElement) {
  return new Promise<void>((resolve) => {
    const events = ['loadeddata', 'playing', 'resize'] as const
    const check = () => {
      if (!video.videoWidth || video.readyState < 2) return
      finish()
    }
    const finish = () => {
      window.clearTimeout(timer)
      events.forEach((e) => video.removeEventListener(e, check))
      resolve()
    }
    const timer = window.setTimeout(finish, SWITCH_WAIT_MS)
    events.forEach((e) => video.addEventListener(e, check))
    check()
  })
}

/** 把 video 现在这一帧按「铺满、居中裁」画满 canvas（canvas 和它的框一样比例，不靠 object-fit） */
function drawCover(canvas: HTMLCanvasElement, video: HTMLVideoElement) {
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  const vw = video.videoWidth
  const vh = video.videoHeight
  if (!w || !h || !vw || !vh) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const cw = Math.round(w * dpr)
  const ch = Math.round(h * dpr)
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw
    canvas.height = ch
  }
  const k = Math.max(cw / vw, ch / vh)
  const sw = cw / k
  const sh = ch / k
  canvas.getContext('2d')?.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, cw, ch)
}

/**
 * 换过来的摄像头先由页面自己画：每一帧画到盖着的 canvas 上，
 * 画够 HANDOFF_MS、尺寸 STEADY_MS 里没再变，才交回给 video（最多 SWITCH_WAIT_MS）
 */
function paintOver(video: HTMLVideoElement, canvas: HTMLCanvasElement, alive: () => boolean) {
  return new Promise<void>((resolve) => {
    const start = performance.now()
    let changed = start
    let done = false
    const onResize = () => {
      changed = performance.now()
    }
    const finish = () => {
      if (done) return
      done = true
      window.clearTimeout(timer)
      video.removeEventListener('resize', onResize)
      resolve()
    }
    // 页面在后台时 requestAnimationFrame 不跑：到点照样交回
    const timer = window.setTimeout(finish, SWITCH_WAIT_MS)
    const next = (cb: () => void) => {
      if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(cb)
      else window.setTimeout(cb, 16)
    }
    const tick = () => {
      if (done) return
      if (!alive()) return finish()
      drawCover(canvas, video)
      const now = performance.now()
      if (now - start >= HANDOFF_MS && now - changed >= STEADY_MS) return finish()
      next(tick)
    }
    video.addEventListener('resize', onResize)
    tick()
  })
}
