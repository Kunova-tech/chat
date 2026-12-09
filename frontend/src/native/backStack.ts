// 安卓返回键先关掉的那些「不是 <dialog> 的浮层」：表情贴纸面板、右键菜单、下拉列表、日历的新建菜单、通话设备菜单、
// 正在编辑的消息、整屏的通话……开着时登记一个「怎么关」，按返回键先关最后打开的那个（useAndroidBack.ts）。
// 浏览器和桌面版里也会登记，只是没人来关，不影响什么
import { useEffect, useRef, type RefObject } from 'react'

interface Entry {
  close: () => void
  /** 浮层自己的元素：在弹窗（<dialog>）里面的浮层排在那个弹窗前面关；没给的当成页面上的，弹窗都关了才轮到它 */
  element?: RefObject<Element | null>
}

const stack: Entry[] = []

/** 登记一个开着的浮层，返回「去掉登记」 */
export function pushBack(close: () => void, element?: RefObject<Element | null>): () => void {
  const entry: Entry = { close, element }
  stack.push(entry)
  return () => {
    const i = stack.indexOf(entry)
    if (i >= 0) stack.splice(i, 1)
  }
}

/**
 * 关掉最上面的一个浮层，关了返回 true。
 * dialog 是现在最上面的弹窗：有的话只关它里面的浮层（弹窗外面的被它盖着，等弹窗关了再说）
 */
export function closeTopmost(dialog: Element | null): boolean {
  for (let i = stack.length - 1; i >= 0; i--) {
    const entry = stack[i]
    if (dialog) {
      const el = entry.element?.current
      if (!el || !dialog.contains(el)) continue
    }
    stack.splice(i, 1)
    entry.close()
    return true
  }
  return false
}

/** 现在登记着几个（测试用） */
export const backStackSize = () => stack.length

/**
 * open 为真时登记，关了（或者组件没了）就去掉。close 总是用最新的那个。
 * element：浮层的元素，浮层开在弹窗里面时要给（下拉列表、日期选择这些），返回键先关它、再关弹窗
 */
export function useBackClose(open: boolean, close: () => void, element?: RefObject<Element | null>) {
  const latest = useRef(close)
  useEffect(() => {
    latest.current = close
  })
  useEffect(() => {
    if (!open) return
    return pushBack(() => latest.current(), element)
  }, [open, element])
}
