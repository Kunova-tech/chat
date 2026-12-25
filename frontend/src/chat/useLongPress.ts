import { useCallback, useEffect, useRef, type CSSProperties, type MouseEvent, type TouchEvent } from 'react'
import { fromMouse, within } from '../lib/pointer'
import { haptic } from '../native/haptic'

/** 按住不动多久算长按（毫秒） */
export const LONG_PRESS_MS = 400
/** 手指离开起点超过这么远（像素）就是在滚动，不是长按 */
export const LONG_PRESS_SLOP = 10
/** 往右拖过这么远（像素）松手就是「回复」 */
export const SWIPE_REPLY_PX = 60
/** 气泡最多跟着手指挪这么远：过了门槛以后越拖越沉 */
const SWIPE_MAX_PX = 96

/**
 * 手机上消息气泡的手势：
 * - 长按：按住约 400 毫秒、手指移动不超过 10 像素才触发 onLongPress（交给它按下的那块元素）。
 *   手指一动超过 10 像素（在滚动）、提前松手、多指，都取消，所以不会和滚动冲突。
 * - 往右滑回复（传了 onSwipeReply 才有，像 WhatsApp、Telegram）：横着往右、明显比上下动得多才算，
 *   气泡跟着手指往右挪，过了 60 像素轻震一下，松手就回复；没拖够松手什么都不做。往左滑不管（留给系统的返回手势）。
 *   位置写在 .msg 的 CSS 变量 --swipe-x（像素）、--swipe-p（0–1，左边回复箭头的进度）上，不重新渲染。
 * 返回要挂到元素上的事件。长按或滑动之后松手会跟一个 click，由 onClickCapture 吞掉，免得点中里面的按钮或链接。
 */
export function useLongPress(onLongPress: (target: HTMLElement) => void, enabled = true, onSwipeReply?: () => void) {
  const timer = useRef<number | undefined>(undefined)
  const start = useRef<{ x: number; y: number; target: HTMLElement } | null>(null)
  const fired = useRef(false)
  // 这次手势在做什么：还没定、在横着滑回复、在滚动（什么都不做）
  const mode = useRef<'idle' | 'swipe' | 'scroll'>('idle')
  const armed = useRef(false)
  const latest = useRef({ onLongPress, onSwipeReply })
  useEffect(() => {
    latest.current = { onLongPress, onSwipeReply }
  })

  const cancel = useCallback(() => {
    window.clearTimeout(timer.current)
  }, [])
  useEffect(() => cancel, [cancel])

  const row = () => start.current?.target.closest<HTMLElement>('.msg') ?? null

  const settle = () => {
    const msg = row()
    if (!msg) return
    msg.classList.remove('is-swiping', 'is-swipe-armed')
    msg.classList.add('is-swipe-back')
    msg.style.setProperty('--swipe-x', '0px')
    msg.style.setProperty('--swipe-p', '0')
    window.setTimeout(() => msg.classList.remove('is-swipe-back'), 220)
  }

  const onTouchStart = (e: TouchEvent<HTMLElement>) => {
    cancel()
    fired.current = false
    mode.current = 'idle'
    armed.current = false
    start.current = null
    // 按在从它打开的弹窗上（看大图、贴纸大图）：那是弹窗自己的事，不然翻一张图底下就成了「回复这条」
    if (!enabled || e.touches.length !== 1 || !within(e.currentTarget, e.target)) return
    start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, target: e.currentTarget }
    timer.current = window.setTimeout(() => {
      if (mode.current !== 'idle' || !start.current) return
      mode.current = 'scroll' // 长按已经触发，这次手势别的都不做了
      fired.current = true
      latest.current.onLongPress(start.current.target)
    }, LONG_PRESS_MS)
  }

  const onTouchMove = (e: TouchEvent<HTMLElement>) => {
    const from = start.current
    const now = e.touches[0]
    if (!from || !now || mode.current === 'scroll') return
    const dx = now.clientX - from.x
    const dy = now.clientY - from.y
    if (mode.current === 'idle') {
      if (Math.hypot(dx, dy) <= LONG_PRESS_SLOP) return
      cancel()
      const sideways = dx > LONG_PRESS_SLOP && dx > Math.abs(dy) * 1.5
      mode.current = latest.current.onSwipeReply && sideways ? 'swipe' : 'scroll'
      if (mode.current === 'swipe') row()?.classList.add('is-swiping')
    }
    if (mode.current !== 'swipe') return
    const pull = Math.max(0, dx)
    const x = pull <= SWIPE_REPLY_PX ? pull : Math.min(SWIPE_MAX_PX, SWIPE_REPLY_PX + (pull - SWIPE_REPLY_PX) * 0.35)
    const msg = row()
    msg?.style.setProperty('--swipe-x', `${x}px`)
    msg?.style.setProperty('--swipe-p', String(Math.min(1, pull / SWIPE_REPLY_PX)))
    const nowArmed = pull >= SWIPE_REPLY_PX
    if (nowArmed !== armed.current) {
      armed.current = nowArmed
      msg?.classList.toggle('is-swipe-armed', nowArmed)
      // 过门槛时轻震一下，知道松手就会回复（没有震动的设备就算了）
      if (nowArmed) haptic('ready')
    }
  }

  const onTouchEnd = () => {
    cancel()
    if (mode.current === 'swipe') {
      fired.current = true
      settle()
      if (armed.current) latest.current.onSwipeReply?.()
    }
    mode.current = 'idle'
    armed.current = false
    // 松手后紧跟的那个 click 要吞掉；万一没有跟来，过一会儿也要放开，不能吞掉以后的鼠标点击
    if (fired.current) window.setTimeout(() => (fired.current = false), LONG_PRESS_MS)
  }

  const onClickCapture = (e: MouseEvent) => {
    if (!fired.current) return
    fired.current = false
    e.preventDefault()
    e.stopPropagation()
  }
  // 安卓长按会弹系统的「选择文字」菜单，盖在我们的面板上：长按已经有自己的面板，不要系统的。
  // 只拦手指按出来的：窗口拉窄的电脑也走这里，鼠标右键要留给消息自己的菜单
  const onContextMenu = (e: MouseEvent) => {
    if (enabled && !fromMouse(e)) e.preventDefault()
  }
  // 能滑回复的气泡：横着的手指移动交给我们，上下照常滚动聊天
  const style: CSSProperties | undefined = enabled && onSwipeReply ? { touchAction: 'pan-y' } : undefined

  // 系统把手势拿走了（来电、切出去）：气泡弹回去，不回复
  const onTouchCancel = () => {
    armed.current = false
    onTouchEnd()
  }

  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel, onClickCapture, onContextMenu, style }
}
