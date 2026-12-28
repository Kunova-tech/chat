import { fireEvent, render } from '@testing-library/react'
import type { ReactNode } from 'react'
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

  const clickOutside = (content: ReactNode, keepOpen?: boolean) => {
    const onClose = vi.fn()
    const { container } = render(
      <Dialog open title="弹窗" onClose={onClose} keepOpen={keepOpen}>
        {content}
      </Dialog>,
    )
    fireEvent.click(container.querySelector('dialog')!)
    return onClose
  }

  it.each([
    ['只有文字', <p key="x">内容</p>],
    ['只有搜索框', <input key="x" type="search" />],
    ['分页用的单选', <input key="x" type="radio" />],
    ['名单还没选人', <button key="x" className="pick-row" aria-pressed={false} />],
  ])('点外面关掉：%s', (_, content) => {
    expect(clickOutside(content)).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['输入框', <input key="x" />],
    ['多行输入框', <textarea key="x" />],
    ['勾选', <input key="x" type="checkbox" />],
    ['名单选了人', <button key="x" className="pick-row" aria-pressed />],
  ])('正在填的，点外面不关：%s', (_, content) => {
    expect(clickOutside(content)).not.toHaveBeenCalled()
  })

  it('keepOpen：点外面不关', () => {
    expect(clickOutside(<p>画布</p>, true)).not.toHaveBeenCalled()
  })

  it('从里面按下、拖到外面松开，不算点外面', () => {
    const onClose = vi.fn()
    const { container } = render(
      <Dialog open title="弹窗" onClose={onClose}>
        <p>内容</p>
      </Dialog>,
    )
    const dialog = container.querySelector('dialog')!
    fireEvent.mouseDown(container.querySelector('p')!)
    fireEvent.click(dialog)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.mouseDown(dialog)
    fireEvent.click(dialog)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
