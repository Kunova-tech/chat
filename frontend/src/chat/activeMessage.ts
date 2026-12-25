import { useEffect, useState } from 'react'

/**
 * 手指点过的那一条（平板、带触摸屏的电脑）：它旁边亮着工具栏。点别处、手指放到别处滚动就收掉；
 * 改用鼠标了（滚滚轮、指到别的消息上，那边会亮自己的工具栏）也收掉。点它自己、它打开的菜单、表情面板、弹窗里面不算
 */
export function useActiveMessage() {
  const [activeId, setActiveId] = useState<string | null>(null)
  useEffect(() => {
    if (!activeId) return
    const away = (e: Event) => {
      const target = e.target as Element | null
      if (target?.closest?.('.convo-menu, .emoji-picker, dialog') || document.getElementById(`msg-${activeId}`)?.contains(target)) return
      setActiveId(null)
    }
    // 鼠标没动、是画面自己挪了的不会来 pointermove（只来 pointerover），不会把刚点亮的收掉
    const mouseOver = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && (e.target as Element | null)?.closest?.('.msg')) away(e)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('pointermove', mouseOver)
    document.addEventListener('wheel', away, { passive: true })
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('pointermove', mouseOver)
      document.removeEventListener('wheel', away)
    }
  }, [activeId])
  return [activeId, setActiveId] as const
}
