import { useEffect, useRef, useState, type PointerEvent } from 'react'

/** 手指按在进度条的哪里，就是视频的第几秒；两头各留半个圆点（圆点的中心走不到最边上） */
export function scrubTime(x: number, box: { left: number; width: number }, thumb: number, duration: number): number {
  const room = box.width - thumb
  if (room <= 0) return 0
  return Math.min(1, Math.max(0, (x - box.left - thumb / 2) / room)) * duration
}

/**
 * 拖视频的进度条。不用 input 自带的拖动：iPhone 上只有正好按住那个小圆点才拖得动。
 * - 圆点马上跟着手指走（show），不等视频跳到那里；
 * - 视频一次只跳一个地方：上一次跳完（seeked）再跳到手指现在的位置。iPhone 上连着跳会把前一次打断，画面就一直不动；
 * - 拖的时候先停住，松手从那里接着放（本来就停着的还是停着）。
 */
export function useVideoScrub({ getVideo, duration, thumb, enabled, show, onStart, onEnd }: {
  getVideo: () => HTMLVideoElement | null
  duration: number
  /** 圆点多宽（和样式里的一样） */
  thumb: number
  /** 不是正在看的这一个（翻走了）就不拖了 */
  enabled: boolean
  show: (seconds: number) => void
  onStart: () => void
  /** playing：松手后接着放 */
  onEnd: (playing: boolean) => void
}) {
  const drag = useRef<{ pointer: number; resume: boolean; to: number; asked: number } | null>(null)
  const [scrubbing, setScrubbing] = useState(false)
  if (!enabled && scrubbing) setScrubbing(false)
  useEffect(() => {
    if (!enabled) drag.current = null
  }, [enabled])

  const seek = () => {
    const v = getVideo()
    const d = drag.current
    if (!v || !d || v.seeking || d.asked === d.to) return
    d.asked = d.to
    v.currentTime = d.to
  }
  const follow = (e: PointerEvent<HTMLElement>) => {
    if (!drag.current) return
    drag.current.to = scrubTime(e.clientX, e.currentTarget.getBoundingClientRect(), thumb, duration)
    show(drag.current.to)
    seek()
  }
  const finish = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current
    const v = getVideo()
    if (!d || d.pointer !== e.pointerId) return
    drag.current = null
    setScrubbing(false)
    if (!v) return
    // 松手的地方一定要到，上一次还没跳完也直接跳
    if (d.asked !== d.to) v.currentTime = d.to
    // 拖到了最后：停在最后一帧，不要又从头放
    const playing = d.resume && d.to < duration - 0.05
    onEnd(playing)
    if (playing) void Promise.resolve(v.play()).catch(() => onEnd(false))
  }
  return {
    scrubbing,
    /** 正按着：视频自己报的时间、暂停先不理 */
    active: () => drag.current !== null,
    /** 给 video 的 onSeeked */
    seeked: seek,
    /** 给进度条外面那一层 */
    handlers: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        const v = getVideo()
        if (!v || !duration || drag.current || (e.pointerType === 'mouse' && e.button !== 0)) return
        try {
          e.currentTarget.setPointerCapture?.(e.pointerId)
        } catch {
          // 指针已经不在了（极少见）：不抓也能用
        }
        drag.current = { pointer: e.pointerId, resume: !v.paused, to: 0, asked: -1 }
        setScrubbing(true)
        onStart()
        v.pause()
        follow(e)
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        if (drag.current?.pointer === e.pointerId) follow(e)
      },
      onPointerUp: finish,
      onPointerCancel: finish,
    },
  }
}
