import { useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { playUrl, thumbnailUrl } from '../api/files'
import type { Attachment } from '../api/types'
import { startAttachmentDrag } from './dragAttachment'
import { useNativeInfo } from '../native/nativeInfo'
import { MaximizeIcon, PlayIcon } from '../ui/icons'
import { fixInfiniteDuration } from './videoDuration'
import { formatClock } from './voice'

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

/** 整屏看图里的视频能被外面控制：点了画面（进度条以外的地方） */
export type ViewerVideoHandle = { tapScreen: () => void }

/**
 * 整屏看图里的一段视频：自己画的大播放键和进度条（浏览器自带的那条在手机上又小又挡画面，也会抢走左右滑动）。
 * 不是当前这一个（翻走了）就停下；autoPlay 只在点视频打开看图的那一下用（那是用户自己点的，可以带声音）
 */
export function ViewerVideo({ attachment: a, src = playUrl(a.id), current, autoPlay, handle }: {
  attachment: Attachment
  /** 视频的地址；默认是服务器上的播放版（还没发的视频用本地预览） */
  src?: string
  current: boolean
  autoPlay: boolean
  handle?: Ref<ViewerVideoHandle>
}) {
  const { t } = useTranslation()
  // 浏览器里都能全屏；App 里要外壳接得住（0.12.0 起），旧外壳按了没反应就不显示
  const shell = useNativeInfo()
  const canFullscreen = shell === null || !!shell?.videoFullscreen
  const ref = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  // 进度条（像 WhatsApp）：播放时 3 秒没动它就藏起来；点画面（视频上、旁边黑的地方都算）就藏 / 出来，不暂停，
  // 只有进度条上的暂停键才暂停。poke 每次加一，重新数 3 秒
  const [shown, setShown] = useState(true)
  const [poke, setPoke] = useState(0)
  const keep = () => {
    setShown(true)
    setPoke((n) => n + 1)
  }
  useEffect(() => {
    if (!playing || !shown) return
    const timer = window.setTimeout(() => setShown(false), BAR_IDLE_MS)
    return () => window.clearTimeout(timer)
  }, [playing, shown, poke])
  const toggle = () => {
    const v = ref.current
    if (!v) return
    keep()
    if (v.paused) void Promise.resolve(v.play()).catch(() => undefined)
    else v.pause()
  }
  // 点画面：进度条在就藏起来，藏着就叫出来
  useImperativeHandle(handle, () => ({
    tapScreen: () => {
      setShown((on) => !on)
      setPoke((n) => n + 1)
    },
  }), [])
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (!current) {
      v.pause()
      if (document.fullscreenElement === v) void document.exitFullscreen?.().catch(() => undefined)
    } else if (autoPlay) void Promise.resolve(v.play()).catch(() => undefined)
  }, [current, autoPlay])
  return (
    <>
      <video
        ref={ref}
        className="viewer-video"
        src={`${src}#t=0.1`}
        playsInline
        preload="metadata"
        aria-label={current ? t('chat.video', { name: a.fileName }) : undefined}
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
      {current && !playing && shown && (
        <button type="button" className="viewer-play camera-glass" aria-label={t('chat.cameraPlay')} onClick={toggle}>
          <PlayIcon />
        </button>
      )}
      {current && (
        <div className={`viewer-scrub${shown ? '' : ' is-hidden'}`} onPointerDown={keep}>
          <button type="button" className="viewer-scrub-toggle" aria-label={playing ? t('chat.videoPause') : t('chat.cameraPlay')}
            onClick={toggle}>
            {playing ? <PauseGlyph /> : <PlayIcon />}
          </button>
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
              if (v) v.currentTime = Number(e.target.value)
            }}
          />
          <span>{formatClock(time * 1000)} / {formatClock(duration * 1000)}</span>
          {canFullscreen && (
            <button type="button" className="viewer-scrub-toggle" aria-label={t('chat.videoFullscreen')} title={t('chat.videoFullscreen')}
              onClick={() => {
                keep()
                if (ref.current) enterFullscreen(ref.current)
              }}>
              <MaximizeIcon />
            </button>
          )}
        </div>
      )}
    </>
  )
}

type FullscreenVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void }
type LockableOrientation = ScreenOrientation & { lock?: (o: string) => Promise<void> }

/**
 * 视频全屏（像别的 App 进度条右边那个键）：把 video 本身放满屏，浏览器在全屏里会给它自己的控制条，按 Esc、返回键退出；
 * 横拍的视频在手机上顺便转成横屏（浏览器不让转就算了）。iPhone 的网页不能让元素全屏，用系统的播放器
 */
function enterFullscreen(video: HTMLVideoElement) {
  const v = video as FullscreenVideo
  const native = () => v.webkitEnterFullscreen?.()
  if (!v.requestFullscreen || document.fullscreenEnabled === false) return native()
  v.requestFullscreen()
    .then(() => {
      if (v.videoWidth <= v.videoHeight) return
      const orientation = screen.orientation as LockableOrientation | undefined
      void orientation?.lock?.('landscape')?.catch(() => undefined)
      // 退出全屏时放开方向，回到跟着手机转
      const off = () => {
        if (document.fullscreenElement) return
        document.removeEventListener('fullscreenchange', off)
        orientation?.unlock?.()
      }
      document.addEventListener('fullscreenchange', off)
    })
    .catch(native)
}

/** 播放时进度条没人碰多久藏起来 */
const BAR_IDLE_MS = 3000

const PauseGlyph = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
    <rect x="6" y="5" width="4" height="14" rx="1" />
    <rect x="14" y="5" width="4" height="14" rx="1" />
  </svg>
)
