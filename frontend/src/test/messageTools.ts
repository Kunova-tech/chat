import { act, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'

/** 时间往前走 ms 毫秒（只动 setTimeout）。测试自己已经用了假时钟的接着用它的 */
export function pass(ms: number) {
  const borrowed = !vi.isFakeTimers()
  if (borrowed) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  act(() => void vi.advanceTimersByTime(ms))
  if (borrowed) vi.useRealTimers()
}

/** 鼠标移到这几个气泡上停住（停一下工具栏才出来，见 MessageItem 的 HOVER_REST）；一个接一个，最后停在最后一个上 */
export function rest(bubbles: Element[], init?: PointerEventInit) {
  const borrowed = !vi.isFakeTimers()
  if (borrowed) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  for (const bubble of bubbles) {
    fireEvent.pointerOver(bubble, init)
    act(() => void vi.advanceTimersByTime(100))
  }
  if (borrowed) vi.useRealTimers()
}

/**
 * 消息列表里的悬停工具栏只在鼠标碰到那条消息的气泡时才挂上（MessageItem）。测试里点工具栏、「更多」之前先「移上去」：
 * within 是消息里面的元素就移到那一条上，是外面包着的（置顶页的一项）就移到里面的每一条上；不给就把画着的每一条都移一遍
 */
export function hoverMessages(within?: Element) {
  const row = within?.closest('.msg')
  const rows = row ? [row] : [...(within ?? document).querySelectorAll('.msg')]
  rest(rows.map((r) => r.querySelector('.msg-bubble-wrap')).filter((b) => b !== null))
}
