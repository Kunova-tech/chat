import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

  it('the other person in the chat is already invited, so Send invites really invites them', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = String(input)
      calls.push({ url, init })
      const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
      if (url === '/api/chats') return json([{ ...conversation, name: null, pinned: false, unreadCount: 0, lastSeq: 1, lastReadSeq: 1 }])
      if (url.startsWith('/api/users?ids=')) {
        return json([
          { id: 'u1', displayName: 'Ana', email: 'a@k.example', avatarUrl: null },
          { id: 'u2', displayName: '王芳', email: 'w@k.example', avatarUrl: null },
        ])
      }
      if (url === '/api/calendar/events' && init?.method === 'POST') return json({ eventId: 'e1' })
      return json([])
    })
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    setup()
    fireEvent.click(screen.getByRole('button', { name: '安排会议' }))
    const invited = await screen.findByRole('list', { name: '已邀请的人' })
    expect(within(invited).getByText('王芳')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '发送邀请' })).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '对一下方案' } })
    fireEvent.submit(document.querySelector('form.cal-form')!)
    await waitFor(() => expect(calls.some((c) => c.url === '/api/calendar/events' && c.init?.method === 'POST')).toBe(true))
    const body = JSON.parse(calls.find((c) => c.url === '/api/calendar/events' && c.init?.method === 'POST')!.init!.body as string)
    expect(body.attendeeIds).toEqual(['u2'])
    expect(body.conversationId).toBe('ce1')
  })
})
