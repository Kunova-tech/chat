import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Conversation } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { Composer } from './Composer'
import type { MemberMap } from './names'
import { send } from './sync'
import { textDrafts } from './textDrafts'

// 手机上点发送键盘不收起：发完接着打字，不用再点一下输入框

vi.mock('./sync', () => ({
  send: vi.fn(),
  edit: vi.fn(async () => {}),
}))

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
])
const conversation = { id: 'ck1', teamId: null, type: 'dm', memberIds: ['u1', 'u2'], postPolicy: 'everyone' } as unknown as Conversation

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(
    <QueryClientProvider client={client}>
      <Composer conversation={conversation} members={members} placeholder="发消息给 王芳" autoFocus={false} />
    </QueryClientProvider>,
  )
}

const input = () => screen.getByRole('combobox', { name: '发消息给 王芳' }) as HTMLTextAreaElement

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  stubViewport(true)
  textDrafts.clear()
  vi.mocked(send).mockClear()
})

afterEach(() => vi.unstubAllGlobals())

describe('send button on a phone', () => {
  it('pressing it does not take the focus from the input', () => {
    setup()
    input().focus()
    fireEvent.change(input(), { target: { value: '你好', selectionStart: 2 } })
    const button = screen.getByRole('button', { name: '发送' })
    // 按下的默认动作（把焦点挪到按钮）被拦住
    expect(fireEvent.mouseDown(button)).toBe(false)
  })

  it('puts the focus back when the browser moved it anyway', () => {
    setup()
    input().focus()
    fireEvent.change(input(), { target: { value: '你好', selectionStart: 2 } })
    const button = screen.getByRole('button', { name: '发送' })
    fireEvent.pointerDown(button)
    button.focus()
    fireEvent.click(button)
    expect(send).toHaveBeenCalled()
    expect(input().value).toBe('')
    expect(document.activeElement).toBe(input())
  })

  it('does not pop the keyboard up when it was not open', () => {
    setup()
    fireEvent.change(input(), { target: { value: '你好', selectionStart: 2 } })
    input().blur()
    const button = screen.getByRole('button', { name: '发送' })
    fireEvent.pointerDown(button)
    fireEvent.click(button)
    expect(send).toHaveBeenCalled()
    expect(document.activeElement).not.toBe(input())
  })
})
