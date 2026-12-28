import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { VideoEdit } from '../api/files'
import {
  RATIOS, dragCrop, drawCrop, fitRatio, flipView, rectFromView, rectToView, rotateLeft, ratioValue, turnRatio, viewMatrix,
  viewSize, type Handle, type Ratio,
} from '../snip/crop'
import { normalizeCrop, type Point, type Rect, type View } from '../snip/shapes'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { paneStyle, type PaneBounds } from './chatPane'
import { CheckIcon, CloseIcon, FlipIcon, PlayIcon, RotateLeftIcon } from '../ui/icons'
import { fixInfiniteDuration } from './videoDuration'
import { formatClock } from './voice'

/** 至少留这么长（毫秒） */
const MIN_MS = 500
/** 画面预览最多画这么大（长边），4K 视频每帧画原大太费 */
const PREVIEW_SIDE = 1280
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

interface CropDrag {
  handle: Handle | null
  start: Rect
  from: Point
}

/**
 * 发之前剪视频（像别的 App 发视频前的「编辑」）：下面一条时间轴拖两头剪掉不要的开头结尾，画面上拖框裁，往左转、左右翻、选比例。
 * 这里只定怎么剪，在本机播放原片看效果；点「完成」把剪法（VideoEdit）交出去，真正剪是上传后服务器做（后端 VideoEdits），
 * 剪掉、裁掉的在发出去的视频里一帧都不留。什么都没改交出 null（发原片）。
 */
export function VideoEditor({ src: url, initial, onClose, onDone, place }: {
  /** 本机原片的地址（blob:），打开的一方建、关掉后放 */
  src: string
  /** 上次的剪法（再点编辑时接着改） */
  initial?: VideoEdit
  onClose: () => void
  onDone: (edit: VideoEdit | null) => void
  /** 给了就铺在聊天区域里（电脑上，和发图预览同一块地方，颜色跟着主题）；不给是窗口中间一个框（手机上整屏） */
  place?: PaneBounds
}) {
  const { t } = useTranslation()
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  // 画面大小（浏览器按拍的方向转正后的）、时长（毫秒）；读到以前是 0
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [duration, setDuration] = useState(0)
  const [problem, setProblem] = useState(false)
  const [view, setView] = useState<View>({ turn: initial?.turn ?? 0, flip: initial?.flip ?? false })
  const [crop, setCrop] = useState<Rect | null>(initial?.crop ?? null)
  const [ratio, setRatio] = useState<Ratio>('free')
  const [cropDraft, setCropDraft] = useState<Rect | null>(null)
  const cropDrag = useRef<CropDrag | null>(null)
  const [range, setRange] = useState<[number, number] | null>(initial ? [initial.startMs, initial.endMs] : null)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)

  const W = size.width || 1
  const H = size.height || 1
  const shown = viewSize(view, W, H)
  const whole: Rect = { x: 0, y: 0, w: shown.width, h: shown.height }
  const shownCrop = crop ? rectToView(crop, view, W, H) : null
  const cropNow = cropDraft ?? shownCrop ?? whole
  const ratioNumber = ratioValue(ratio, shown.width, shown.height)
  const [start, end] = range ?? [0, duration]

  // 每一帧把视频按转、翻画到画布上（画布按摆好的样子，最大 1280）
  const k = Math.min(1, PREVIEW_SIDE / Math.max(shown.width, shown.height))
  const cw = Math.max(1, Math.round(shown.width * k))
  const ch = Math.max(1, Math.round(shown.height * k))
  useEffect(() => {
    if (!size.width) return
    let frame = 0
    const draw = () => {
      const v = video.current
      const ctx = canvas.current?.getContext('2d')
      if (v && ctx && v.readyState >= 2) {
        ctx.setTransform(k, 0, 0, k, 0, 0)
        ctx.transform(...viewMatrix(view, W, H))
        ctx.drawImage(v, 0, 0, W, H)
      }
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [size.width, view, W, H, k])

  // 播放时到了结尾就跳回开头接着放（只放选中的那一段）
  const onTime = () => {
    const v = video.current
    if (!v) return
    const ms = v.currentTime * 1000
    if (!v.paused && ms >= end) v.currentTime = start / 1000
    setTime(Math.min(ms, end))
  }
  const toggle = () => {
    const v = video.current
    if (!v) return
    if (!v.paused) return v.pause()
    const ms = v.currentTime * 1000
    if (ms < start || ms >= end - 50) v.currentTime = start / 1000
    void Promise.resolve(v.play()).catch(() => undefined)
  }
  const seek = (ms: number) => {
    const v = video.current
    if (!v) return
    v.currentTime = ms / 1000
    setTime(ms)
  }

  // ---- 时间轴：两头拖，中间点一下跳过去 ----
  const track = useRef<HTMLDivElement>(null)
  const trimDrag = useRef<'start' | 'end' | null>(null)
  const msAt = (clientX: number) => {
    const box = track.current?.getBoundingClientRect()
    if (!box || box.width <= 0) return 0
    return Math.min(Math.max((clientX - box.left) / box.width, 0), 1) * duration
  }
  const moveEdge = (edge: 'start' | 'end', ms: number) => {
    video.current?.pause()
    if (edge === 'start') {
      const next = Math.min(Math.max(0, ms), end - MIN_MS)
      setRange([next, end])
      seek(next)
    } else {
      const next = Math.max(Math.min(duration, ms), start + MIN_MS)
      setRange([start, next])
      seek(next)
    }
  }
  const edgeKeys = (edge: 'start' | 'end') => (e: KeyboardEvent<HTMLElement>) => {
    const step = e.shiftKey ? 1000 : 100
    const at = edge === 'start' ? start : end
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') moveEdge(edge, at - step)
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') moveEdge(edge, at + step)
    else return
    e.preventDefault()
  }

  // ---- 裁剪框（和图片编辑器一样：拖四角、四边、框里面；还没裁过时在框里拉新框） ----
  const viewPointAt = (e: { clientX: number; clientY: number }): Point => {
    const box = canvas.current?.getBoundingClientRect()
    const s = box && box.width > 0 ? shown.width / box.width : 1
    return {
      x: Math.min(Math.max((e.clientX - (box?.left ?? 0)) * s, 0), shown.width),
      y: Math.min(Math.max((e.clientY - (box?.top ?? 0)) * s, 0), shown.height),
    }
  }
  const startCrop = (e: PointerEvent<HTMLElement>, handle: Handle) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    cropDrag.current = { handle: handle === 'move' && !shownCrop ? null : handle, start: cropNow, from: viewPointAt(e) }
  }
  const moveCrop = (e: PointerEvent<HTMLElement>) => {
    const drag = cropDrag.current
    if (!drag) return
    const p = viewPointAt(e)
    const box = canvas.current?.getBoundingClientRect()
    const scale = box && box.width > 0 ? box.width / shown.width : 1
    const min = Math.min(32 / scale, shown.width, shown.height)
    setCropDraft(drag.handle === null
      ? drawCrop(drag.from, p, shown.width, shown.height, ratioNumber)
      : dragCrop(drag.start, drag.handle, p.x - drag.from.x, p.y - drag.from.y, shown.width, shown.height, ratioNumber, min))
  }
  const keepCrop = (r: Rect) => setCrop(normalizeCrop(rectFromView(r, view, W, H), W, H))
  const endCrop = () => {
    const drag = cropDrag.current
    cropDrag.current = null
    const r = cropDraft
    setCropDraft(null)
    if (drag && r && r.w >= 8 && r.h >= 8) keepCrop(r)
  }
  const pickRatio = (next: Ratio) => {
    setRatio(next)
    const value = ratioValue(next, shown.width, shown.height)
    if (value) keepCrop(fitRatio(value, shownCrop ?? whole, shown.width, shown.height))
  }
  const reset = () => {
    setView({ turn: 0, flip: false })
    setCrop(null)
    setRatio('free')
    setRange(null)
  }
  const trimmed = range !== null && (range[0] > 0 || range[1] < duration - 50)
  const changed = crop !== null || view.turn !== 0 || view.flip || trimmed

  const finish = () => {
    if (!changed) return onDone(null)
    onDone({
      startMs: Math.round(start),
      endMs: Math.round(end),
      crop,
      turn: view.turn,
      flip: view.flip,
    })
  }

  /** 读到视频开头了：画面多大、多长 */
  const readMeta = (v: HTMLVideoElement) => {
    fixInfiniteDuration(v)
    if (v.videoWidth > 0 && v.videoHeight > 0) setSize({ width: v.videoWidth, height: v.videoHeight })
    if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration * 1000)
    if (initial) v.currentTime = initial.startMs / 1000
  }
  // 本机文件读得很快：可能在开始听 loadedmetadata 之前就读好了，挂上以后自己看一眼
  useEffect(() => {
    const v = video.current
    if (v && v.readyState >= 1 && v.videoWidth > 0) readMeta(v)
    // readMeta 只在换了文件时补一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url])

  const pct = (ms: number) => `${duration ? (ms / duration) * 100 : 0}%`
  const ready = size.width > 0 && duration > 0

  return (
    <Dialog open title={t('videoEditor.title')} onClose={onClose} keepOpen className={`image-editor-dialog${place ? ' is-pane' : ''}`}
      style={place ? paneStyle(place) : undefined}>
      <div className="image-editor video-editor">
        <div className="image-editor-top">
          <button type="button" className="icon-button image-editor-close" aria-label={t('common.cancel')} title={t('common.cancel')} onClick={onClose}>
            <CloseIcon />
          </button>
          <span className="video-editor-heading">{t('videoEditor.title')}</span>
        </div>
        <div className="image-editor-stage">
          {/* 播放用的 video 藏起来，画面画在下面的画布上（好转、好翻） */}
          <video
            ref={video}
            className="video-editor-source"
            src={url}
            playsInline
            preload="auto"
            aria-hidden="true"
            onLoadedMetadata={(e) => readMeta(e.currentTarget)}
            onDurationChange={(e) => {
              const d = e.currentTarget.duration
              if (Number.isFinite(d) && d > 0) setDuration(d * 1000)
            }}
            onError={() => setProblem(true)}
            onTimeUpdate={onTime}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
          />
          {problem ? (
            <p className="image-editor-problem" role="alert">{t('videoEditor.loadFailed')}</p>
          ) : !size.width ? (
            <p className="image-editor-problem">{t('common.loading')}</p>
          ) : (
            <div className="image-editor-canvas">
              <canvas ref={canvas} width={cw} height={ch} role="img" aria-label={t('videoEditor.canvas')} onClick={toggle} />
              <div className="image-editor-crop-layer">
                <div
                  className="image-editor-crop"
                  style={{
                    left: `${(cropNow.x / shown.width) * 100}%`,
                    top: `${(cropNow.y / shown.height) * 100}%`,
                    width: `${(cropNow.w / shown.width) * 100}%`,
                    height: `${(cropNow.h / shown.height) * 100}%`,
                  }}
                  onPointerDown={(e) => startCrop(e, 'move')}
                  onPointerMove={moveCrop}
                  onPointerUp={endCrop}
                  onPointerCancel={endCrop}
                >
                  {HANDLES.map((h) => (
                    <span key={h} className={`image-editor-crop-handle is-${h}`} aria-hidden="true"
                      onPointerDown={(e) => startCrop(e, h)} onPointerMove={moveCrop} onPointerUp={endCrop} onPointerCancel={endCrop} />
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
        {/* 时间轴：播放键、选中的一段（两头能拖）、播放到哪 */}
        <div className="video-editor-timeline">
          <button type="button" className="video-editor-play" disabled={!ready}
            aria-label={playing ? t('chat.videoPause') : t('chat.cameraPlay')} title={playing ? t('chat.videoPause') : t('chat.cameraPlay')}
            onClick={toggle}>
            {playing ? <PauseGlyph /> : <PlayIcon />}
          </button>
          <div
            ref={track}
            className="video-editor-track"
            onPointerDown={(e) => {
              if (!ready || e.button !== 0) return
              // 点在选中的那段里：跳到那里
              const ms = msAt(e.clientX)
              if (ms >= start && ms <= end) seek(ms)
            }}
          >
            <span className="video-editor-cut" style={{ left: 0, width: pct(start) }} />
            <span className="video-editor-cut" style={{ left: pct(end), right: 0 }} />
            <span className="video-editor-range" style={{ left: pct(start), width: `calc(${pct(end)} - ${pct(start)})` } as CSSProperties} />
            {ready && <span className="video-editor-head" style={{ left: pct(time) }} aria-hidden="true" />}
            {(['start', 'end'] as const).map((edge) => (
              <span
                key={edge}
                className={`video-editor-edge is-${edge}`}
                style={{ left: pct(edge === 'start' ? start : end) }}
                role="slider"
                tabIndex={ready ? 0 : -1}
                aria-label={t(`videoEditor.${edge}`)}
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(edge === 'start' ? start : end)}
                aria-valuetext={formatClock(edge === 'start' ? start : end)}
                onKeyDown={edgeKeys(edge)}
                onPointerDown={(e) => {
                  if (!ready || e.button !== 0) return
                  e.preventDefault()
                  e.stopPropagation()
                  e.currentTarget.setPointerCapture?.(e.pointerId)
                  trimDrag.current = edge
                }}
                onPointerMove={(e) => {
                  if (trimDrag.current === edge) moveEdge(edge, msAt(e.clientX))
                }}
                onPointerUp={() => {
                  trimDrag.current = null
                }}
                onPointerCancel={() => {
                  trimDrag.current = null
                }}
              />
            ))}
          </div>
          <span className="video-editor-times" aria-live="polite">
            {ready ? t('videoEditor.length', { from: formatClock(start), to: formatClock(end), length: formatClock(end - start) }) : ''}
          </span>
        </div>
        <div className="image-editor-cropbar">
          <button type="button" className="icon-button" disabled={!ready} aria-label={t('snip.rotateLeft')} title={t('snip.rotateLeft')}
            onClick={() => {
              setView(rotateLeft(view))
              setRatio(turnRatio)
            }}>
            <RotateLeftIcon />
          </button>
          <button type="button" className="icon-button" disabled={!ready} aria-label={t('snip.flip')} title={t('snip.flip')}
            onClick={() => setView(flipView(view))}>
            <FlipIcon />
          </button>
          <span className="image-editor-ratios" role="group" aria-label={t('snip.ratio')}>
            {RATIOS.map((r) => (
              <button key={r} type="button" className="image-editor-ratio" disabled={!ready} aria-pressed={ratio === r} onClick={() => pickRatio(r)}>
                {r === 'free' || r === 'original' ? t(`snip.ratios.${r}`) : r}
              </button>
            ))}
          </span>
          <button type="button" className="image-editor-reset" disabled={!changed} onClick={reset}>
            {t('snip.reset')}
          </button>
        </div>
        <div className="image-editor-bottom">
          <Button type="button" className="image-editor-done" disabled={!ready} aria-label={t('snip.done')} title={t('snip.done')}
            onClick={finish}>
            <CheckIcon />
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

const PauseGlyph = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
    <rect x="6" y="5" width="4" height="14" rx="1" />
    <rect x="14" y="5" width="4" height="14" rx="1" />
  </svg>
)
