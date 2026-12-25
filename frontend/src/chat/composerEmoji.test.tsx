import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Conversation } from '../api/types'
import i18n from '../i18n'
import { Composer } from './Composer'
import type { MemberMap } from './names'
import { useRecentEmoji } from './recentEmoji'
import { send } from './sync'
import { textDrafts } from './textDrafts'

vi.mock('./sync', () => ({
  send: vi.fn(),
  edit: vi.fn(async () => {}),
}))

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
])
const conversation = { id: 'ce1', teamId: null, type: 'dm', memberIds: ['u1', 'u2'], postPolicy: 'everyone' } as unknown as Conversation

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

describe('emoji in the composer', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    textDrafts.clear()
    useRecentEmoji.setState({ list: ['🎉', '👍'] })
    vi.mocked(send).mockClear()
  })

  it('draws emoji typed by the keyboard (输入法里选的 ✔) as images under the text box', () => {
    const { container } = setup()
    fireEvent.change(input(), { target: { value: '截图功能✔', selectionStart: 5 } })
    expect(input()).toHaveClass('has-emoji')
    const mirror = container.querySelector('.composer-mirror')!
    expect(mirror).toHaveAttribute('aria-hidden', 'true')
    expect(mirror.textContent).toBe('截图功能✔')
    const emoji = mirror.querySelector<HTMLElement>('.composer-mirror-emoji')!
    expect(emoji.textContent).toBe('✔')
    expect(emoji.style.getPropertyValue('--emoji')).toContain('emoji/noto/2714.webp')

    // 没有表情的字照旧由输入框自己画
    fireEvent.change(input(), { target: { value: '截图功能', selectionStart: 4 } })
    expect(input()).not.toHaveClass('has-emoji')
    expect(container.querySelector('.composer-mirror')).toBeNull()
  })

  it('the emoji button opens a panel; picking inserts at the cursor and the message is sent with it', () => {
    setup()
    fireEvent.change(input(), { target: { value: '你好世界', selectionStart: 2 } })
    fireEvent.select(input(), { target: { selectionStart: 2, selectionEnd: 2 } })
    const button = screen.getByRole('button', { name: '插入表情' })
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const panel = screen.getByRole('dialog', { name: '插入表情' })
    fireEvent.click(within(panel).getByRole('button', { name: '🎉' }))
    expect(input().value).toBe('你好🎉世界')
    // 面板不关，可以接着点
    expect(screen.getByRole('dialog', { name: '插入表情' })).toBeInTheDocument()
    expect(useRecentEmoji.getState().list[0]).toBe('🎉')

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '插入表情' })).toBeNull()

    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(send).toHaveBeenCalledWith('ce1', expect.objectContaining({ body: '你好🎉世界' }))
  })
})
