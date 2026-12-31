import { createContext } from 'react'
import { readStored, writeStored } from '../lib/storage'

/**
 * 正在看的视频交给看图的顶栏和按钮（手机上像 FB Reels：倍速、静音、全屏在 ⋯ 菜单和右边一列里）：
 * 在不在播、控制条出没出来、播放 / 暂停、倍速、静音、全屏（外壳接不住时没有）、画中画（浏览器不支持时没有）
 */
export type VideoControls = {
  playing: boolean
  shown: boolean
  toggle: () => void
  /** 控制条出来、重新数 3 秒（点了顶栏、右边一列的按钮） */
  keep: () => void
  rate: number
  nextRate: () => void
  muted: boolean
  toggleMute: () => void
  /** 快进（正数）、倒退（负数）几秒，画面上闪一下「10 秒」 */
  seekBy: (seconds: number) => void
  /** 跳到整段的几分之几（0 到 1） */
  seekTo: (part: number) => void
  /** 音量加、减（0 到 1 里的多少），画面上闪一下现在的音量 */
  volumeBy: (delta: number) => void
  /** 快一档、慢一档（到头不循环） */
  rateBy: (step: 1 | -1) => void
  fullscreen?: () => void
  pip?: () => void
}

/** 看图把当前视频的 VideoControls 交给顶栏和按钮（MediaTools）；不是视频时是 null */
export const ViewerVideoControls = createContext<VideoControls | null>(null)

/** 左右键快进、倒退几秒；J、L 键、按钮和手机上双击是几秒（和 YouTube 一样） */
export const ARROW_SEEK = 5
export const BIG_SEEK = 10
const VOLUME_STEP = 0.05

/**
 * 看视频时的快捷键，照 YouTube：← → 5 秒，J L 10 秒，K 播放 / 暂停，↑ ↓ 音量，M 静音，F 全屏，
 * 0–9 跳到百分之几十，Home / End 开头 / 结尾，< > 换倍速。（空格要看焦点在哪，由看图自己处理。）
 * 是这里的键就做掉、返回 true
 */
export function videoShortcut(e: { key: string; repeat: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean },
  video: VideoControls): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false
  // 按住不放：快进、音量接着走；播放、静音、全屏只算一次，不来回跳
  const once = (run?: () => void) => {
    if (!e.repeat) run?.()
  }
  const key = e.key.toLowerCase()
  if (/^[0-9]$/.test(key)) video.seekTo(Number(key) / 10)
  else if (key === 'arrowleft') video.seekBy(-ARROW_SEEK)
  else if (key === 'arrowright') video.seekBy(ARROW_SEEK)
  else if (key === 'j') video.seekBy(-BIG_SEEK)
  else if (key === 'l') video.seekBy(BIG_SEEK)
  else if (key === 'arrowup') video.volumeBy(VOLUME_STEP)
  else if (key === 'arrowdown') video.volumeBy(-VOLUME_STEP)
  else if (key === 'home') video.seekTo(0)
  else if (key === 'end') video.seekTo(1)
  else if (key === 'k') once(video.toggle)
  else if (key === 'm') once(video.toggleMute)
  else if (key === 'f' && video.fullscreen) once(video.fullscreen)
  else if (key === '>') video.rateBy(1)
  else if (key === '<') video.rateBy(-1)
  else return false
  return true
}

/**
 * 看视频时按了一个键（聊天的看图、「文件」的预览共用）：空格、上面那些快捷键、Shift+N / Shift+P 翻到下一个 / 上一个。
 * 管了就返回 true，外面不要再当成翻页。正在打字的框由外面先排除
 */
export function videoKeyDown(e: Pick<KeyboardEvent, 'key' | 'repeat' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'preventDefault'>,
  target: Element, video: VideoControls, go: (dir: 1 | -1) => void): boolean {
  // 空格：播放 / 暂停（焦点在按钮上时空格是按那个按钮；全屏时焦点还留在「全屏」键上，也算播放 / 暂停）
  if (e.key === ' ') {
    if (target.tagName === 'BUTTON' && !document.fullscreenElement) return false
    e.preventDefault()
    if (!e.repeat) video.toggle()
    return true
  }
  // 用键盘走到音量条上：方向键、Home、End 就是调音量，交给它自己
  if (target.classList.contains('viewer-volume') && /^(Arrow|Home|End)/.test(e.key)) return true
  const letter = e.key.toLowerCase()
  if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (letter === 'n' || letter === 'p')) {
    go(letter === 'n' ? 1 : -1)
    return true
  }
  if (!videoShortcut(e, video)) return false
  e.preventDefault()
  return true
}

/** 双击两下最多隔多久、离多远；双击之后这么久以内再点同一边就接着快进（像 YouTube 连着点） */
export const DOUBLE_TAP = 300
const DOUBLE_TAP_REACH = 30
export const SEEK_AGAIN = 700

/** 点在画面的哪一块：左边三分之一 -1（倒退）、右边三分之一 1（快进）、中间 0 */
export function tapSide(x: number, box?: { left: number; width: number }): -1 | 0 | 1 {
  const part = box?.width ? (x - box.left) / box.width : 0.5
  return part < 1 / 3 ? -1 : part > 2 / 3 ? 1 : 0
}

export type Tap = { t: number; p: { x: number; y: number } }

/** 这一下和上一下合起来算不算双击 */
export const isDoubleTap = (before: Tap | null, now: Tap) =>
  !!before && now.t - before.t < DOUBLE_TAP && Math.hypot(before.p.x - now.p.x, before.p.y - now.p.y) < DOUBLE_TAP_REACH

const VOLUME_KEY = 'chat:video-volume'

/** 上次调的音量（这台设备上记着，下一段视频照着放）；没调过是最大声 */
export function savedVolume(): number {
  const v = Number(readStored(VOLUME_KEY) ?? 1)
  return v > 0 && v <= 1 ? v : 1
}

export function saveVolume(volume: number) {
  writeStored(VOLUME_KEY, String(Math.round(volume * 100) / 100))
}
