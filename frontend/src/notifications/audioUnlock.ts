// iPhone、iPad（所有浏览器都是 WebKit）只让「在手指点按那一刻放过声音的播放器」以后自己出声：
// 每次 new Audio() 都是新播放器，来电时调 play() 一定被拦，页面被点过多少次都没用。
// 所以铃声、提示音各用一个固定的播放器：页面第一次被点（touchend、click、按键；pointerdown 在 iPhone 上不算）时
// 各静音放一下静音片段，解了锁，以后来电、新消息时换上声音文件就能直接响。电脑、安卓上本来就不拦，这样做也不碍事
export type Slot = 'ring' | 'message'

const SLOTS: Slot[] = ['ring', 'message']
const SILENCE = '/sounds/silence.wav'
/** 在点按里放声音才算数的事件（iPhone 上 pointerdown、touchstart 不算） */
export const GESTURES = ['touchend', 'click', 'keydown'] as const

const players = new Map<Slot, HTMLAudioElement>()
const unlocked = new Set<Slot>()
/** 正在用的播放器（铃声在响）：解锁时不去碰它 */
const busy = new Set<Slot>()
let installed = false

function player(slot: Slot): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null
  let audio = players.get(slot)
  if (!audio) {
    audio = new Audio()
    audio.preload = 'auto'
    players.set(slot, audio)
  }
  return audio
}

/** 拿一个播放器来放 url（从头放）。用完调 release；铃声这种要一直占着的，响完再 release */
export function take(slot: Slot, url: string): HTMLAudioElement | null {
  const audio = player(slot)
  if (!audio) return null
  busy.add(slot)
  audio.pause()
  audio.muted = false
  audio.loop = false
  if (!audio.src.endsWith(url)) audio.src = url
  try {
    audio.currentTime = 0
  } catch {
    // 还没加载好时设不了，本来就从头放
  }
  return audio
}

export function release(slot: Slot) {
  busy.delete(slot)
  players.get(slot)?.pause()
}

/** 这个播放器放出声了：已经解锁，不用再试 */
export function markUnlocked(slot: Slot) {
  unlocked.add(slot)
  if (unlocked.size === SLOTS.length) uninstall()
}

function unlock() {
  for (const slot of SLOTS) {
    if (unlocked.has(slot) || busy.has(slot)) continue
    const audio = player(slot)
    if (!audio) continue
    audio.src = SILENCE
    audio.muted = true
    const done = (ok: boolean) => {
      // 解锁这一下还没结束，铃声已经拿走了播放器：那就别动它
      if (busy.has(slot)) return
      audio.pause()
      audio.muted = false
      if (ok) markUnlocked(slot)
    }
    try {
      void Promise.resolve(audio.play()).then(() => done(true), () => done(false))
    } catch {
      done(false)
    }
  }
}

function uninstall() {
  if (!installed) return
  installed = false
  for (const type of GESTURES) document.removeEventListener(type, unlock, true)
}

/** 开始等页面第一次被点（启动时调一次） */
export function installAudioUnlock() {
  if (installed || typeof document === 'undefined' || typeof Audio === 'undefined') return
  installed = true
  for (const type of GESTURES) document.addEventListener(type, unlock, { capture: true, passive: true })
}

/** 测试用：回到刚打开页面的样子 */
export function resetAudioUnlock() {
  uninstall()
  players.clear()
  unlocked.clear()
  busy.clear()
}
