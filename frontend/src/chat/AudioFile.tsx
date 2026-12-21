import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { fileUrl, formatSize } from '../api/files'
import type { Attachment } from '../api/types'
import { DownloadIcon } from '../ui/icons'
import { formatClock } from './voice'
import { releaseSound, takeSound } from './soundFocus'

/**
 * 消息里的一个音频文件：样子还是文件卡片，左边的图标换成播放键，右边照旧下载。
 * 放的时候名字下面多一条进度（点哪里、拖到哪里就从哪里放），写着「放到哪 / 总长」。
 * 和语音一样第一次点播放才下载，下载下来按记下的类型包一层再放（下载接口一律回 application/octet-stream）。
 * 同一时间只放一段（soundFocus）。放完 onEnded，由外面决定要不要接着放同一条消息里的下一个（autoPlay）。
 */
export function AudioFile({ attachment: a, lang, autoPlay, onAutoPlayed, onEnded }: {
  attachment: Attachment
  lang: string
  /** 外面要它从头开始放（上一首放完了） */
  autoPlay?: boolean
  onAutoPlayed?: () => void
  onEnded?: () => void
}) {
  const { t } = useTranslation()
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'failed'>('idle')
  const [position, setPosition] = useState(0)
  // 总长：mp3 自己带着，下载下来读到才知道
  const [total, setTotal] = useState(0)
  const audio = useRef<HTMLAudioElement | null>(null)
  const url = useRef<string | null>(null)
  const frame = useRef(0)
  const dragging = useRef(false)
  const ended = useRef(onEnded)
  useLayoutEffect(() => {
    ended.current = onEnded
  })

  useEffect(() => () => {
    cancelAnimationFrame(frame.current)
    if (audio.current) {
      audio.current.pause()
      releaseSound(audio.current)
    }
    if (url.current) URL.revokeObjectURL(url.current)
  }, [])

  const follow = () => {
    cancelAnimationFrame(frame.current)
    const step = () => {
      const el = audio.current
      if (!el || el.paused) return
      if (!dragging.current) setPosition(el.currentTime * 1000)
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
      const readLength = () => {
        if (Number.isFinite(el.duration) && el.duration > 0) setTotal(el.duration * 1000)
      }
      el.onloadedmetadata = readLength
      el.ondurationchange = readLength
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
        releaseSound(el)
        ended.current?.()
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
    takeSound(el)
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
  const playRef = useRef(play)
  useLayoutEffect(() => {
    playRef.current = play
  })

  // 上一首放完了：这一首从头放
  useEffect(() => {
    if (!autoPlay) return
    onAutoPlayed?.()
    void playRef.current(0)
  }, [autoPlay, onAutoPlayed])

  const toggle = () => {
    if (state === 'playing') audio.current?.pause()
    else if (state === 'loading') return
    else {
      if (state === 'failed') {
        // 上次没下载到或放不了：丢掉重新下载
        audio.current = null
        if (url.current) URL.revokeObjectURL(url.current)
        url.current = null
      }
      void play(state === 'paused' ? undefined : 0)
    }
  }

  /** 进度条上按下的位置（毫秒） */
  const at = (e: PointerEvent<HTMLSpanElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * total
  }
  const onPointerDown = (e: PointerEvent<HTMLSpanElement>) => {
    if (!total) return
    dragging.current = true
    e.currentTarget.setPointerCapture?.(e.pointerId)
    setPosition(at(e))
  }
  const onPointerMove = (e: PointerEvent<HTMLSpanElement>) => {
    if (dragging.current) setPosition(at(e))
  }
  const onPointerUp = (e: PointerEvent<HTMLSpanElement>) => {
    if (!dragging.current) return
    dragging.current = false
    const next = at(e)
    if (state === 'playing') void play(next)
    else if (audio.current) {
      audio.current.currentTime = next / 1000
      setPosition(next)
    }
  }

  const onKey = (e: KeyboardEvent<HTMLSpanElement>) => {
    const step = e.key === 'ArrowRight' ? 5000 : e.key === 'ArrowLeft' ? -5000 : 0
    if (!step || !total) return
    e.preventDefault()
    const next = Math.min(total, Math.max(0, position + step))
    if (state === 'playing') void play(next)
    else {
      setPosition(next)
      if (audio.current) audio.current.currentTime = next / 1000
    }
  }

  const active = state === 'playing' || state === 'paused'
  const size = formatSize(a.size, lang)
  const meta = state === 'failed'
    ? t('chat.audioLoadFailed')
    : active && total
      ? `${formatClock(position)} / ${formatClock(total)}`
      : total
        ? `${formatClock(total)} · ${size}`
        : size
  return (
    <div className={`attachment-file attachment-audio is-${state}`}>
      <button
        type="button"
        className="attachment-audio-play"
        aria-label={state === 'playing' ? t('chat.audioPause', { name: a.fileName }) : t('chat.audioPlay', { name: a.fileName })}
        aria-busy={state === 'loading' || undefined}
        onClick={toggle}
      >
        {state === 'loading' ? <span className="attachment-audio-spinner" aria-hidden="true" />
          : state === 'playing' ? <PauseGlyph /> : <PlayGlyph />}
      </button>
      <span className="attachment-file-text">
        <span className="attachment-file-name">{a.fileName}</span>
        <span className="attachment-file-size">{meta}</span>
        {active && total > 0 && (
          <span
            className="attachment-audio-bar"
            role="slider"
            tabIndex={0}
            aria-label={t('chat.audioPosition')}
            aria-valuemin={0}
            aria-valuemax={Math.round(total / 1000)}
            aria-valuenow={Math.round(position / 1000)}
            aria-valuetext={`${formatClock(position)} / ${formatClock(total)}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => (dragging.current = false)}
            onKeyDown={onKey}
          >
            <span className="attachment-audio-track">
              <span className="attachment-audio-fill" style={{ width: `${Math.min(100, (position / total) * 100)}%` }} />
            </span>
          </span>
        )}
      </span>
      <a className="attachment-audio-download" href={fileUrl(a.id, true)} download={a.fileName} title={t('chat.download')}
        aria-label={`${t('chat.download')} ${a.fileName}`}>
        <DownloadIcon className="attachment-file-download" />
      </a>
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
