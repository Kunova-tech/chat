import { fireEvent, waitFor } from '@testing-library/react'
import { expect, vi } from 'vitest'

/**
 * 用键盘拖一项：聚焦、空格拿起、按方向键、空格放下，再跑 `after` 里的检查。
 * jsdom 不排版：按在列表里的顺序给每一项一个竖排的位置，dnd-kit 才知道谁在谁上面（检查跑完才恢复）。
 */
export async function keyboardDrag(
  item: HTMLElement,
  key: 'ArrowUp' | 'ArrowDown',
  after: () => Promise<void>,
  listSelector = '.convo-list li',
) {
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const li = this.closest(listSelector)
    const all = Array.from(document.querySelectorAll(listSelector))
    const top = li ? all.indexOf(li) * 40 : 0
    return { x: 0, y: top, top, bottom: top + 36, left: 0, right: 200, width: 200, height: 36, toJSON() {} }
  })
  try {
    item.focus()
    fireEvent.keyDown(item, { code: 'Space', key: ' ' })
    await waitFor(() => expect(item.closest(listSelector)).toHaveClass('is-dragging'))
    fireEvent.keyDown(document, { code: key, key })
    fireEvent.keyDown(document, { code: 'Space', key: ' ' })
    await after()
  } finally {
    rect.mockRestore()
  }
}
