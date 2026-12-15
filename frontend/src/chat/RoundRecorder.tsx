import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { SwitchCameraIcon } from '../ui/icons'
import { MAX_ROUND_MS } from './cameraSupport'
import { distance, zoomForDrag, zoomForPinch, zoomLabel } from './cameraZoom'
import { formatClock } from './voice'
import type { useRoundRecording } from './useRoundRecording'

type Round = ReturnType<typeof useRoundRecording>

/**
 * 按住录圆形视频消息时盖在聊天上的那一层：聊天压暗加毛玻璃，正中一个大圆取景（前置摄像头镜像），外圈紫色进度 60 秒走满，
 * 上面红点计时。按着麦克风那根手指不动，另一根手指在画面上上下拖放大（或者两指捏合）；锁定后一根手指拖就行。
 * 锁定后圆下面多一个「换摄像头」（丢掉、发送还是输入框上的垃圾桶和发送）。
 * 这一层只盖到输入框上沿（bottom 是输入框上沿离屏幕底的距离），录音条的「‹ 左滑取消」、小锁照样看得到。
 */
export function RoundRecorder({ round, locked, bottom }: { round: Round; locked: boolean; bottom: number }) {
  const { t } = useTranslation()
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ y: number; zoom: number; pinch: number } | null>(null)
  const [moved, setMoved] = useState(false)
  const progress = Math.min(1, round.elapsed / MAX_ROUND_MS)
  const canZoom = round.range.max > 1
  // 裁画面放大时预览也用 CSS 放大，和录的那块一样；摄像头自己变焦时画面本来就放大了
  const scale = round.range.hardware ? 1 : round.zoom
  const mediaStyle = { transform: `${round.facing === 'user' ? 'scaleX(-1) ' : ''}scale(${scale})`, '--zoom': scale } as CSSProperties

  const restart = () => {
    const points = [...fingers.current.values()]
    gesture.current = points.length ? { y: points[0].y, zoom: round.zoom,
      pinch: points.length >= 2 ? distance(points[0], points[1]) : 0 } : null
  }
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!canZoom || (e.target as Element).closest('button')) return
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    e.currentTarget.setPointerCapture?.(e.pointerId)
    restart()
  }
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!fingers.current.has(e.pointerId) || !gesture.current) return
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const points = [...fingers.current.values()]
    const g = gesture.current
    setMoved(true)
    if (points.length >= 2) round.setZoom(zoomForPinch(g.zoom, g.pinch, distance(points[0], points[1]), round.range))
    else round.setZoom(zoomForDrag(g.zoom, g.y - e.clientY, window.innerHeight * 0.35, round.range))
  }
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    fingers.current.delete(e.pointerId)
    restart()
  }

  return createPortal(
    <div
      className="round-recorder"
      style={{ bottom }}
      role="dialog"
      aria-modal="false"
      aria-label={t('chat.roundRecording')}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <span className="round-recorder-time" role="status" aria-label={t('chat.voiceRecording')}>
        <span className="voice-recording-dot" aria-hidden="true" />
        {round.phase === 'recording' ? formatClock(round.elapsed) : t('chat.voiceStarting')}
      </span>
      <div className="round-recorder-lens">
        <video ref={round.attach} className="round-recorder-media" style={mediaStyle} muted playsInline autoPlay
          aria-label={t('chat.cameraViewfinder')} />
        <svg className="round-recorder-ring" viewBox="0 0 100 100" aria-hidden="true">
          <circle className="track" cx="50" cy="50" r="48" />
          {progress > 0 && <circle cx="50" cy="50" r="48" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - progress} />}
        </svg>
        {canZoom && (moved || Math.abs(round.zoom - 1) > 0.05) && (
          <span className="round-recorder-zoom" aria-hidden="true">{zoomLabel(round.zoom)}</span>
        )}
      </div>
      {canZoom && !moved && <p className="round-recorder-hint">{t('chat.roundZoomHint')}</p>}
      {locked && (
        <button type="button" className="camera-glass camera-round round-recorder-switch" aria-label={t('chat.cameraSwitch')}
          title={t('chat.cameraSwitch')} onClick={() => void round.switchCamera()}>
          <SwitchCameraIcon />
        </button>
      )}
    </div>,
    document.body,
  )
}
