import { describe, expect, it } from 'vitest'
import { snipShortcutLabel } from './bridge'

describe('snipShortcutLabel', () => {
  it('writes Mac shortcuts with the Mac symbols in the usual order', () => {
    expect(snipShortcutLabel('Alt+A', true)).toBe('⌥A')
    expect(snipShortcutLabel('Ctrl+Cmd+A', true)).toBe('⌃⌘A')
    expect(snipShortcutLabel('Shift+Cmd+A', true)).toBe('⇧⌘A')
    expect(snipShortcutLabel('Ctrl+Alt+A', true)).toBe('⌃⌥A')
  })

  it('leaves Windows shortcuts as they are', () => {
    expect(snipShortcutLabel('Alt+A', false)).toBe('Alt+A')
    expect(snipShortcutLabel('Ctrl+Shift+A', false)).toBe('Ctrl+Shift+A')
  })
})
