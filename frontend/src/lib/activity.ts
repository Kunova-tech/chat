// 判断「我现在在不在用」，给在线状态的「离开」（黄点）用。见 docs/superpowers/specs/2026-12-07-away-status-design.md
import { desktop, type ChatDesktopBridge, type DesktopIdle } from '../desktop/bridge'

/** 多久没动算离开。以后要改只改这里 */
export const AWAY_AFTER_MS = 3 * 60_000
/** 桌面版多久问一次外壳「整台电脑空闲了多久」 */
export const IDLE_POLL_MS = 30_000
/** 离开时问得勤一些：人回来动了几秒内就变回在线 */
export const AWAY_POLL_MS = 5_000
/** 锁着屏但系统才空闲这么几秒：说明人回来了、只是漏了解锁事件，算在用 */
const LOCKED_BUT_ACTIVE_SECONDS = 10
/** 外壳连着出错这么多次才改用网页规则：偶尔一次出错不算 */
const MAX_IDLE_FAILURES = 3

// 页面里算「有人在动」的操作。都是 passive 监听，不影响滚动
const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel'] as const

export interface ActivityDeps {
  /** 桌面版外壳；不传就用真的（浏览器里是 undefined）。测试里传假的 */
  bridge?: ChatDesktopBridge
  /**
   * 现在有没有在做「不用动也算在用」的事（在通话里，useRealtime 传进来）。
   * 不管传不传，页面里有视频在播（通话画面、聊天里的视频、相机取景）也算在用
   */
  busy?: () => boolean
}

/** 页面里有没有正在播的视频：在通话、看视频、拍照时人不一定会动，但明明在用 */
export function videoPlaying() {
  return [...document.querySelectorAll('video')].some((v) => !v.paused && !v.ended && v.readyState > 2)
}

/** 桌面版：按系统空闲时间和锁屏算是不是离开 */
export function awayFromIdle({ idleSeconds, locked }: DesktopIdle) {
  if (locked && idleSeconds >= LOCKED_BUT_ACTIVE_SECONDS) return true
  return idleSeconds * 1000 >= AWAY_AFTER_MS
}

/**
 * 开始看有没有人在用。状态变了才调 onChange（第二个参数是最后一次有人在动的时间；一开始当作在用，所以开头是「在用」时不调）。返回停止的函数。
 * - 桌面版（外壳有 getIdle）：一开始和之后每 30 秒（离开时每 5 秒）问一次整台电脑的空闲时间，页面在不在前台不管（在用 Excel 也算在用）；
 *   在页面里点、按键马上算在用，不等下一次问。外壳返回 null、或连着出错 3 次，就改用网页的规则。
 * - 网页、安卓 App、旧桌面版：页面里 3 分钟没有鼠标、键盘、触摸就算离开（页面藏起来时收不到操作，所以藏起来 3 分钟也是离开）；
 *   一动或回到前台马上算在用。
 * - 两种都一样：在通话里、有视频在播（busy）时不算离开，人可能一直没动；已经离开时开始打电话（比如在锁屏上接了），几秒内变回在用。
 */
export function watchActivity(onChange: (away: boolean, since: number) => void, deps: ActivityDeps = {}): () => void {
  const bridge = 'bridge' in deps ? deps.bridge : desktop
  const busy = () => videoPlaying() || (deps.busy?.() ?? false)
  let away = false
  let stopped = false
  // since：最后一次有人在动是什么时候（离开时报给服务器，同事看到「最后在线」从那时算）
  const set = (next: boolean, since = Date.now()) => {
    if (stopped || next === away) return
    away = next
    onChange(next, since)
    // 桌面版：离开时 5 秒问一次，在用时 30 秒
    if (desktopOn) schedulePoll()
    // 网页规则：离开时每 5 秒看一次是不是开始通话 / 看视频了
    if (webOn) watchBusy()
  }

  // ---- 网页规则 ----
  let webOn = false
  let lastInput = Date.now()
  let deadline: ReturnType<typeof setTimeout> | undefined
  const hidden = () => document.visibilityState === 'hidden'
  // 只在到点时检查一次，没到就按剩下的时间再等：操作很频繁时也只是记个时间，不反复设定时器
  const schedule = (delay: number) => {
    clearTimeout(deadline)
    deadline = setTimeout(check, delay)
  }
  const check = () => {
    deadline = undefined
    const left = lastInput + AWAY_AFTER_MS - Date.now()
    if (left > 0) schedule(left)
    // 在通话、看视频：当作刚动过，再等 3 分钟
    else if (busy()) {
      lastInput = Date.now()
      schedule(AWAY_AFTER_MS)
    } else set(true, lastInput)
  }
  let busyTimer: ReturnType<typeof setInterval> | undefined
  function watchBusy() {
    clearInterval(busyTimer)
    busyTimer = undefined
    if (!away) return
    busyTimer = setInterval(() => {
      if (!busy()) return
      lastInput = Date.now()
      set(false)
      schedule(AWAY_AFTER_MS)
    }, AWAY_POLL_MS)
  }
  const onWebInput = () => {
    lastInput = Date.now()
    if (hidden()) return
    set(false)
    if (deadline === undefined) schedule(AWAY_AFTER_MS)
  }
  // 藏起来不马上算离开（切走看一眼别的也给 3 分钟），回到前台算一次操作
  const onVisibility = () => {
    if (!hidden()) onWebInput()
  }
  const startWeb = () => {
    if (webOn || stopped) return
    webOn = true
    for (const name of INPUT_EVENTS) window.addEventListener(name, onWebInput, { passive: true })
    document.addEventListener('visibilitychange', onVisibility)
    lastInput = Date.now()
    schedule(AWAY_AFTER_MS)
  }
  const stopWeb = () => {
    if (!webOn) return
    webOn = false
    for (const name of INPUT_EVENTS) window.removeEventListener(name, onWebInput)
    document.removeEventListener('visibilitychange', onVisibility)
    clearTimeout(deadline)
    deadline = undefined
    clearInterval(busyTimer)
    busyTimer = undefined
  }

  // ---- 桌面规则 ----
  const getIdle = bridge?.getIdle?.bind(bridge)
  let desktopOn = false
  let poll: ReturnType<typeof setTimeout> | undefined
  // 页面里的操作数：问外壳期间有人动了，外壳那个（动之前算的）答案就作废
  let inputs = 0
  let failures = 0
  const onDesktopInput = () => {
    inputs++
    set(false)
  }
  function schedulePoll() {
    clearTimeout(poll)
    poll = setTimeout(ask, away ? AWAY_POLL_MS : IDLE_POLL_MS)
  }
  const stopDesktop = () => {
    desktopOn = false
    clearTimeout(poll)
    poll = undefined
    for (const name of INPUT_EVENTS) window.removeEventListener(name, onDesktopInput)
  }
  const fallBack = () => {
    stopDesktop()
    startWeb()
  }
  function ask() {
    if (!getIdle) return
    // 先排好下一次，外壳一直不回也照样接着问
    schedulePoll()
    const seen = inputs
    // 包一层：外壳同步抛错也当作出错
    new Promise<DesktopIdle | null>((resolve) => resolve(getIdle())).then(
      (idle) => {
        if (stopped || !desktopOn) return
        failures = 0
        if (!idle) fallBack()
        else if (inputs === seen) set(awayFromIdle(idle) && !busy(), Date.now() - idle.idleSeconds * 1000)
      },
      () => {
        if (stopped || !desktopOn) return
        if (++failures >= MAX_IDLE_FAILURES) fallBack()
      },
    )
  }

  if (getIdle) {
    desktopOn = true
    for (const name of INPUT_EVENTS) window.addEventListener(name, onDesktopInput, { passive: true })
    ask()
  } else startWeb()

  return () => {
    stopped = true
    stopDesktop()
    stopWeb()
  }
}
