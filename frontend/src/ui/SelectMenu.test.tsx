import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SelectMenu } from './SelectMenu'

const options = [
  { value: 'admin', label: '管理员' },
  { value: 'member', label: '成员', disabledReason: '你是唯一的管理员' },
  { value: 'guest', label: '访客' },
] as const

function setup() {
  const onChange = vi.fn()
  render(<SelectMenu value="admin" options={[...options]} onChange={onChange} label="修改角色" />)
  return { onChange, button: screen.getByRole('button', { name: '修改角色 管理员' }) }
}

describe('SelectMenu', () => {
  it('opens on click, marks the current value and closes with Escape back on the button', () => {
    const { button } = setup()
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('option', { name: /^管理员/ })).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(button).toHaveFocus()
  })

  it('skips disabled options with the arrow keys and picks with Enter', () => {
    const { button, onChange } = setup()
    fireEvent.keyDown(button, { key: 'ArrowDown' })
    const list = screen.getByRole('listbox')
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    fireEvent.keyDown(list, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('guest')
  })

  it('does nothing when a disabled option is clicked, and shows why', () => {
    const { button, onChange } = setup()
    fireEvent.click(button)
    const member = screen.getByRole('option', { name: /^成员/ })
    expect(member).toHaveAttribute('aria-disabled', 'true')
    expect(member).toHaveTextContent('你是唯一的管理员')
    fireEvent.click(member)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('stays open and follows the button when the page scrolls right after opening', () => {
    const { button } = setup()
    const at = (top: number) =>
      vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, top, 120, 34))
    at(500)
    fireEvent.click(button)
    // 滚动事件晚一帧才到（滚到按钮马上就点）：菜单还在，挪到按钮的新位置
    at(300)
    fireEvent.scroll(document)
    const list = screen.getByRole('listbox')
    expect(list.style.top).toBe(`${300 + 34 + 6}px`)
    expect(list).toHaveFocus()
  })

  it('closes when the button scrolls off the screen', () => {
    const { button } = setup()
    fireEvent.click(button)
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, -80, 120, 34))
    fireEvent.scroll(document)
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})
