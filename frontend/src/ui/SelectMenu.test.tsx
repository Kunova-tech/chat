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
})
