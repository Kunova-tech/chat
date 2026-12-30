import { act, waitFor } from '@testing-library/react'
import { expect, vi } from 'vitest'

/** 测试里编辑器的网址（后端的 /editor 回的 url） */
export const OFFICE = 'https://office.k.example'

/**
 * 等 root 里的在线编辑器（chat/FileEditor.tsx 的 iframe）出来，装成编辑器和页面说话：say 是编辑器发来的，post 记着页面发过去的。
 * 返回时页面已经回应了「准备好了」。框画出来和页面开始听消息之间隔着一小会儿（useEffect），电脑慢时发早了没人听见，所以没回应就再说一次
 */
export async function officeFrame(root: () => ParentNode) {
  const frame = await waitFor(() => {
    const found = root().querySelector('iframe')
    expect(found).not.toBeNull()
    return found!
  })
  const post = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {})
  const say = (type: string, value?: unknown, origin = OFFICE) =>
    act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type, value }, origin, source: frame.contentWindow })))
  await waitFor(() => {
    say('office:ready')
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: 'office:open' }), OFFICE)
  })
  return { frame, post, say }
}
