import { useCallback, useRef } from 'react'
import { ViewerVideo, type ViewerVideoHandle } from '../../chat/VideoPlayer'
import { BIG_SEEK, SEEK_AGAIN, isDoubleTap, tapSide, type Tap, type VideoControls } from '../../chat/viewerVideoControls'
import { driveThumbnailUrl, type DriveItem } from '../../api/drive'

/**
 * 「文件」页预览里的视频：和聊天里看视频同一个播放器（音量条、倒退 / 快进、倍速、快捷键）。
 * 点画面藏起 / 叫出控制条；手指双击左右两边倒退 / 快进 10 秒，接着点就接着走。
 * 按键在 DrivePreview 里管（那里还要翻到上一个、下一个文件），播放状态经 onState 交过去
 */
export function DriveVideo({ item, src, old, autoPlay, onState }: {
  item: DriveItem
  src: string
  /** 在看旧版本：封面、尺寸是现在这一版的，不能用 */
  old: boolean
  autoPlay: boolean
  onState: (s: VideoControls | null) => void
}) {
  const video = useRef<ViewerVideoHandle>(null)
  const controls = useRef<VideoControls | null>(null)
  const touch = useRef(false)
  const lastTap = useRef<Tap | null>(null)
  const seekTap = useRef<{ t: number; side: number } | null>(null)
  const report = useCallback((s: VideoControls | null) => {
    controls.current = s
    onState(s)
  }, [onState])
  return (
    <div
      className="drive-preview-video"
      onPointerDown={(e) => {
        touch.current = e.pointerType === 'touch'
      }}
      onClick={(e) => {
        if ((e.target as Element).closest('button, input, .viewer-scrub')) return
        const now: Tap = { t: performance.now(), p: { x: e.clientX, y: e.clientY } }
        const side = tapSide(e.clientX, e.currentTarget.getBoundingClientRect())
        const again = seekTap.current
        const goOn = !!again && again.side === side && now.t - again.t < SEEK_AGAIN
        if (touch.current && side !== 0 && (goOn || isDoubleTap(lastTap.current, now))) {
          lastTap.current = null
          seekTap.current = { t: now.t, side }
          controls.current?.seekBy(side * BIG_SEEK)
          return
        }
        lastTap.current = now
        video.current?.tapScreen()
      }}
    >
      <ViewerVideo
        attachment={{
          id: item.id, fileName: item.name, thumbnail: !old && item.thumbnail, width: old ? null : item.width ?? null, height: old ? null : item.height ?? null,
        }}
        src={src}
        poster={!old && item.thumbnail ? driveThumbnailUrl(item.id) : undefined}
        current
        autoPlay={autoPlay}
        handle={video}
        onState={report}
      />
    </div>
  )
}
