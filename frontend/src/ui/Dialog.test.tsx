import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Dialog } from './Dialog'

describe('Dialog', () => {
  it('弹窗里再开一个弹窗：各有各的标题 id', () => {
    const { container } = render(
      <Dialog open title="外面的弹窗" onClose={() => {}}>
        <Dialog open title="里面的弹窗" onClose={() => {}}>
          <p>内容</p>
        </Dialog>
      </Dialog>,
    )
    const [outer, inner] = [...container.querySelectorAll('dialog')]
    const label = (d: Element) => container.querySelector(`[id="${d.getAttribute('aria-labelledby')}"]`)?.textContent
    expect(label(outer)).toBe('外面的弹窗')
    expect(label(inner)).toBe('里面的弹窗')
  })

  it('关掉里面的弹窗，外面的不会跟着关', () => {
    const onOuter = vi.fn()
    const onInner = vi.fn()
    const { container } = render(
      <Dialog open title="外面的弹窗" onClose={onOuter}>
        <Dialog open title="里面的弹窗" onClose={onInner}>
          <p>内容</p>
        </Dialog>
      </Dialog>,
    )
    const [, inner] = [...container.querySelectorAll('dialog')]
    fireEvent(inner, new Event('close'))
    expect(onInner).toHaveBeenCalledTimes(1)
    expect(onOuter).not.toHaveBeenCalled()
  })
})
