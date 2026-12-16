import { createContext } from 'react'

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
  /** iPhone：横拍的整个转 90° 画着（手机没横过来时）；unturn 回到正常 */
  turned: boolean
  unturn: () => void
  rate: number
  nextRate: () => void
  muted: boolean
  toggleMute: () => void
  fullscreen?: () => void
  pip?: () => void
}

/** 看图把当前视频的 VideoControls 交给顶栏和按钮（MediaTools）；不是视频时是 null */
export const ViewerVideoControls = createContext<VideoControls | null>(null)
