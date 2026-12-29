import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Conversation } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { Composer } from './Composer'
import type { MemberMap } from './names'
import { send } from './sync'
import { textDrafts } from './textDrafts'

vi.mock('./sync', () => ({ send: vi.fn(() => 'x'), edit: vi.fn(async () => {}) }))

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: 'Allen', avatarUrl: null }],
])

function setup(type: 'channel' | 'group' | 'dm') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  const conversation = { id: 'c1', teamId: null, type, memberIds: ['u1', 'u2'], postPolicy: 'everyone' } as unknown as Conversation
  render(
    <QueryClientProvider client={client}>
      <Composer conversation={conversation} members={members} placeholder="发消息" autoFocus={false} />
    </QueryClientProvider>,
  )
}

const input = () => screen.getByRole('combobox', { name: '发消息' }) as HTMLTextAreaElement
const type = (value: string) => fireEvent.change(input(), { target: { value } })
const enter = () => fireEvent.keyDown(input(), { key: 'Enter' })
const sent = async () => {
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  return vi.mocked(send).mock.calls[0][1]
}

describe('@all in a channel', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    vi.clearAllMocks()
    textDrafts.delete('c1')
  })

  it.each(['@', '@全', '@quan'])('Chinese: %s suggests @全部, and picking it notifies everyone', async (typed) => {
    setup('channel')
    type(typed)
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('全部')
    enter()
    expect(input().value).toBe('@全部 ')
    type('@全部 开会')
    enter()
    expect(await sent()).toMatchObject({ body: '@全部 开会', mentionsAll: true, mentionIds: [] })
  })

  it('English: @all is the first suggestion, and picking it notifies everyone', async () => {
    await i18n.changeLanguage('en')
    setup('channel')
    type('@al')
    const options = screen.getAllByRole('option')
    expect(options[0]).toHaveTextContent('Notify everyone in this channel')
    expect(options[1]).toHaveTextContent('Allen')
    enter()
    expect(input().value).toBe('@all ')
    type('@all 开会')
    enter()
    expect(await sent()).toMatchObject({ body: '@all 开会', mentionsAll: true, mentionIds: [] })
  })

  it('typed by hand works too', async () => {
    setup('channel')
    type('@All 开会')
    enter()
    expect(await sent()).toMatchObject({ body: '@All 开会', mentionsAll: true })
  })

  it('picking Allen mentions only Allen', async () => {
    setup('channel')
    type('@alle')
    enter()
    type('@Allen 看一下')
    enter()
    expect(await sent()).toMatchObject({ mentionsAll: false, mentionIds: ['u2'] })
  })

  it('works in a group chat, with its own hint', async () => {
    setup('group')
    type('@')
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('通知群里的所有人')
    enter()
    expect(input().value).toBe('@全部 ')
    type('@全部 开会')
    enter()
    expect(await sent()).toMatchObject({ body: '@全部 开会', mentionsAll: true, mentionIds: [] })
  })

  it('does nothing in a direct message', async () => {
    setup('dm')
    type('@')
    expect(screen.queryByText('全部')).not.toBeInTheDocument()
    type('@all 开会')
    enter()
    expect(await sent()).toMatchObject({ mentionsAll: false })
  })
})
