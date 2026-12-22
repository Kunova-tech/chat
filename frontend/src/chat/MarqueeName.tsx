import { useLayoutEffect, useRef } from 'react'
import { useMediaQuery } from './useMediaQuery'

/** 每秒滑多少像素：慢一点，边滑边看得清 */
const SPEED = 32
/** 开头停多久、滑到末尾停多久（毫秒） */
const REST_START = 2000
const REST_END = 1500
/** 滑到末尾多走一点，最后一个字不压在右边淡出的地方（和 .marquee-name.is-running 的淡出一样宽） */
const TAIL = 14

/**
 * 手机会话页顶栏的名字：一行放得下就不动；放不下就像跑马灯，停一下、滑到末尾、停一下、滑回来。
 * 文字只有一份，读屏照常念全名。系统设了「减少动画」时不滚，显示省略号
 */
export function MarqueeName({ text }: { text: string }) {
  const box = useRef<HTMLSpanElement>(null)
  const inner = useRef<HTMLSpanElement>(null)
  const still = useMediaQuery('(prefers-reduced-motion: reduce)')

  useLayoutEffect(() => {
    const frame = box.current
    const line = inner.current
    if (still || !frame || !line || typeof ResizeObserver === 'undefined' || !line.animate) return
    let animation: Animation | undefined
    let last = 0
    const measure = () => {
      const over = line.offsetWidth - frame.clientWidth
      const shift = over > 1 ? over + TAIL : 0
      if (shift === last) return
      last = shift
      animation?.cancel()
      animation = undefined
      frame.classList.toggle('is-running', shift > 0)
      if (shift === 0) return
      const travel = (shift / SPEED) * 1000
      const total = REST_START + travel + REST_END + travel
      const from = 'translateX(0)'
      const to = `translateX(${-shift}px)`
      animation = line.animate(
        [
          { transform: from, offset: 0 },
          { transform: from, offset: REST_START / total },
          { transform: to, offset: (REST_START + travel) / total },
          { transform: to, offset: (REST_START + travel + REST_END) / total },
          { transform: from, offset: 1 },
        ],
        { duration: total, iterations: Infinity },
      )
    }
    // 转屏、多了一个按钮、字体下载好了，宽度都会变，重新量
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    observer.observe(line)
    measure()
    return () => {
      observer.disconnect()
      animation?.cancel()
      frame.classList.remove('is-running')
    }
  }, [text, still])

  return (
    <span ref={box} className="marquee-name">
      <span ref={inner} className="marquee-text">{text}</span>
    </span>
  )
}
