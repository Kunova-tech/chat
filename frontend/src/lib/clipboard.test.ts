import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from './clipboard'

/** 局域网 IP 上不是安全上下文，只能用 execCommand：要复制的文字必须能拿到焦点 */
function insecure() {
  vi.stubGlobal('isSecureContext', false)
  const copied: string[] = []
  document.execCommand = vi.fn(() => {
    const el = document.activeElement
    if (el instanceof HTMLTextAreaElement) {
      copied.push(el.value.slice(el.selectionStart, el.selectionEnd))
      return true
    }
    return false
  })
  return copied
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('copyText without the clipboard API', () => {
  it('copies from inside an open modal dialog and gives focus back', async () => {
    const copied = insecure()
    document.body.innerHTML = '<dialog open><button id="copy">复制</button></dialog>'
    const button = document.getElementById('copy')!
    button.focus()
    // 模态框外面的元素拿不到焦点（浏览器里是 inert），在 jsdom 里模拟这一点
    const realFocus = HTMLElement.prototype.focus
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement) {
      if (!this.closest('dialog')) return
      realFocus.call(this)
    })

    expect(await copyText('http://192.168.50.197:5173/invite/abc')).toBe(true)
    expect(copied).toEqual(['http://192.168.50.197:5173/invite/abc'])
    expect(document.activeElement).toBe(button)
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('reports failure instead of pretending it copied', async () => {
    insecure()
    document.execCommand = vi.fn(() => false)
    expect(await copyText('x')).toBe(false)
  })
})
