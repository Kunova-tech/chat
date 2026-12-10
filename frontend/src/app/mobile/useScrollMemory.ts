import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/** 内容还没撑够高（数据在加载）时，最多再试这么多帧（约 1 秒） */
const RETRY_FRAMES = 60

/**
 * 手机外框里所有标签页、子页面都在同一个滚动区（app-main）里换内容：
 * 换页时旧页面被卸掉，滚动位置被压回 0，回来时列表从最上面开始。
 * 这里按地址记住每一页滚到哪里，回到这一页时放回去；没来过的页从最上面开始。
 * key 为 null 的画面（会话整屏，消息列表自己滚）不记也不动。
 */
export function useScrollMemory(ref: RefObject<HTMLElement | null>, key: string | null) {
  const saved = useRef(new Map<string, number>())
  const current = useRef<string | null>(null)
  // 正在放回原位时，滚动区自己被压短、被设置产生的滚动不算用户滚的
  const restoring = useRef(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const remember = () => {
      if (current.current !== null && !restoring.current) saved.current.set(current.current, el.scrollTop)
    }
    el.addEventListener('scroll', remember, { passive: true })
    // 滚动事件要到下一帧才来：滑完马上点（或者手机卡了一下），最后那次滚动会在换页之后才到、记到新页面头上。
    // 所以点链接、返回键（捕获阶段，比路由先）和安卓的返回手势（popstate）时，趁旧页面还在先记一次
    document.addEventListener('click', remember, true)
    window.addEventListener('popstate', remember, true)
    return () => {
      el.removeEventListener('scroll', remember)
      document.removeEventListener('click', remember, true)
      window.removeEventListener('popstate', remember, true)
    }
  }, [ref])

  // 在浏览器画出新页面之前放回去，不会先闪一下顶部
  useLayoutEffect(() => {
    const el = ref.current
    current.current = key
    if (!el || key === null) return
    const target = saved.current.get(key) ?? 0
    el.scrollTop = target
    if (el.scrollTop >= target - 1) return
    // 列表还没撑够高：等几帧再放，用户先动了手就不管了
    restoring.current = true
    let frames = 0
    let frame = 0
    const stop = () => {
      restoring.current = false
      cancelAnimationFrame(frame)
      el.removeEventListener('touchstart', stop)
      el.removeEventListener('wheel', stop)
    }
    const tick = () => {
      el.scrollTop = target
      if (el.scrollTop >= target - 1 || ++frames >= RETRY_FRAMES) stop()
      else frame = requestAnimationFrame(tick)
    }
    el.addEventListener('touchstart', stop, { passive: true })
    el.addEventListener('wheel', stop, { passive: true })
    frame = requestAnimationFrame(tick)
    return stop
  }, [ref, key])
}
