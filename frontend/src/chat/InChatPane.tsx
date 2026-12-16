import { useRef, type ReactNode } from 'react'
import { useConvoBounds, type PaneBounds } from './chatPane'

/**
 * 里面的东西（发图预览、图片编辑器）在电脑上盖住聊天区域：从这里往上找到会话，量好位置交给 children。
 * 还没量好先不画（免得闪一下整屏）；不在会话里、或 enabled 是 false（手机上）时交给 children 的是 undefined，照旧整屏
 */
export function InChatPane({ enabled, children }: { enabled: boolean; children: (pane: PaneBounds | undefined) => ReactNode }) {
  const marker = useRef<HTMLSpanElement>(null)
  const pane = useConvoBounds(marker, enabled)
  return (
    <>
      <span ref={marker} hidden />
      {pane !== 'measuring' && children(pane ?? undefined)}
    </>
  )
}
