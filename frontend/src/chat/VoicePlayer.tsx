import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { fileUrl } from '../api/files'
import type { Attachment } from '../api/types'
import { formatClock, expandWaveform } from './voice'

/** 播放条上画几根竖条 */
const BARS = 36

/** 同一时间只放一段：点开新的一段，正在放的那段停下 */
let playing: HTMLAudioElement | null = null

/**
 * 消息里的一段语音：播放 / 暂停、波形（放过的部分是主题色，点哪里从哪里放）、时长。
 * 第一次点播放才下载（会话成员才拿得到），下载下来按记下的类型包一层再放：
 * 下载接口为了安全一律回 application/octet-stream，有的浏览器不肯直接放。
 * 浏览器录的 webm 里没有时长，时长用发送时记下的 durationMs。
 */
export function VoicePlayer({ attachment: a }: { attachment: Attachment }) {
  const { t } = useTranslation()
  const total = a.durationMs ?? 0
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'failed'>('idle')
  const [position, setPosition] = useState(0)
  const audio = useRef<HTMLAudioElement | null>(null)
  const url = useRef<string | null>(null)
  const frame = useRef(0)
  const bars = expandWaveform(a.waveform, BARS)
  const progress = total > 0 ? Math.min(1, position / total) : 0

  useEffect(() => () => {
    cancelAnimationFrame(frame.current)
    if (audio.current) {
      audio.current.pause()
      if (playing === audio.current) playing = null
    }
    if (url.current) URL.revokeObjectURL(url.current)
  }, [])

  /** 放的时候每帧更新进度，竖条变色才顺 */
  const follow = () => {
    cancelAnimationFrame(frame.current)
    const step = () => {
      const el = audio.current
      if (!el || el.paused) return
      setPosition(el.currentTime * 1000)
      frame.current = requestAnimationFrame(step)
    }
    frame.current = requestAnimationFrame(step)
  }

  const load = async (): Promise<HTMLAudioElement | null> => {
    if (audio.current) return audio.current
    setState('loading')
    try {
      const res = await fetch(fileUrl(a.id), { credentials: 'same-origin' })
      if (!res.ok) throw new Error(String(res.status))
      const blob = new Blob([await res.blob()], { type: a.mimeType })
      url.current = URL.createObjectURL(blob)
      const el = new Audio(url.current)
      el.preload = 'auto'
      el.onplay = () => {
        setState('playing')
        follow()
      }
      el.onpause = () => {
        setState((s) => (s === 'playing' ? 'paused' : s))
        setPosition(el.currentTime * 1000)
      }
      el.onended = () => {
        setState('idle')
        setPosition(0)
        if (playing === el) playing = null
      }
      el.onerror = () => setState('failed')
      audio.current = el
      return el
    } catch {
      setState('failed')
      return null
    }
  }

  const play = async (fromMs?: number) => {
    const el = await load()
    if (!el) return
    if (playing && playing !== el) playing.pause()
    playing = el
    if (fromMs !== undefined) {
      el.currentTime = fromMs / 1000
      setPosition(fromMs)
    }
    try {
      await el.play()
    } catch {
      setState('failed')
    }
  }

  const toggle = () => {
    if (state === 'playing') audio.current?.pause()
    else void play(position > 0 && position < total ? undefined : 0)
  }

  /** 点波形：从那里开始放 */
  const seekAt = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const fraction = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width))
    void play(fraction * total)
  }

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? 5000 : e.key === 'ArrowLeft' ? -5000 : 0
    if (!step) return
    e.preventDefault()
    const next = Math.min(total, Math.max(0, position + step))
    if (state === 'playing') void play(next)
    else {
      setPosition(next)
      if (audio.current) audio.current.currentTime = next / 1000
    }
  }

  const active = state === 'playing' || state === 'paused'
  return (
    <div className={`voice-player is-${state}`}>
      <button
        type="button"
        className="voice-play"
        aria-label={state === 'playing' ? t('chat.voicePause') : t('chat.voicePlay')}
        title={state === 'failed' ? t('chat.voiceLoadFailed') : undefined}
        disabled={state === 'loading'}
        onClick={toggle}
      >
        {state === 'playing' ? <PauseGlyph /> : <PlayGlyph />}
      </button>
      <div
        className="voice-wave"
        role="slider"
        tabIndex={0}
        aria-label={t('chat.voicePosition')}
        aria-valuemin={0}
        aria-valuemax={Math.round(total / 1000)}
        aria-valuenow={Math.round(position / 1000)}
        aria-valuetext={`${formatClock(position)} / ${formatClock(total)}`}
        onPointerDown={seekAt}
        onKeyDown={onKey}
      >
        {bars.map((h, i) => (
          <span
            key={i}
            className={(i + 0.5) / BARS <= progress ? 'is-played' : undefined}
            style={{ height: `${Math.round(18 + h * 82)}%` }}
          />
        ))}
      </div>
      <span className="voice-time">{state === 'failed' ? '!' : formatClock(active ? position : total)}</span>
    </div>
  )
}

const PlayGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z" fill="currentColor" />
  </svg>
)

const PauseGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="5" y="4" width="5" height="16" rx="1.5" fill="currentColor" />
    <rect x="14" y="4" width="5" height="16" rx="1.5" fill="currentColor" />
  </svg>
)
