import { useCallback, useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { playUrl, thumbnailUrl } from '../api/files'
import type { Attachment } from '../api/types'
import { startAttachmentDrag } from './dragAttachment'
import { useNativeInfo } from '../native/nativeInfo'
import { MaximizeIcon, PlayIcon, SpeakerIcon } from '../ui/icons'
import { useVideoScrub } from './useVideoScrub'
import { fixInfiniteDuration } from './videoDuration'
import { shouldFill } from './videoFill'
import { formatClock } from './voice'
import { BIG_SEEK, DOUBLE_TAP, saveVolume, savedVolume, type VideoControls } from './viewerVideoControls'

const known = (d: number) => (Number.isFinite(d) && d > 0 ? d : 0)

/**
 * 消息里的视频：第一帧当封面（#t=0.1 让 iPhone 也先画出来），中间一个播放键，右下角时长。
 * 点了打开整屏的看图（和图片一起左右翻，像相册）。只先拿开头一点数据（preload=metadata）。
 * src：自己刚发的视频在本机的地址（blob:），有就用它画第一帧；第一次画的时候定下来，之后本机地址释放了也不换（换了会重新加载、黑一下）。
 * uploading：还在上传时盖在上面的进度（这时没有播放键，点不开）
 * tile：放在相册的一格里，铺满格子、裁掉多出来的（竖拍的不会两边一大块黑）
 * 服务器截了封面（thumbnail）、又不是本机刚发的：直接显示封面图和服务器量的时长，不开 video，
 * 一条消息十个视频也不用去服务器读十次开头。老视频没有封面，照旧用 video 画第一帧
 */
export function VideoPlayer({ attachment: a, src, onOpen, uploading, tile = false }: {
  attachment: Attachment
  src?: string
  onOpen: () => void
  uploading?: ReactNode
  tile?: boolean
}) {
  const { t } = useTranslation()
  const [duration, setDuration] = useState(0)
  const [shown] = useState(() => src ?? playUrl(a.id))
  const poster = a.thumbnail && src === undefined && shown === playUrl(a.id)
  const seconds = poster ? (a.videoMs ?? 0) / 1000 : duration
  // 画面的宽高比：服务器量过就先用它，没量过（老视频、自己刚发的）等读到开头再定。
  // 定下来以后单个视频的框和画面一样大，竖拍的不再左右一大块黑；读到之前先按原来的 360 宽占位
  const [ratio, setRatio] = useState(() => (a.width && a.height ? a.width / a.height : 0))
  const sized = !tile && !poster && ratio > 0
  return (
    <button type="button" className={`attachment-video-open${tile ? ' is-tile' : ''}`}
      aria-label={t('chat.openVideo', { name: a.fileName })}
      aria-disabled={uploading ? true : undefined}
      // 拖到输入框是这个视频本身，不是封面图（还没播的 <video> 自己拖不起来，所以整个按钮可拖）
      draggable={!uploading}
      onDragStart={uploading ? undefined : (e) => startAttachmentDrag(e, a)}
      onClick={(e) => {
        e.stopPropagation()
        onOpen()
      }}>
      {poster ? (
        // width / height 是视频画面的尺寸：图片加载前就占好位置，单个视频按原比例显示，不留黑边
        <img className="attachment-video is-poster" src={thumbnailUrl(a.id)} alt="" loading="lazy" decoding="async"
          width={a.width ?? undefined} height={a.height ?? undefined} />
      ) : (
        <video
          className={`attachment-video${sized ? ' is-sized' : ''}`}
          style={sized ? ({ '--ar': ratio } as CSSProperties) : undefined}
          src={`${src ?? shown}#t=0.1`}
          muted
          playsInline
          preload="metadata"
          tabIndex={-1}
          aria-hidden="true"
          onLoadedMetadata={(e) => {
            const v = e.currentTarget
            fixInfiniteDuration(v)
            setDuration(known(v.duration))
            // videoWidth / videoHeight 已经按手机拍的方向转过
            if (v.videoWidth > 0 && v.videoHeight > 0) setRatio(v.videoWidth / v.videoHeight)
          }}
          onDurationChange={(e) => setDuration(known(e.currentTarget.duration))}
        />
      )}
      {uploading ?? (
        <span className="attachment-video-play" aria-hidden="true">
          <PlayIcon />
        </span>
      )}
      {seconds > 0 && <span className="attachment-video-time" aria-hidden="true">{formatClock(seconds * 1000)}</span>}
    </button>
  )
}

/** 整屏看图里的视频能被外面控制：双击画面中间，铺满 / 完整换一下 */
export type ViewerVideoHandle = { toggleFill: () => void }

/** 快进、倒退、调音量时画面上闪一下的提示；n 每次加一，动画重新来 */
type Flash = { kind: 'back' | 'forward' | 'volume'; value: number; n: number }
/** 提示停多久；这段时间里接着按同一个方向，秒数累加（10 → 20 → 30，像 YouTube） */
const FLASH_MS = 800

/** 倍速：点一下换下一档，像 WhatsApp 的 1× → 1.5× → 2× */
const RATES = [1, 1.5, 2]

type PipVideo = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (mode: string) => boolean
  webkitSetPresentationMode?: (mode: string) => void
  webkitPresentationMode?: string
}

/** 能不能画中画：电脑上的浏览器、iPhone 的 Safari 能；安卓 App 的 WebView 不能，就不显示这个键 */
function canPip(): boolean {
  if (typeof document === 'undefined') return false
  if (document.pictureInPictureEnabled) return true
  const probe = (typeof HTMLVideoElement !== 'undefined' ? HTMLVideoElement.prototype : null) as PipVideo | null
  return !!probe?.webkitSupportsPresentationMode
}

function togglePip(video: HTMLVideoElement) {
  const v = video as PipVideo
  if (document.pictureInPictureElement === v) return void document.exitPictureInPicture?.().catch(() => undefined)
  if (v.requestPictureInPicture) return void v.requestPictureInPicture().catch(() => undefined)
  v.webkitSetPresentationMode?.(v.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture')
}

/**
 * 整屏看图、「文件」页预览（DriveVideo）里的一段视频：自己画的进度条（浏览器自带的那条在手机上又小又挡画面，也会抢走左右滑动）。
 * 电脑、待发的视频：下面一条玻璃条，播放键、倒退 / 快进 10 秒、已播时间、进度、剩余时间（-1:57）、倍速、画中画、静音和音量条、全屏；
 * 播着 3 秒没碰就藏起来，鼠标一动就出来。
 * immersive（手机上看消息里的视频，像 FB Reels / YouTube Shorts）：画面和屏幕比例接近就铺满（见 videoFill），
 * 最下面贴边一条细进度条（上面一行小字 0:25 / 0:34），暂停时、有鼠标在动时显示；横拍的竖着看时画面正下方一个「全屏」；
 * 倍速、静音、画中画在顶栏 ⋯ 和右边一列里（经 onState 交给看图）。
 * 点画面马上暂停 / 接着放（外面用 useVideoTaps 接），暂停时中间是「倒退 10 秒、播放、快进 10 秒」（见 CenterControls）。
 * 双击左边倒退、右边快进 10 秒，手机上双击中间铺满 / 完整换一下。电脑上的快捷键照 YouTube（见 videoShortcut）。
 * 不是当前这一个（翻走了）就停下；autoPlay 只在点视频打开看图的那一下用（那是用户自己点的，可以带声音）
 */
export function ViewerVideo({ attachment: a, src = playUrl(a.id), poster = a.thumbnail ? thumbnailUrl(a.id) : undefined, current, autoPlay, handle, immersive = false, onState }: {
  attachment: Pick<Attachment, 'id' | 'fileName' | 'thumbnail' | 'width' | 'height' | 'videoMs'>
  /** 视频的地址；默认是服务器上的播放版（还没发的视频用本地预览） */
  src?: string
  /** 封面图；默认是聊天附件的缩略图（网盘的文件给自己的地址） */
  poster?: string
  current: boolean
  autoPlay: boolean
  handle?: Ref<ViewerVideoHandle>
  immersive?: boolean
  /** 当前这一个的播放状态（翻走、关掉时给 null） */
  onState?: (s: VideoControls | null) => void
}) {
  const { t } = useTranslation()
  // 浏览器里都能全屏；App 里要外壳接得住（0.12.0 起），旧外壳按了没反应就不显示
  const shell = useNativeInfo()
  const canFullscreen = shell === null || !!shell?.videoFullscreen
  const [pip] = useState(canPip)
  const ref = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  // 放过了：暂停时才给倒退、快进（还没开始放的只有播放键）
  const [started, setStarted] = useState(false)
  const [time, setTime] = useState(0)
  // 服务器量过时长的先用它，不用等视频读到开头
  const [duration, setDuration] = useState(() => known((a.videoMs ?? 0) / 1000))
  const [rate, setRate] = useState(1)
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(savedVolume)
  const [flash, setFlash] = useState<Flash | null>(null)
  // 手机上铺满整屏（immersive 才有）：画面和屏幕比例接近时自动铺满（见 videoFill），双击自己换（fillPick）；
  // 手机一转（屏幕横竖变了）就不再按自己选的，重新按比例定
  const [ratio, setRatio] = useState(0)
  const [box, setBox] = useState(0)
  const [fillPick, setFillPick] = useState<{ fill: boolean; upright: boolean } | null>(null)
  const upright = box > 0 && box < 1
  const fill = immersive && (fillPick?.upright === upright ? fillPick.fill : shouldFill(ratio, box))
  useEffect(() => {
    const v = ref.current
    if (!immersive || !v || typeof ResizeObserver === 'undefined') return
    const measure = () => setBox(v.clientHeight > 0 ? v.clientWidth / v.clientHeight : 0)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(v)
    return () => watch.disconnect()
  }, [immersive])
  // 控制条：播放时 3 秒没动就藏起来（手机上顶栏、右边一列、细进度条、全屏键一起藏，见看图的 is-bare）。
  // 暂停时一直在；播着时鼠标动一下就出来，手机上点一下（就是暂停）出来。
  // 正在打回复、开着表情面板或 ⋯ 菜单时不藏，接着数。poke 每次加一，重新数 3 秒
  const [shown, setShown] = useState(true)
  const [poke, setPoke] = useState(0)
  const keep = useCallback(() => {
    setShown(true)
    setPoke((n) => n + 1)
  }, [])
  // 拖进度条：按着时控制条不藏，暂停、继续播都不闪出中间的大播放键
  const resumed = useRef(false)
  const { scrubbing, active: isScrubbing, seeked, handlers: scrubHandlers } = useVideoScrub({
    getVideo: () => ref.current, duration, thumb: immersive ? 12 : 14, enabled: current, show: setTime, onStart: keep,
    onEnd: (on) => {
      resumed.current = on
      setPlaying(on)
      keep()
    },
  })
  useEffect(() => {
    if (!playing || !shown || scrubbing) return
    const timer = window.setTimeout(() => {
      if (busyInViewer()) setPoke((n) => n + 1)
      else setShown(false)
    }, BAR_IDLE_MS)
    return () => window.clearTimeout(timer)
  }, [playing, shown, poke, scrubbing])
  const toggle = useCallback(() => {
    const v = ref.current
    if (!v) return
    keep()
    if (v.paused) void Promise.resolve(v.play()).catch(() => undefined)
    else v.pause()
  }, [keep])
  const nextRate = useCallback(() => {
    setRate((r) => {
      const next = RATES[(RATES.indexOf(r) + 1) % RATES.length]
      if (ref.current) ref.current.playbackRate = next
      return next
    })
  }, [])
  const rateBy = useCallback((step: 1 | -1) => {
    keep()
    setRate((r) => {
      const next = RATES[Math.min(RATES.length - 1, Math.max(0, RATES.indexOf(r) + step))]
      if (ref.current) ref.current.playbackRate = next
      return next
    })
  }, [keep])
  // 开始拖音量条时有多大声：一路拖到没声音，取消静音、下一段视频都回到这个音量，不是拖到最后剩的那一点点
  const loud = useRef(volume)
  const changeVolume = useCallback((to: number) => {
    const v = ref.current
    if (!v) return
    keep()
    const next = Math.round(Math.min(1, Math.max(0, to)) * 100) / 100
    v.volume = next
    if (next > 0) v.muted = false
    setVolume(next)
    setMuted(next === 0 || v.muted)
    saveVolume(next > 0 ? next : loud.current)
  }, [keep])
  const toggleMute = useCallback(() => {
    const v = ref.current
    if (!v) return
    if (v.volume === 0) {
      v.volume = savedVolume()
      v.muted = false
    } else v.muted = !v.muted
  }, [])
  const volumeBy = useCallback((delta: number) => {
    const v = ref.current
    if (!v) return
    // 静音时按「大声」：从原来的音量恢复，不再往上加；按「小声」照旧静着
    if (v.muted && delta < 0) return keep()
    if (v.volume > 0) loud.current = v.volume
    changeVolume(v.muted ? v.volume || savedVolume() : v.volume + delta)
    setFlash((f) => ({ kind: 'volume', value: Math.round(v.volume * 100), n: (f?.n ?? 0) + 1 }))
  }, [changeVolume, keep])
  const seekTo = useCallback((part: number) => {
    const v = ref.current
    const total = v ? known(v.duration) : 0
    if (!v || !total) return
    keep()
    v.currentTime = total * part
    setTime(v.currentTime)
  }, [keep])
  // quiet：不闪提示（按的是画面中间的倒退、快进键，提示会正好叠在键上）
  const seekBy = useCallback((seconds: number, quiet = false) => {
    const v = ref.current
    const total = v ? known(v.duration) : 0
    if (!v || !total) return
    keep()
    v.currentTime = Math.min(total, Math.max(0, v.currentTime + seconds))
    setTime(v.currentTime)
    if (quiet) return
    const kind = seconds < 0 ? 'back' : 'forward'
    setFlash((f) => ({ kind, value: Math.abs(seconds) + (f?.kind === kind ? f.value : 0), n: (f?.n ?? 0) + 1 }))
  }, [keep])
  useEffect(() => {
    if (!flash) return
    const timer = window.setTimeout(() => setFlash(null), FLASH_MS)
    return () => window.clearTimeout(timer)
  }, [flash])
  const fullscreen = useCallback(() => {
    const v = ref.current
    if (!v) return
    // 已经全屏（按 F）：退出来
    if (document.fullscreenElement === v) void document.exitFullscreen?.().catch(() => undefined)
    else enterFullscreen(v)
  }, [])
  // 手机转横、看的是横拍的视频：自动全屏（像 YouTube），转回竖着自动退出。浏览器允许在「用户转了手机」那一下请求全屏
  // （screen.orientation 的 change 事件里）。不锁方向，好让转回来时退得出去。iPhone 的网页不让全屏（Safari 只认用户点的那一下）：
  // 横过来时马上把按钮都藏起来，只剩视频铺满屏幕，看起来就是全屏；点一下画面（暂停）按钮再出来
  const turnedFull = useRef(false)
  useEffect(() => {
    if (!immersive || !current || !canFullscreen) return
    const onTurn = () => {
      const v = ref.current
      if (!v) return
      const type = screen.orientation?.type
      const sideways = type ? type.startsWith('landscape') : Math.abs(Number((window as { orientation?: number }).orientation ?? 0)) === 90
      if (sideways) {
        const r = v.videoHeight > 0 ? v.videoWidth / v.videoHeight : a.width && a.height ? a.width / a.height : 0
        if (r <= 1 || document.fullscreenElement || busyInViewer()) return
        setShown(false)
        turnedFull.current = true
        enterFullscreen(v, true, false)
      } else if (turnedFull.current) {
        turnedFull.current = false
        if (document.fullscreenElement === v) void document.exitFullscreen?.().catch(() => undefined)
      }
    }
    // 浏览器只在 screen.orientation 的 change 事件里放行全屏（window 的 orientationchange 不算）；老的 iPhone 没有 screen.orientation
    const target: EventTarget = screen.orientation ?? window
    const name = screen.orientation ? 'change' : 'orientationchange'
    target.addEventListener(name, onTurn)
    return () => target.removeEventListener(name, onTurn)
  }, [immersive, current, canFullscreen, a.width, a.height])
  const pipNow = useCallback(() => {
    if (ref.current) togglePip(ref.current)
  }, [])
  useImperativeHandle(handle, () => ({ toggleFill: () => setFillPick({ fill: !fill, upright }) }), [fill, upright])
  // 鼠标在画面上动了：控制条出来（点画面是暂停，不能靠点来叫它）。画面自己变了、鼠标没动时浏览器也会报一次，位置一样的不算
  useEffect(() => {
    const box = ref.current?.parentElement
    if (!current || !box) return
    let last: { x: number; y: number } | null = null
    let kept = 0
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      const still = !last || (last.x === e.clientX && last.y === e.clientY)
      last = { x: e.clientX, y: e.clientY }
      if (still || e.timeStamp - kept < 200) return
      kept = e.timeStamp
      keep()
    }
    box.addEventListener('pointermove', onMove)
    return () => box.removeEventListener('pointermove', onMove)
  }, [current, keep])
  useEffect(() => {
    if (!current) return
    onState?.({
      playing, shown, toggle, keep, rate, nextRate, muted, toggleMute, seekBy, seekTo, volumeBy, rateBy,
      fullscreen: canFullscreen ? fullscreen : undefined,
      pip: pip ? pipNow : undefined,
    })
  }, [current, onState, playing, shown, toggle, keep, rate, nextRate, muted, toggleMute, seekBy, seekTo, volumeBy, rateBy,
    canFullscreen, fullscreen, pip, pipNow])
  useEffect(() => () => onState?.(null), [onState])
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (!current) {
      v.pause()
      if (document.fullscreenElement === v) void document.exitFullscreen?.().catch(() => undefined)
      return
    }
    // 音量照上次调的（翻到这一个时再读：可能在别的视频上刚调过）
    v.volume = savedVolume()
    if (autoPlay) {
      void Promise.resolve(v.play()).catch(() => undefined)
    }
  }, [current, autoPlay])
  const left = Math.max(0, duration - time)
  // 手指、鼠标由外面这一层接（useVideoScrub），里面的 input 只管画、键盘和读屏
  const position = (
    <div className={`viewer-seek${scrubbing ? ' is-scrubbing' : ''}`} {...scrubHandlers}>
      <input
        type="range"
        min={0}
        max={duration || 1}
        step={0.01}
        value={Math.min(time, duration || 1)}
        aria-label={t('chat.cameraPosition')}
        style={{ '--played': `${duration ? (Math.min(time, duration) / duration) * 100 : 0}%` } as CSSProperties}
        onChange={(e) => {
          keep()
          const v = ref.current
          if (!v) return
          v.currentTime = Number(e.target.value)
          setTime(Number(e.target.value))
        }}
      />
    </div>
  )
  const volumeBar = (
    <input
      type="range"
      className="viewer-volume"
      min={0}
      max={1}
      step={0.01}
      value={muted ? 0 : volume}
      aria-label={t('chat.videoVolume')}
      aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`}
      title={t('chat.videoVolume')}
      style={{ '--played': `${(muted ? 0 : volume) * 100}%` } as CSSProperties}
      onPointerDown={() => {
        if (volume > 0) loud.current = volume
      }}
      // 松手后焦点还给看图：不然左右键一直是调音量，不是快进、倒退
      onPointerUp={(e) => e.currentTarget.closest('dialog')?.focus()}
      onChange={(e) => changeVolume(Number(e.target.value))}
    />
  )
  return (
    <>
      <video
        ref={ref}
        className={`viewer-video${fill ? ' is-fill' : ''}`}
        // 封面：服务器截的那一帧，点开就有画面；没有封面时给一张透明的，不然安卓会画一个拉大的灰色播放键
        poster={poster ?? BLANK_POSTER}
        // 有封面就从头放，不先跳到 0.1 秒（那是给没有封面的画第一帧用的）：少跳一次，iPhone 上早点出画面
        src={a.thumbnail ? src : `${src}#t=0.1`}
        playsInline
        // 前后两个有封面的先不下载，翻到了再读：不然三个视频一起抢网速，正在看的这个半天出不来
        preload={current || !a.thumbnail ? 'metadata' : 'none'}
        aria-label={current ? t('chat.video', { name: a.fileName }) : undefined}
        onLoadedMetadata={(e) => {
          fixInfiniteDuration(e.currentTarget)
          setDuration(known(e.currentTarget.duration))
          // videoWidth / videoHeight 已经按拍的方向转过
          if (e.currentTarget.videoHeight > 0) {
            setRatio(e.currentTarget.videoWidth / e.currentTarget.videoHeight)
          }
          // 换了地址浏览器会把倍速还原：照着现在选的再设一次
          e.currentTarget.playbackRate = rate
        }}
        onDurationChange={(e) => setDuration(known(e.currentTarget.duration))}
        onTimeUpdate={(e) => {
          if (!isScrubbing()) setTime(e.currentTarget.currentTime)
        }}
        onSeeked={seeked}
        // 全屏时用浏览器自带的音量条调的也记下来
        onVolumeChange={(e) => {
          const v = e.currentTarget
          setMuted(v.muted || v.volume === 0)
          setVolume(v.volume)
          if (current && v.volume > 0) saveVolume(v.volume)
        }}
        onPlay={() => {
          setPlaying(true)
          setStarted(true)
          // 拖完进度条接着放：控制条留着，过 3 秒再藏
          if (resumed.current) {
            resumed.current = false
            return
          }
          // 手机上一开始播就只剩画面（像 YouTube）：顶栏、右边一列、进度条都收起来，点一下画面（暂停）再出来
          if (immersive && !busyInViewer()) setShown(false)
        }}
        // 停下（自己暂停、放完）：控制条出来、不再藏
        onPause={() => {
          // 拖进度条时停的，或者已经松手接着放了
          if (isScrubbing() || resumed.current) return
          setPlaying(false)
          keep()
        }}
        onEnded={() => setPlaying(false)}
      />
      {current && flash && (
        <div key={flash.n} className={`viewer-flash is-${flash.kind}`} aria-hidden="true">
          {flash.kind === 'volume' ? (flash.value === 0 ? <MutedGlyph /> : <SpeakerIcon />) : <SeekGlyph plain back={flash.kind === 'back'} />}
          {flash.kind === 'volume' ? `${flash.value}%` : t('chat.videoSeconds', { n: flash.value })}
        </div>
      )}
      {current && !playing && shown && <CenterControls seeks={started} reel={immersive} toggle={toggle}
        seekBy={(seconds) => seekBy(seconds, true)} />}
      {/* 横拍的竖着看（没铺满，上下有黑边）：画面正下方一个「全屏」，点了转成横屏看（像 YouTube） */}
      {current && immersive && shown && canFullscreen && ratio > 1 && !fill && upright && (
        <button type="button" className="viewer-reel-full" style={{ '--ar': ratio } as CSSProperties} onClick={fullscreen}>
          <MaximizeIcon />
          {t('chat.videoFullscreen')}
        </button>
      )}
      {current && immersive && (
        <div className={`viewer-reel-progress${shown ? '' : ' is-hidden'}`} onPointerDown={keep}>
          <div className="viewer-reel-row">
            <span className="viewer-reel-time">{formatClock(time * 1000)} / {formatClock(duration * 1000)}</span>
            {/* 电脑上窗口拉窄也是这个样子：有鼠标的照样给音量条（手机用机身的音量键，样式里藏起来） */}
            {volumeBar}
          </div>
          {position}
        </div>
      )}
      {current && !immersive && (
        <div className={`viewer-scrub${shown ? '' : ' is-hidden'}`} onPointerDown={keep}>
          <button type="button" className="viewer-scrub-toggle" aria-label={playing ? t('chat.videoPause') : t('chat.cameraPlay')}
            title={`${playing ? t('chat.videoPause') : t('chat.cameraPlay')} (K)`} onClick={toggle}>
            {playing ? <PauseGlyph /> : <PlayIcon />}
          </button>
          <button type="button" className="viewer-scrub-toggle is-seek" aria-label={t('chat.videoBack', { n: BIG_SEEK })}
            title={`${t('chat.videoBack', { n: BIG_SEEK })} (J)`} onClick={() => seekBy(-BIG_SEEK)}>
            <SeekGlyph back />
          </button>
          <button type="button" className="viewer-scrub-toggle is-seek" aria-label={t('chat.videoForward', { n: BIG_SEEK })}
            title={`${t('chat.videoForward', { n: BIG_SEEK })} (L)`} onClick={() => seekBy(BIG_SEEK)}>
            <SeekGlyph />
          </button>
          <span className="viewer-scrub-time">{formatClock(time * 1000)}</span>
          {position}
          <span className="viewer-scrub-time">-{formatClock(left * 1000)}</span>
          <button type="button" className="viewer-scrub-toggle is-rate" aria-label={t('chat.videoSpeed', { rate })}
            title={t('chat.videoSpeed', { rate })} onClick={nextRate}>
            {rate}×
          </button>
          {pip && (
            <button type="button" className="viewer-scrub-toggle is-pip" aria-label={t('chat.videoPip')} title={t('chat.videoPip')} onClick={pipNow}>
              <PipGlyph />
            </button>
          )}
          <button type="button" className="viewer-scrub-toggle" aria-pressed={muted}
            aria-label={muted ? t('chat.videoUnmute') : t('chat.videoMute')} title={`${muted ? t('chat.videoUnmute') : t('chat.videoMute')} (M)`}
            onClick={toggleMute}>
            {muted ? <MutedGlyph /> : <SpeakerIcon />}
          </button>
          {volumeBar}
          {canFullscreen && (
            <button type="button" className="viewer-scrub-toggle" aria-label={t('chat.videoFullscreen')}
              title={`${t('chat.videoFullscreen')} (F)`}
              onClick={fullscreen}>
              <MaximizeIcon />
            </button>
          )}
        </div>
      )}
    </>
  )
}

/**
 * 暂停时画面中间：倒退 10 秒、播放、快进 10 秒（像 FB Reels）。电脑上控制条里已经有倒退、快进，中间只放播放键（样式里定）。
 * 刚出来的 300 毫秒里点不到：双击的第二下还算点画面，不会按到刚冒出来的键
 */
function CenterControls({ seeks, reel, toggle, seekBy }: {
  seeks: boolean
  reel: boolean
  toggle: () => void
  seekBy: (seconds: number) => void
}) {
  const { t } = useTranslation()
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), DOUBLE_TAP)
    return () => window.clearTimeout(timer)
  }, [])
  return (
    <div className={`viewer-center${reel ? ' is-reel' : ''}${ready ? ' is-ready' : ''}`}>
      {seeks && (
        <button type="button" className="viewer-center-seek camera-glass" aria-label={t('chat.videoBack', { n: BIG_SEEK })}
          onClick={() => seekBy(-BIG_SEEK)}>
          <SeekGlyph back />
        </button>
      )}
      <button type="button" className="viewer-play camera-glass" aria-label={t('chat.cameraPlay')} onClick={(e) => {
        // 这个键马上就没了：焦点还给看图，快捷键才接着管用
        e.currentTarget.closest('dialog')?.focus()
        toggle()
      }}>
        <PlayIcon />
      </button>
      {seeks && (
        <button type="button" className="viewer-center-seek camera-glass" aria-label={t('chat.videoForward', { n: BIG_SEEK })}
          onClick={() => seekBy(BIG_SEEK)}>
          <SeekGlyph />
        </button>
      )}
    </div>
  )
}

type FullscreenVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void }
type LockableOrientation = ScreenOrientation & { lock?: (o: string) => Promise<void> }

/**
 * 视频全屏（像别的 App 进度条右边那个键）：把 video 本身放满屏，浏览器在全屏里会给它自己的控制条，按 Esc、返回键退出；
 * 横拍的视频在手机上顺便转成横屏（浏览器不让转就算了）。iPhone 的网页不能让元素全屏，用系统的播放器
 */
/** 全屏看；横拍的再锁成横屏。landscape：已经知道是横拍的（画面大小还没读到时由外面说）；
 * lock 为 false：手机已经转横了才全屏的，不锁方向，转回竖着时好退出 */
function enterFullscreen(video: HTMLVideoElement, landscape?: boolean, lock = true) {
  const v = video as FullscreenVideo
  const native = () => {
    // iPhone：自带的播放器；不是用户刚点的会被拒，那就算了，照常在看图里看
    try {
      v.webkitEnterFullscreen?.()
    } catch {
      // 不让全屏
    }
  }
  // iPhone：Safari 有 requestFullscreen，但不让元素全屏，会拒掉；等它拒了再开系统播放器已经晚了（Safari 只认点按当下
  // 同步打开的），系统播放器打不开。所以不让全屏、又有系统播放器时，直接在点的这一下打开它
  if (!v.requestFullscreen || (v.webkitEnterFullscreen && !document.fullscreenEnabled)) return native()
  v.requestFullscreen()
    .then(() => {
      // 全屏时打开视频自带的控制条（播放、进度、退出全屏键）：我们自己的按钮在全屏里看不到，不然只能按手机的返回键出来
      v.controls = true
      const turn = lock && (landscape ?? v.videoWidth > v.videoHeight)
      const orientation = screen.orientation as LockableOrientation | undefined
      if (turn) void orientation?.lock?.('landscape')?.catch(() => undefined)
      // 退出全屏时收起自带控制条、放开方向，回到跟着手机转
      const off = () => {
        if (document.fullscreenElement) return
        document.removeEventListener('fullscreenchange', off)
        v.controls = false
        if (turn) orientation?.unlock?.()
      }
      document.addEventListener('fullscreenchange', off)
    })
    .catch(native)
}

/** 一像素透明 GIF：没有封面的视频用，盖掉安卓 WebView 自带的灰色播放键 */
const BLANK_POSTER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

/** 正在看图里做别的（打回复、开着表情面板、⋯ 菜单这类弹出层）：控制条先别藏 */
function busyInViewer(): boolean {
  const active = document.activeElement
  if (active?.closest('.viewer') && active.matches('input, textarea')) return true
  return !!document.querySelector('.viewer-emoji, dialog.sheet[open]')
}

/** 播放时进度条没人碰多久藏起来 */
const BAR_IDLE_MS = 3000

export const PauseGlyph = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
    <rect x="6" y="5" width="4" height="14" rx="1" />
    <rect x="14" y="5" width="4" height="14" rx="1" />
  </svg>
)

/** 倒退（逆时针）、快进（顺时针）：带箭头的圈，中间写 10；plain 不写（旁边已经写了几秒）*/
const SeekGlyph = ({ back = false, plain = false }: { back?: boolean; plain?: boolean }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true">
    <g transform={back ? undefined : 'matrix(-1 0 0 1 24 0)'}>
      <path d="M3.5 13a8.5 8.5 0 1 0 2.9-6.4L3.5 9.2" />
      <path d="M3.5 4.2v5h5" />
    </g>
    {!plain && <text x="12.2" y="16.2" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="currentColor" stroke="none">10</text>}
  </svg>
)

/** 画中画：大框里一个小框 */
export const PipGlyph = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="4" width="20" height="16" rx="2" />
    <rect x="12" y="12" width="7" height="5" rx="1" fill="currentColor" />
  </svg>
)

/** 静音了：喇叭加一个叉 */
export const MutedGlyph = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true">
    <path d="M11 5 6 9H2v6h4l5 4V5z" />
    <path d="m16 9 6 6M22 9l-6 6" />
  </svg>
)
