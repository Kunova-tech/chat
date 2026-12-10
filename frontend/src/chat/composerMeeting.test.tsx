import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Conversation } from '../api/types'
import i18n from '../i18n'
import { Composer } from './Composer'
import type { MemberMap } from './names'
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

describe('scheduling a meeting from the composer', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    textDrafts.clear()
    vi.mocked(send).mockClear()
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('[]', { headers: { 'Content-Type': 'application/json' } }))
  })

  it('the event form is not inside the message form: saving it neither reloads the page nor sends the draft', () => {
    const { container } = setup()
    fireEvent.change(screen.getByRole('combobox', { name: '发消息给 王芳' }), { target: { value: '草稿', selectionStart: 2 } })
    fireEvent.click(screen.getByRole('button', { name: '安排会议' }))

    const eventForm = container.ownerDocument.querySelector<HTMLFormElement>('form.cal-form')!
    expect(eventForm).not.toBeNull()
    // 套在输入框的 <form> 里，浏览器点「发送邀请」会整页刷新，会议没存上
    expect(eventForm.parentElement?.closest('form')).toBeNull()

    fireEvent.submit(eventForm)
    expect(send).not.toHaveBeenCalled()
  })
})
