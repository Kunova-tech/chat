import { createContext } from 'react'

/** 正在看的视频告诉看图的：在不在播、控制条出没出来、播放 / 暂停（手机上播放键在最下面一排，像 WhatsApp） */
export type VideoControls = { playing: boolean; shown: boolean; toggle: () => void }

/** 看图把当前视频的 VideoControls 交给下面一块（MediaTools 的播放键）；不是视频时是 null */
export const ViewerVideoControls = createContext<VideoControls | null>(null)
