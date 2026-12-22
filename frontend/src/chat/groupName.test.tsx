import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import { chatsKey } from '../api/conversations'
import i18n from '../i18n'
import { GroupInfoPage } from './GroupInfoPage'

const group = (name: string | null) => ({
  id: 'g1', teamId: null, type: 'group', name, topic: null, isPrivate: true, isDefault: false, lastSeq: 1, lastReadSeq: 1, unreadCount: 0,
  mentionCount: 0, memberIds: ['u1', 'u2'], createdBy: 'u1', adminIds: [], managePolicy: 'everyone', iconUrl: null, lastMessageAt: null,
  pinned: false, pinPosition: null, recentPosition: null, notifyLevel: 'all', postPolicy: 'everyone',
})

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(meKey, { id: 'u1', displayName: 'Ana', role: 'employee', locale: 'zh-CN' })
  client.setQueryData(chatsKey, [group('旧名')])
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/chat/c/g1/info']}>
        <Routes>
          <Route path="/chat/c/:conversationId/info" element={<GroupInfoPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  // 列表更新后界面要等一拍才跟上
  return (name: string) => act(async () => {
    client.setQueryData(chatsKey, [group(name)])
    await new Promise((r) => setTimeout(r, 5))
  })
}
const input = () => screen.getByLabelText('群名') as HTMLInputElement
const save = () => screen.getByRole('button', { name: '保存' })

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })))
})

describe('the group name field while somebody else renames the group', () => {
  it('follows the new name when I am not editing', async () => {
    const renamed = open()
    expect(input().value).toBe('旧名')
    await renamed('新名')
    expect(input().value).toBe('新名')
    expect(save()).toBeDisabled()
  })

  it('keeps what I typed and warns that saving replaces the new name', async () => {
    const renamed = open()
    fireEvent.change(input(), { target: { value: '我写的' } })
    expect(screen.queryByText(/群名刚被改成了/)).not.toBeInTheDocument()
    await renamed('新名')
    expect(input().value).toBe('我写的')
    expect(screen.getByText(/群名刚被改成了「新名」/)).toBeInTheDocument()
    expect(save()).toBeEnabled()
  })
})
