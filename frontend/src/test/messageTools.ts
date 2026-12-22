import { act, fireEvent } from '@testing-library/react'

/**
 * 消息列表里的悬停工具栏只在鼠标碰到那条消息的气泡时才挂上（MessageItem）。测试里点工具栏、「更多」之前先「移上去」：
 * within 是消息里面的元素就移到那一条上，是外面包着的（置顶页的一项）就移到里面的每一条上；不给就把画着的每一条都移一遍
 */
export function hoverMessages(within?: Element) {
  const row = within?.closest('.msg')
  const rows = row ? [row] : [...(within ?? document).querySelectorAll('.msg')]
  act(() => {
    for (const row of rows) {
      const bubble = row.querySelector('.msg-bubble-wrap')
      if (bubble) fireEvent.pointerOver(bubble)
    }
  })
}
