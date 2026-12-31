import { useCallback, useRef } from 'react'
import { BIG_SEEK, SEEK_AGAIN, isDoubleTap, tapSide, type Tap, type VideoControls } from './viewerVideoControls'

/**
 * 点视频的画面（聊天的看图、「文件」的预览共用），像 FB Reels：点一下马上暂停，再点马上接着放，不等着看是不是双击。
 * 双击：第二下先把第一下改过的播放 / 暂停还原，再倒退（左边三分之一）、快进（右边三分之一）10 秒，接着点同一边就接着走；
 * 中间双击是 onMiddle（手机上铺满 / 完整），没给就只是还原。
 * doubles 为 false（电脑上的鼠标）：每一下都只是暂停 / 播放，快进用按钮和键盘
 */
export function useVideoTaps() {
  const last = useRef<Tap | null>(null)
  const seeked = useRef<{ t: number; side: number } | null>(null)
  return useCallback((p: Tap['p'], box: { left: number; width: number } | undefined, video: VideoControls | null,
    { doubles, onMiddle }: { doubles: boolean; onMiddle?: () => void }) => {
    // 全屏时是浏览器自带的控制条，点画面归它管；这里再管一次就成了暂停又接着放
    if (!video || document.fullscreenElement) return
    const now: Tap = { t: performance.now(), p }
    const side = tapSide(p.x, box)
    const seek = () => {
      seeked.current = { t: now.t, side }
      video.seekBy(side * BIG_SEEK)
    }
    const again = seeked.current
    if (doubles && again?.side === side && now.t - again.t < SEEK_AGAIN) return seek()
    video.toggle()
    if (!doubles || !isDoubleTap(last.current, now)) {
      last.current = now
      return
    }
    last.current = null
    if (side !== 0) seek()
    else onMiddle?.()
  }, [])
}
