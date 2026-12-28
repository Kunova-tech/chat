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

const VOLUME_KEY = 'chat:video-volume'

/** 上次调的音量（这台设备上记着，下一段视频照着放）；没调过是最大声 */
export function savedVolume(): number {
  const v = Number(readStored(VOLUME_KEY) ?? 1)
  return v > 0 && v <= 1 ? v : 1
}

export function saveVolume(volume: number) {
  writeStored(VOLUME_KEY, String(Math.round(volume * 100) / 100))
}
