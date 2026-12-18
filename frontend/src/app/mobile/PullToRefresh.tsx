import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { native } from '../../native/bridge'
import { haptic } from '../../native/haptic'
import { HOLD, MIN_SPIN_MS, PULL_READY, rubber, SETTLE_MS, SLOP } from './pullDistance'

type Phase = 'idle' | 'pulling' | 'ready' | 'refreshing'

/**
 * 手机上列表滚到最顶上时往下拉刷新（像 Teams 手机版）：顶上落下一个圆圈，里面的弧线跟着手指变长，
 * 拉够了变满色、轻震一下，松手就转圈刷新，刷完收回去；没拉够松手就弹回去。
 * 只看手指，不拦滚动（监听是被动的）：在最顶上往下拉，列表本来也滚不动，平时滑列表不受影响。
 * 拉的过程中不经过 React：手指每动一下只改圆圈的一个 CSS 变量；只有状态变了（开始拉、够了、刷新中）才重画这个小组件。
 * 拖动排序（长按 0.3 秒拿起）拿起来以后不算下拉
 */
export function PullToRefresh({
  scroller,
  enabled,
  sound,
  onRefresh,
}: {
  scroller: RefObject<HTMLElement | null>
  enabled: boolean
  /** 松手刷新时响一下（跟着消息提示音的开关） */
  sound: boolean
  onRefresh: () => Promise<unknown>
}) {
  const { t } = useTranslation()
  const badge = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const refresh = useRef(onRefresh)
  const loud = useRef(sound)
  useLayoutEffect(() => {
    refresh.current = onRefresh
    loud.current = sound
  })

  useEffect(() => {
    const el = scroller.current
    const dot = badge.current
    if (!el || !dot || !enabled) return
    let start: { x: number; y: number } | null = null
    let pulling = false
    let ready = false
    let busy = false
    let gone = false
    let timer = 0
    const place = (distance: number, animate: boolean) => {
      dot.classList.toggle('is-settling', animate)
      dot.style.setProperty('--pull', String(distance))
    }
    const settle = () => {
      place(0, true)
      timer = window.setTimeout(() => {
        if (gone) return
        dot.classList.remove('is-settling')
        busy = false
        setPhase('idle')
      }, SETTLE_MS)
    }
    const onStart = (e: TouchEvent) => {
      start = null
      if (busy || e.touches.length !== 1 || el.scrollTop > 0) return
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY }
    }
    const onMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 1) return
      const dx = e.touches[0].clientX - start.x
      const dy = e.touches[0].clientY - start.y
      if (!pulling) {
        // 往上滑、或者横着滑：不是下拉
        if (dy < -SLOP || (Math.abs(dx) > SLOP && Math.abs(dx) > dy)) {
          start = null
          return
        }
        if (dy < SLOP) return
        // 已经滚下去了，或者正拖着排顺序：不是下拉
        if (el.scrollTop > 0 || document.querySelector('.is-dragging')) {
          start = null
          return
        }
        pulling = true
        if (loud.current) refreshSound(false)
        dot.style.top = `${el.getBoundingClientRect().top}px`
        setPhase('pulling')
      }
      const distance = rubber(dy - SLOP)
      place(distance, false)
      const nowReady = distance >= PULL_READY
      if (nowReady !== ready) {
        ready = nowReady
        setPhase(ready ? 'ready' : 'pulling')
        // 拉够了轻震一下（没有震动的设备就算了）
        if (ready) haptic('ready')
      }
    }
    const onEnd = (e: TouchEvent) => {
      start = null
      if (!pulling) return
      pulling = false
      const go = ready && e.type === 'touchend'
      ready = false
      if (!go) return settle()
      busy = true
      setPhase('refreshing')
      if (loud.current) refreshSound(true)
      place(HOLD, true)
      const began = Date.now()
      // 当场开始拉（同步出的错也接住）
      void new Promise((resolve) => resolve(refresh.current()))
        .catch(() => {
          // 拉不到（断网之类）：转完收回去，页面上原来的「连接断开」提示照常显示
        })
        .finally(() => {
          timer = window.setTimeout(() => !gone && settle(), Math.max(0, MIN_SPIN_MS - (Date.now() - began)))
        })
    }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: true })
    el.addEventListener('touchend', onEnd, { passive: true })
    el.addEventListener('touchcancel', onEnd, { passive: true })
    return () => {
      gone = true
      window.clearTimeout(timer)
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
      dot.classList.remove('is-settling')
      dot.style.setProperty('--pull', '0')
      setPhase('idle')
    }
  }, [scroller, enabled])

  return (
    <>
      <div ref={badge} className={`m-ptr is-${phase}`} aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
          <circle className="m-ptr-arc" cx="12" cy="12" r="8" pathLength="100" />
        </svg>
      </div>
      {/* 读屏软件：刷新时念一声 */}
      <span className="visually-hidden" aria-live="polite">
        {phase === 'refreshing' ? t('mobile.refreshing') : ''}
      </span>
    </>
  )
}

/**
 * 松手刷新的「啵」（scripts/make-sounds.mjs 生成），跟着手机的铃声和静音走：
 * 安卓 App（0.13.6 起）交给 App 放，静音、振动、铃声为 0 时不响；
 * iPhone 浏览器把这一声设成「环境音」，侧面的静音开关拨到静音时不响；
 * 安卓浏览器和旧 App 读不到手机的铃声设置，只能按媒体音量放。
 * 网页自己放时只建一个播放器反复用，第一次拉的时候就先载好，松手时马上能响
 */
let player: HTMLAudioElement | null = null

type AudioSessionNavigator = Navigator & { audioSession?: { type: string } }

function refreshSound(play: boolean) {
  if (native?.playUiSound) {
    if (play) void native.playUiSound({ name: 'refresh' }).catch(() => {})
    return
  }
  if (typeof Audio === 'undefined') return
  if (!player) {
    player = new Audio('/sounds/ui-refresh.wav')
    player.preload = 'auto'
  }
  if (!play) return
  const session = (navigator as AudioSessionNavigator).audioSession
  const before = session?.type
  try {
    // iPhone（Safari 16.4 起）：这一声跟静音开关走，放完换回去，别的声音（来电铃声）照旧
    if (session) {
      session.type = 'ambient'
      player.addEventListener('ended', () => (session.type = before ?? 'auto'), { once: true })
    }
    player.currentTime = 0
    // 松手算一次点击，手机浏览器也让放；还是被拦了就算了
    void Promise.resolve(player.play()).catch(() => {
      if (session) session.type = before ?? 'auto'
    })
  } catch {
    // 放不了（比如没有声音设备）：不管
  }
}
