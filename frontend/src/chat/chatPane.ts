// 电脑上像 WhatsApp 网页版：发图预览、编辑输入框里的图都只盖住聊天区域（会话标题下面），不盖会话列表和整个窗口
import { useLayoutEffect, useState, type RefObject } from 'react'

/** 盖住的那块地方（窗口里的位置，像素） */
export interface PaneBounds {
  top: number
  left: number
  width: number
  height: number
}

/** 放进弹窗的 style：位置、大小 */
export const paneStyle = (pane: PaneBounds) => ({ top: pane.top, left: pane.left, width: pane.width, height: pane.height })

/**
 * 聊天区域（会话标题下面到最下面）在窗口里的位置，窗口、竖栏变了跟着变。
 * 还没量好是 'measuring'（先不画，免得闪一下整屏）；不在会话里（或手机上）是 null，照旧整屏
 */
export function useConvoBounds(marker: RefObject<HTMLElement | null>, enabled: boolean): PaneBounds | null | 'measuring' {
  const [bounds, setBounds] = useState<PaneBounds | null | 'measuring'>(enabled ? 'measuring' : null)
  useLayoutEffect(() => {
    const convo = enabled ? marker.current?.closest<HTMLElement>('.convo') ?? null : null
    const head = convo?.querySelector<HTMLElement>(':scope > .convo-head') ?? null
    /** 现在的位置；不在会话里是 null */
    const read = (): PaneBounds | null => {
      if (!convo) return null
      const r = convo.getBoundingClientRect()
      const top = head ? head.getBoundingClientRect().bottom : r.top
      return { top, left: r.left, width: r.width, height: r.bottom - top }
    }
    const measure = () => setBounds((old) => {
      const next = read()
      const same = next && old && old !== 'measuring' && old.top === next.top && old.left === next.left
        && old.width === next.width && old.height === next.height
      return same ? old : next
    })
    measure()
    if (!convo) return
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(convo)
    if (head) observer?.observe(head)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [marker, enabled])
  return bounds
}
