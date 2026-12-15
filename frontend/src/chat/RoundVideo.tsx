import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { playUrl, thumbnailUrl } from '../api/files'
import type { Attachment } from '../api/types'
import { releaseSound, takeSound } from './soundFocus'
import { formatClock } from './voice'

/** 同时最多几个圆形视频在静音循环（省电、省流量） */
const MAX_LOOPING = 3
const looping = new Set<HTMLVideoElement>()

/**
 * 聊天里的圆形视频消息（像 WhatsApp）：没有气泡底色，只是一个圆。
 * 滚到看得见时静音循环播放，看不见就停（同时最多 3 个在动）；左下是时长和静音小图标。
 * 点一下从头带声音播放，圆变大，外圈紫色进度在走；再点暂停，再点继续；放完回到静音循环。
 * 带声音开始放时停掉正在放的语音、别的视频消息（soundFocus）。
 * src：自己刚发、还在传的用本机的文件；uploading：上传进度圈
 */
export function RoundVideo({ attachment: a, src, uploading }: { attachment: Attachment; src?: string; uploading?: ReactNode }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLVideoElement>(null)
  // 带声音在放、放到哪（0–1）
  const [mode, setMode] = useState<'loop' | 'playing' | 'paused'>('loop')
  const [progress, setProgress] = useState(0)
  const [time, setTime] = useState(0)
  const total = a.videoMs ?? 0
  const url = src ?? playUrl(a.id)

  // 看得见时静音循环，看不见就停
  useEffect(() => {
    const el = ref.current
    if (!el || mode !== 'loop' || uploading) return
    // 只停静音循环的那种：点开带声音放时 loop 已经关了，换模式时不要把它停掉
    const stop = () => {
      if (el.loop) el.pause()
      looping.delete(el)
    }
    if (typeof IntersectionObserver === 'undefined') return stop
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && (looping.has(el) || looping.size < MAX_LOOPING)) {
        looping.add(el)
        el.muted = true
        el.loop = true
        void el.play().catch(() => looping.delete(el))
      } else stop()
    }, { threshold: 0.5 })
    observer.observe(el)
    return () => {
      observer.disconnect()
      stop()
    }
  }, [mode, uploading])

  useEffect(() => {
    const el = ref.current
    return () => releaseSound(el)
  }, [])

  const toggle = () => {
    const el = ref.current
    if (!el || uploading) return
    if (mode === 'playing') {
      el.pause()
      return
    }
    if (mode === 'loop') {
      looping.delete(el)
      el.currentTime = 0
    }
    el.loop = false
    el.muted = false
    takeSound(el)
    setMode('playing')
    void el.play().catch(() => setMode('loop'))
  }

  const known = (d: number) => (Number.isFinite(d) && d > 0 ? d * 1000 : total)
  const sounding = mode !== 'loop'
  const label = mode === 'playing' ? t('chat.roundPause') : t('chat.roundPlay')
  return (
    <div className={`round-video${sounding ? ' is-sounding' : ''}`}>
      <button type="button" className="round-video-button" aria-label={label} title={label}
        aria-disabled={uploading ? true : undefined} onClick={(e) => {
          e.stopPropagation()
          toggle()
        }}>
        <video
          ref={ref}
          src={url}
          poster={a.thumbnail && !src ? thumbnailUrl(a.id) : undefined}
          muted
          playsInline
          preload="metadata"
          // 不点开时就是一张会动的图，读屏不用念它
          aria-hidden="true"
          onTimeUpdate={(e) => {
            if (mode === 'loop') return
            const el = e.currentTarget
            setTime(el.currentTime * 1000)
            setProgress(Math.min(1, (el.currentTime * 1000) / known(el.duration)))
          }}
          onPause={(e) => {
            if (mode === 'loop') return
            releaseSound(e.currentTarget)
            if (!e.currentTarget.ended) setMode('paused')
          }}
          onEnded={(e) => {
            releaseSound(e.currentTarget)
            setProgress(0)
            setTime(0)
            setMode('loop')
          }}
        />
        {sounding && (
          <svg className="round-video-ring" viewBox="0 0 100 100" aria-hidden="true">
            {progress > 0 && <circle cx="50" cy="50" r="48.5" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - progress} />}
          </svg>
        )}
        <span className="round-video-time" aria-hidden="true">
          {!sounding && <MutedGlyph />}
          {sounding ? `${formatClock(time)} / ${formatClock(total)}` : formatClock(total)}
        </span>
      </button>
      {uploading}
    </div>
  )
}

/** 静音小喇叭 */
function MutedGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <path d="M4 9h4l5-4v14l-5-4H4z" />
      <path d="m17 9 4 6M21 9l-4 6" />
    </svg>
  )
}
